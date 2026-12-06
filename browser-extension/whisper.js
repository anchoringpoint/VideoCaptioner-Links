import {env, LogitsProcessor, LogitsProcessorList, pipeline} from "./vendor/transformers.min.js";

const MODEL = "Xenova/whisper-base";
export const WINDOW_SECONDS = 29;
export const STRIDE_SECONDS = 4;
const RECOGNITION_WINDOWS = [
  {chunk_length_s: WINDOW_SECONDS, stride_length_s: STRIDE_SECONDS},
  {chunk_length_s: 14, stride_length_s: 2, no_repeat_ngram_size: 8},
  {chunk_length_s: 10, stride_length_s: 2, no_repeat_ngram_size: 6},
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

function collapseLoops(text) {
  return text.replace(/([^\s\n][^\n]{0,35}?)(?:\1){3,}/gu, (run, phrase) => {
    return run.length >= 12 ? phrase : run;
  });
}

export async function recognizeSegment(model, clip, language, signal, onRetry = () => {}) {
  const format = {language, task: "transcribe", return_timestamps: false};
  const endTokens = model.model.generation_config?.eos_token_id ?? model.model.config.eos_token_id;
  const eosToken = Array.isArray(endTokens) ? endTokens[0] : endTokens;
  let partial = "";
  for (const [attempt, window] of RECOGNITION_WINDOWS.entries()) {
    signal?.throwIfAborted();
    if (attempt) await onRetry();
    // Transformers.js 4.3.2 forwards logits_processor but drops stopping_criteria for Whisper.
    const stop = new RepeatStop(eosToken);
    const processors = new LogitsProcessorList();
    processors.push(stop);
    try {
      const output = (await model(clip, {...format, ...window, logits_processor: processors})).text.trim();
      const text = collapseLoops(output);
      if (!stop.triggered && text === output && (text || !attempt)) return {text, incomplete: false};
      // A very short window can lose context. Keep the earlier text if both retries still loop.
      if (text && (attempt < 2 || !partial)) partial = text;
    } catch (error) {
      signal?.throwIfAborted();
      if (!attempt) throw error;
      console.warn("VideoCaptioner short-window transcription:", error);
    }
  }
  return {text: partial, incomplete: true};
}
