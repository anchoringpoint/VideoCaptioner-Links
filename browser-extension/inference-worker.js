import {loadModel, recognizeSegment} from "./whisper.js";

let model;

// Keep Whisper's overlapping windows intact and throttle generation between them.
function paceGeneration(model) {
  const generate = model.generate.bind(model);
  let nextWindowAt = 0;
  model.generate = async (...args) => {
    const waitMs = Math.ceil(nextWindowAt - performance.now());
    if (waitMs > 0) {
      postMessage({step: "cooling", waitMs});
      await new Promise(resolve => setTimeout(resolve, waitMs));
    }
    postMessage({step: "recognizing"});
    const started = performance.now();
    try {
      return await generate(...args);
    } finally {
      const finished = performance.now();
      // Rest about twice as long as the window took to generate.
      nextWindowAt = finished + 2 * (finished - started);
    }
  };
}

self.onmessage = async ({data: {samples, language, threads, lowUsage}}) => {
  let step = "loading";
  try {
    if (!model) {
      postMessage({step});
      model = await loadModel(threads);
      if (lowUsage) paceGeneration(model.model);
    }
    step = "recognizing";
    postMessage({step});
    const result = await recognizeSegment(model, samples, language, undefined, () => {
      postMessage({step: "retrying"});
    });
    postMessage({result});
  } catch (error) {
    console.warn("VideoCaptioner inference worker:", error);
    postMessage({error: error.message, loading: step === "loading"});
  }
};
