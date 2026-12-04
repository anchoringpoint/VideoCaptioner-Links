import {loadModel, recognizeSegment} from "./whisper.js";

let model;

self.onmessage = async ({data: {samples, language, threads}}) => {
  let step = "loading";
  try {
    if (!model) {
      postMessage({step});
      model = await loadModel(threads);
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
