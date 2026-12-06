import {env, LogitsProcessor, LogitsProcessorList, pipeline} from "./vendor/transformers.min.js";

const MODEL = "Xenova/whisper-base";
const DECODING_ATTEMPTS = [
  {do_sample: false},
  {do_sample: true, temperature: 0.35, repetition_penalty: 1.1},
];

env.allowLocalModels = true;
env.allowRemoteModels = false;
env.useBrowserCache = false;
env.useWasmCache = false;
env.localModelPath = new URL("models/", import.meta.url).href;
env.backends.onnx.wasm.wasmPaths = {
  mjs: new URL("vendor/ort-wasm-simd-threaded.mjs", import.meta.url).href,
  wasm: new URL("vendor/ort-wasm-simd-threaded.wasm", import.meta.url).href,
};
env.backends.onnx.wasm.proxy = false;

export function loadModel(maxThreads = 4) {
  env.backends.onnx.wasm.numThreads = globalThis.crossOriginIsolated
    ? Math.min(maxThreads, navigator.hardwareConcurrency || 1) : 1;
  return pipeline("automatic-speech-recognition", MODEL, {
    device: "wasm", dtype: "q8",
  });
}

class RepeatStop extends LogitsProcessor {
  triggered = false;

  constructor(eosTokenId) {
    super();
    this.eosTokenId = eosTokenId;
  }

  _call(sequences, logits) {
    for (const [index, tokens] of sequences.entries()) {
      for (let period = 1; period <= 16; period += 1) {
        const span = Math.max(4, Math.ceil(18 / period)) * period;
        if (tokens.length < span) continue;
        let offset = period;
        while (offset < span && tokens.at(-1 - offset) === tokens.at(-1 - offset + period)) {
          offset += 1;
        }
        if (offset === span) {
          this.triggered = true;
          const scores = logits[index].data;
          scores.fill(-Infinity);
          scores[this.eosTokenId] = 0;
          break;
        }
      }
    }
    return logits;
  }
}

async function passesQualityGate(text) {
  if (!text || [...text.matchAll(/([^\s\n][^\n]{0,35}?)(?:\1){3,}/gu)]
    .some(([run]) => run.length >= 12)) return false;
  const bytes = new TextEncoder().encode(text);
  if (bytes.length < 40) return true;
  const gzip = new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"));
  return bytes.length / (await new Response(gzip).arrayBuffer()).byteLength <= 2.3;
}

export async function recognizeSegment(model, clip, language, signal, onRetry = () => {}) {
  const format = {language, task: "transcribe", return_timestamps: false, chunk_length_s: 0};
  const endTokens = model.model.generation_config?.eos_token_id ?? model.model.config.eos_token_id;
  const eosToken = Array.isArray(endTokens) ? endTokens[0] : endTokens;
  for (const [attempt, decoding] of DECODING_ATTEMPTS.entries()) {
    signal?.throwIfAborted();
    if (attempt) await onRetry();
    // Transformers.js 4.3.2 forwards logits_processor but drops stopping_criteria for Whisper.
    const stop = new RepeatStop(eosToken);
    const processors = new LogitsProcessorList();
    processors.push(stop);
    const text = (await model(clip, {...format, ...decoding, logits_processor: processors})).text.trim();
    signal?.throwIfAborted();
    if (!stop.triggered && await passesQualityGate(text)) return {text};
  }
  return {text: "", degraded: true};
}
