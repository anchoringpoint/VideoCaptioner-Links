export const MODEL_VERSION = "sensevoice-small-int8-v1";
const REPO = "csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17";
const REVISION = "2365baeacb507f821a0c8120fcee3d484dba7a07";
export const MODEL_SOURCES = {
  huggingface: `https://huggingface.co/${REPO}/resolve/${REVISION}/`,
  mirror: `https://hf-mirror.com/${REPO}/resolve/${REVISION}/`,
};
export const MODEL_FILES = {
  "model.int8.onnx": [239233841, "c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51"],
  "tokens.txt": [315894, "f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc"],
};
export const MODEL_BYTES = Object.values(MODEL_FILES).reduce((sum, [size]) => sum + size, 0);
const STORAGE = `models/${MODEL_VERSION}/`;
const LOCK = "video-captioner-model";
const GENERATION = /^[0-9a-f-]{36}$/;

async function modelStorage() {
  const root = await navigator.storage?.getDirectory?.().catch(() => null);
  if (root) {
    const models = await root.getDirectoryHandle("models", {create: true});
    const directory = await models.getDirectoryHandle(MODEL_VERSION, {create: true});
    async function handle(path, create = false) {
      const [first, file] = path.split("/");
      if (!file) return directory.getFileHandle(first, {create});
      return (await directory.getDirectoryHandle(first, {create})).getFileHandle(file, {create});
    }
    return {
      async read(path) {
        return (await handle(path)).getFile();
      },
      async write(path, stream) {
        await stream.pipeTo(await (await handle(path, true)).createWritable());
      },
      async remove(path) {
        await directory.removeEntry(path, {recursive: true});
      },
      async prune(keep) {
        for await (const name of directory.keys()) {
          if (GENERATION.test(name) && name !== keep) await directory.removeEntry(name, {recursive: true});
        }
        for await (const name of models.keys()) {
          if (/^sensevoice-small-int8-v\d+$/.test(name) && name !== MODEL_VERSION) {
            await models.removeEntry(name, {recursive: true});
          }
        }
      },
    };
  }
  const prefix = "vcl-model-";
  const cache = await caches.open(prefix + MODEL_VERSION);
  const key = path => new URL(STORAGE + path, globalThis.location.origin).href;
  return {
    async read(path) {
      const response = await cache.match(key(path));
      if (!response) throw new DOMException("Model file missing", "NotFoundError");
      return response;
    },
    async write(path, stream, size) {
      const headers = size === undefined ? undefined : {"content-length": String(size)};
      await cache.put(key(path), new Response(stream, {headers}));
    },
    async remove(path) {
      const match = key(path);
      for (const request of await cache.keys()) {
        if (request.url === match || request.url.startsWith(match + "/")) await cache.delete(request);
      }
    },
    async prune(keep) {
      for (const request of await cache.keys()) {
        if (request.url !== key("current") && !request.url.startsWith(key(keep + "/"))) await cache.delete(request);
      }
      for (const name of await caches.keys()) {
        if (name.startsWith(prefix + "sensevoice-small-int8-v") && name !== prefix + MODEL_VERSION) {
          await caches.delete(name);
        }
      }
    },
  };
}

async function currentFiles(storage) {
  const generation = await (await storage.read("current")).text();
  if (!GENERATION.test(generation)) throw new Error("模型索引损坏。");
  const files = await Promise.all(Object.entries(MODEL_FILES).map(async ([name, [size]]) => {
    const file = await storage.read(`${generation}/${name}`);
    const storedSize = file instanceof Blob ? file.size : Number(file.headers.get("content-length"));
    if (storedSize !== size) throw new Error("模型文件大小不符。");
    return [name, file];
  }));
  return Object.fromEntries(files);
}

export async function modelStatus() {
  try {
    const {held} = await navigator.locks.query();
    if (held.some(lock => lock.name === LOCK)) return {state: "busy"};
    const storage = await modelStorage();
    try {
      await storage.read("current");
    } catch (error) {
      if (error.name === "NotFoundError") return {state: "missing"};
      throw error;
    }
    await currentFiles(storage);
    return {state: "ready", bytes: MODEL_BYTES};
  } catch {
    return {state: "damaged"};
  }
}

export function openModel() {
  return navigator.locks.request(LOCK, {mode: "shared"}, async () => {
    const files = await currentFiles(await modelStorage());
    return Object.fromEntries(await Promise.all(Object.entries(files).map(async ([name, file]) => {
      const buffer = await file.arrayBuffer();
      if (buffer.byteLength !== MODEL_FILES[name][0]) throw new Error("模型文件大小不符。");
      return [name, new Uint8Array(buffer)];
    })));
  });
}

async function installModel(storage, getStream, signal, onProgress) {
  const generation = crypto.randomUUID();
  let received = 0;
  let lastReport = -Infinity;
  try {
    for (const [name, [size, hash]] of Object.entries(MODEL_FILES)) {
      signal?.throwIfAborted();
      const stream = await getStream(name);
      let count = 0;
      const meter = new TransformStream({
        transform(chunk, controller) {
          signal?.throwIfAborted();
          count += chunk.byteLength;
          if (count > size) throw new Error(`${name} 文件大小不符。`);
          received += chunk.byteLength;
          if (performance.now() - lastReport > 100) {
            onProgress(received, MODEL_BYTES);
            lastReport = performance.now();
          }
          controller.enqueue(chunk);
        },
      });
      const path = `${generation}/${name}`;
      await storage.write(path, stream.pipeThrough(meter, {signal}), size);
      signal?.throwIfAborted();
      if (count !== size) throw new Error(`${name} 文件大小不符。`);
      onProgress(received, MODEL_BYTES);
      const buffer = await (await storage.read(path)).arrayBuffer();
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", buffer));
      if (Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("") !== hash) {
        throw new Error(`${name} SHA-256 校验失败。`);
      }
    }
    signal?.throwIfAborted();
    // Only publish the new generation after both files pass validation.
    await storage.write("current", new Blob([generation]).stream());
  } catch (error) {
    await storage.remove(generation).catch(() => {});
    throw error;
  }
  await storage.prune(generation).catch(error => console.warn("VideoCaptioner model cleanup:", error));
}

function downloadFrom(storage, source, signal, onProgress) {
  return installModel(storage, async name => {
    const response = await fetch(MODEL_SOURCES[source] + name, {signal, credentials: "omit"});
    if (!response.ok || !response.body) throw new Error(`模型下载失败（HTTP ${response.status}），请切换下载源。`);
    return response.body;
  }, signal, onProgress);
}

export function downloadModel(source, signal, onProgress = () => {}) {
  if (!Object.hasOwn(MODEL_SOURCES, source)) throw new Error("未识别的下载源。");
  return navigator.locks.request(LOCK, {signal}, async () =>
    downloadFrom(await modelStorage(), source, signal, onProgress));
}

export function ensureModel(signal, onProgress, beforeDownload, preferredSource) {
  return navigator.locks.request(LOCK, {signal}, async () => {
    const storage = await modelStorage();
    try {
      await currentFiles(storage);
      return false;
    } catch {
      // Missing and damaged files are replaced only after validation.
    }
    await beforeDownload();
    let failure;
    const sources = Object.keys(MODEL_SOURCES);
    if (sources.includes(preferredSource)) sources.unshift(...sources.splice(sources.indexOf(preferredSource), 1));
    for (const source of sources) {
      signal.throwIfAborted();
      onProgress(0, MODEL_BYTES);
      const timeout = AbortSignal.any([signal, AbortSignal.timeout(12 * 60_000)]);
      try {
        await downloadFrom(storage, source, timeout, onProgress);
        return true;
      } catch (error) {
        signal.throwIfAborted();
        failure = error;
      }
    }
    throw new Error("语音模型自动下载失败。请检查网络后重试，也可在扩展选项切换下载源或导入模型。", {cause: failure});
  });
}

export function importModel(files, signal, onProgress = () => {}) {
  const byName = new Map(Array.from(files, file => [file.name, file]));
  if (byName.size !== files.length || byName.size !== Object.keys(MODEL_FILES).length
    || !Object.entries(MODEL_FILES).every(([name, [size]]) => byName.get(name)?.size === size)) {
    throw new Error("请选择完整的 model.int8.onnx 和 tokens.txt，文件名及大小必须匹配。");
  }
  return navigator.locks.request(LOCK, {signal}, async () =>
    installModel(await modelStorage(), name => byName.get(name).stream(), signal, onProgress));
}

export function deleteModel() {
  return navigator.locks.request(LOCK, async () => {
    const storage = await modelStorage();
    await storage.remove("current").catch(error => {
      if (error.name !== "NotFoundError") throw error;
    });
    await storage.prune("");
  });
}
