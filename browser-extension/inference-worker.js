import {init, transcribeSegment, dispose} from "./asr-engine.js";
import {openModel} from "./model-manager.js";
import {SAMPLE_RATE} from "./audio-segments.js";

let ready = false;
let nextWindowAt = 0;

self.onmessage = async ({data: {samples, language, lowUsage, type}}) => {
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
    const waitMs = Math.ceil(nextWindowAt - performance.now());
    if (lowUsage && waitMs > 0) {
      postMessage({step: "cooling", waitMs});
      await new Promise(resolve => setTimeout(resolve, waitMs));
    }
    postMessage({step: "recognizing"});
    const start = performance.now();
    const result = transcribeSegment(samples, SAMPLE_RATE, language);
    const finish = performance.now();
    nextWindowAt = finish + 2 * (finish - start);
    postMessage({result});
  } catch (error) {
    postMessage({error: error.message, loading: !ready || /模型无法初始化/.test(error.message)});
  }
};
