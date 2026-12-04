import {env, pipeline, StoppingCriteria} from "./vendor/transformers.min.js";

const MODEL = "Xenova/whisper-base";
export const WINDOW_SECONDS = 29;
export const STRIDE_SECONDS = 4;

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

class RepeatStop extends StoppingCriteria {
  triggered = false;

  _call(sequences) {
    return sequences.map(tokens => {
      for (let period = 1; period <= 16; period += 1) {
        const span = Math.max(4, Math.ceil(18 / period)) * period;
        if (tokens.length < span) continue;
        let offset = period;
        while (offset < span && tokens.at(-1 - offset) === tokens.at(-1 - offset + period)) {
          offset += 1;
        }
        if (offset === span) {
          this.triggered = true;
          return true;
        }
      }
      return false;
    });
  }
}

function collapseLoops(text) {
  return text.replace(/([^\s\n][^\n]{0,35}?)(?:\1){3,}/gu, (run, phrase) => {
    return run.length >= 12 ? phrase : run;
  });
}

export async function recognizeSegment(model, clip, language, signal, onRetry = () => {}) {
  const stop = new RepeatStop();
  const format = {language, task: "transcribe", return_timestamps: false};
  const first = (await model(clip, {
    ...format, chunk_length_s: WINDOW_SECONDS, stride_length_s: STRIDE_SECONDS, stopping_criteria: stop,
  })).text.trim();
  const cleanedFirst = collapseLoops(first);
  if (!stop.triggered && first === cleanedFirst) return {text: first, incomplete: false};

  signal?.throwIfAborted();
  await onRetry();
  try {
    const retry = new RepeatStop();
    const second = (await model(clip, {
      ...format, chunk_length_s: 14, stride_length_s: 2, no_repeat_ngram_size: 8, stopping_criteria: retry,
    })).text.trim();
    if (second) {
      const cleaned = collapseLoops(second);
      return {text: cleaned, incomplete: retry.triggered || cleaned !== second};
    }
  } catch (error) {
    signal?.throwIfAborted();
    console.warn("VideoCaptioner short-window transcription:", error);
  }
  return {text: cleanedFirst, incomplete: true};
}
