import loadSherpa from "./vendor/sherpa-runtime.js";
import {OfflineRecognizer} from "./vendor/sherpa-onnx-asr.js";
import {cleanSenseVoiceResult} from "./sensevoice-result.js";

const MODEL = "/model.int8.onnx";
const TOKENS = "/tokens.txt";
let runtime;
let recognizer;
let activeLanguage;

export async function init(modelBuffers) {
  runtime = await new Promise((resolve, reject) => {
    const module = {
      locateFile: name => new URL(`./vendor/${name}`, import.meta.url).href,
      onRuntimeInitialized: () => resolve(module),
      onAbort: reason => reject(new Error(String(reason))),
    };
    loadSherpa(module);
  });
  runtime.FS.writeFile(MODEL, modelBuffers["model.int8.onnx"], {canOwn: true});
  runtime.FS.writeFile(TOKENS, modelBuffers["tokens.txt"], {canOwn: true});
}

export function transcribeSegment(samples, sampleRate, language) {
  if (!recognizer || language !== activeLanguage) {
    recognizer?.free();
    recognizer = undefined;
    const instance = new OfflineRecognizer({
      featConfig: {sampleRate: 16000, featureDim: 80},
      modelConfig: {
        senseVoice: {model: MODEL, language, useInverseTextNormalization: 1},
        tokens: TOKENS, numThreads: 1, provider: "cpu",
      },
      decodingMethod: "greedy_search",
    }, runtime);
    if (!instance.handle) throw new Error("SenseVoice 模型无法初始化，请重新下载或导入。");
    recognizer = instance;
    activeLanguage = language;
  }
  const stream = recognizer.createStream();
  try {
    stream.acceptWaveform(sampleRate, samples);
    recognizer.decode(stream);
    return cleanSenseVoiceResult(recognizer.getResult(stream));
  } finally {
    stream.free();
  }
}

export function dispose() {
  recognizer?.free();
  recognizer = undefined;
  if (runtime) {
    for (const path of [MODEL, TOKENS]) {
      if (runtime.FS.analyzePath(path).exists) runtime.FS.unlink(path);
    }
    runtime = undefined;
  }
}
