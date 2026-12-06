import {loadModel, recognizeSegment} from "./whisper.js";

let model;

let nextWindowAt = 0;

// Report each decoding attempt and throttle between attempts in low-usage mode.
function trackGeneration(generate, lowUsage, step) {
  return async (...args) => {
    const waitMs = Math.ceil(nextWindowAt - performance.now());
    if (lowUsage && waitMs > 0) {
      postMessage({step: "cooling", waitMs});
      await new Promise(resolve => setTimeout(resolve, waitMs));
    }
    postMessage({step});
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
    }
    step = "recognizing";
    const generate = model.model.generate;
    model.model.generate = trackGeneration(generate.bind(model.model), lowUsage, step);
    let result;
    try {
      result = await recognizeSegment(model, samples, language, undefined, () => {
        model.model.generate = trackGeneration(generate.bind(model.model), lowUsage, "retrying");
      });
    } finally {
      model.model.generate = generate;
    }
    postMessage({result});
  } catch (error) {
    console.warn("VideoCaptioner inference worker:", error);
    postMessage({error: error.message, loading: step === "loading"});
  }
};
