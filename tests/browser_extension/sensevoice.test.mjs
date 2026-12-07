import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {idleRelease, ENGINE_IDLE_MS} from "../../browser-extension/idle-release.js";
import {cleanSenseVoiceResult} from "../../browser-extension/sensevoice-result.js";
import {
  deleteModel, downloadModel, ensureModel, importModel, MODEL_FILES, MODEL_VERSION, modelStatus, openModel,
} from "../../browser-extension/model-manager.js";

test("SenseVoice removes control tags and extracts the spoken language", () => {
  assert.deepEqual(cleanSenseVoiceResult({text: "<|ja|><|NEUTRAL|><|Speech|> こんにちは<|withitn|>"}),
    {text: "こんにちは", language: "ja"});
  assert.deepEqual(cleanSenseVoiceResult({lang: "<|yue|>", text: "<|Speech|>你好"}),
    {text: "你好", language: "yue"});
  assert.deepEqual(cleanSenseVoiceResult({text: "<|nospeech|>"}), {text: "", language: undefined});
});

test("upgrades resume legacy tasks that were waiting for manual model installation", () => {
  const scope = runInNewContext(readFileSync(new URL("../../browser-extension/model-queue.js", import.meta.url), "utf8")
    + "\n({modelQueueStatus, wakeModelTasks})");
  assert.equal(scope.modelQueueStatus({ready: true, source: "site"}), "ready");
  const queue = [{status: "model-required"}, {status: "ready"}, {status: "error"}];
  assert.equal(scope.wakeModelTasks(queue, (job, status) => { job.status = status; }), true);
  assert.deepEqual(queue.map(job => job.status), ["queued", "ready", "error"]);
});

test("idle release waits 105 seconds and can be cancelled by new work", () => {
  let next;
  let released = 0;
  const timer = idleRelease(() => { released++; }, (callback, delay) => {
    assert.equal(delay, ENGINE_IDLE_MS);
    next = callback;
    return 1;
  }, () => { next = undefined; });
  timer.schedule();
  timer.cancel();
  assert.equal(next, undefined);
  timer.schedule();
  next();
  assert.equal(released, 1);
});

test("model import uses versioned storage and preserves installed files on failure", async t => {
  const buckets = new Map();
  const cache = new Map();
  const cacheApi = {
    open: async name => {
      buckets.set(name, true);
      return {
        match: async key => cache.get(key)?.clone(),
        put: async (key, response) => {
          cache.set(key, new Response(await response.arrayBuffer(), {headers: response.headers}));
        },
        delete: async key => cache.delete(key.url ?? key),
        keys: async () => [...cache.keys()].map(url => ({url})),
      };
    },
    keys: async () => [...buckets.keys()],
    delete: async name => buckets.delete(name),
  };
  const replaceGlobal = (name, value) => {
    const saved = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, {configurable: true, value});
    t.after(() => saved ? Object.defineProperty(globalThis, name, saved) : delete globalThis[name]);
  };
  replaceGlobal("navigator", {locks: {
    query: async () => ({held: []}),
    request: async (...args) => args.at(-1)(),
  }});
  replaceGlobal("caches", cacheApi);
  replaceGlobal("location", {origin: "https://extension.test"});
  const expected = {...MODEL_FILES};
  const files = Object.keys(MODEL_FILES).map(name => new File(["abc"], name));
  for (const name of Object.keys(MODEL_FILES)) {
    MODEL_FILES[name] = [3, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"];
  }
  t.after(() => Object.assign(MODEL_FILES, expected));
  assert.equal((await modelStatus()).state, "missing");
  await importModel(files);
  assert.equal((await modelStatus()).state, "ready");
  assert.ok([...cache.keys()].some(key => key.includes(`/models/${MODEL_VERSION}/current`)));
  await assert.rejects(importModel([files[0], new File(["bad"], files[1].name)]), /SHA-256/);
  assert.equal(cache.size, 3);
  assert.equal(new TextDecoder().decode((await openModel())["tokens.txt"]), "abc");
  const cancel = new AbortController();
  replaceGlobal("fetch", async () => {
    cancel.abort();
    return new Response("abc");
  });
  await assert.rejects(downloadModel("mirror", cancel.signal));
  assert.equal(cache.size, 3);
  await deleteModel();
  assert.equal((await modelStatus()).state, "missing");
  const sources = [];
  globalThis.fetch = async url => {
    sources.push(new URL(url).hostname);
    return sources.length === 1 ? new Response(null, {status: 503}) : new Response("abc");
  };
  const signal = new AbortController().signal;
  assert.equal(await ensureModel(signal, () => {}, () => {}), true);
  assert.deepEqual(sources, ["huggingface.co", "hf-mirror.com", "hf-mirror.com"]);
  assert.equal(await ensureModel(signal, () => {}, () => assert.fail("Cached model was downloaded again")), false);
  assert.equal(sources.length, 3);
});
