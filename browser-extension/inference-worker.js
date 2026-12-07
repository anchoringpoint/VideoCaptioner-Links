import {init, transcribeSegment, dispose} from "./asr-engine.js";
import {openModel} from "./model-manager.js";
import {SAMPLE_RATE} from "./audio-segments.js";

let ready = false;
self.onmessage = async ({data: {samples, language, type}}) => {
  if (type === "dispose") {
    try {
      dispose();
    } finally {
      self.close();
    }
    return;
  }
  try {
    if (!ready) {
      postMessage({step: "loading"});
      await init(await openModel());
      ready = true;
    }
    postMessage({step: "recognizing"});
    const start = performance.now();
    const result = transcribeSegment(samples, SAMPLE_RATE, language);
    postMessage({result, inferenceMs: performance.now() - start});
  } catch (error) {
    postMessage({error: error.message, loading: !ready || /模型无法初始化/.test(error.message)});
  }
};
