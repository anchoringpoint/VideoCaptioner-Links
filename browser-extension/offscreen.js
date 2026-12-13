import {hasSpeechInput, mergeSegments, planSegments, SAMPLE_RATE} from "./audio-segments.js";
import {ensureModel, modelStatus, MODEL_VERSION} from "./model-manager.js";
import {idleRelease} from "./idle-release.js";
import {youtubeSegmentAudio} from "./youtube-segments.js";
import {youtubeSabrAudio} from "./youtube-sabr.js";

const INFERENCE_STEP_TIMEOUT_MS = 120_000;
const MAX_AUDIO_DOWNLOAD_BYTES = 192 * 1024 * 1024;
const YOUTUBE_RANGE_BYTES = 1024 * 1024;
const AUDIO_TOO_LARGE = "音轨超过扩展的 192 MB 下载上限。可复制原视频链接，用桌面版转录。";
const QUIET_REST_RATIO = 2;
let active;
let paused;
let worker;
let modelPreparations = 0;
const idle = idleRelease(() => {
  stopWorker(true);
  void chrome.runtime.sendMessage({type: "vcl-offscreen-idle"}).catch(() => {});
});

function stopWorker(graceful = false) {
  if (graceful) worker?.postMessage({type: "dispose"});
  else worker?.terminate();
  worker = undefined;
}

function scheduleIdle() {
  if (!active && !paused) idle.schedule();
}

function report(job, state) {
  if (job.controller.signal.aborted) return;
  job.state = state;
  if (job.local && state.phase !== "ready" && state.phase !== "error") {
    return changeLocalJob(job.id, {progress: state}).catch(error => console.warn("VideoCaptioner local progress:", error));
  }
  if (job.queued && state.phase !== "ready" && state.phase !== "error") return;
  return chrome.runtime.sendMessage({
    type: "vcl-offscreen-state", tabId: job.tabId, url: job.url, state,
  }).catch(() => {});
}

async function prepareModel(job) {
  modelPreparations += 1;
  const {signal} = job.controller;
  let lastProgress = -Infinity;
  let started = false;
  const modelEvent = (event, data = {}) => chrome.runtime.sendMessage({
    type: "vcl-offscreen-model", event, id: job.id, version: MODEL_VERSION, ...data,
  });
  try {
    const installed = await ensureModel(signal, (received, total) => {
      if (received !== 0 && performance.now() - lastProgress < 750) return;
      lastProgress = performance.now();
      const state = {phase: "downloading", step: "model", received, total};
      void modelEvent("downloading", {received, total}).catch(() => {});
      void report(job, state);
    }, async () => {
      if (job.queued && await modelEvent("retry-blocked")) {
        throw new Error("语音模型下载暂时失败，后台稍后会重试。");
      }
      started = true;
    }, job.modelSource);
    if (installed) {
      await modelEvent("ready").catch(() => {});
    }
  } catch (error) {
    if (started && !signal.aborted) {
      await modelEvent("failed").catch(() => {});
    }
    throw error;
  } finally {
    if (started) await modelEvent("finished").catch(() => {});
    modelPreparations -= 1;
  }
}

function pauseAtBoundary(job) {
  if (!job.pauseRequested) return;
  const {signal} = job.controller;
  signal.throwIfAborted();
  job.pauseRequested = false;
  paused = job;
  active = undefined;
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, {once: true});
    job.resume = () => {
      signal.removeEventListener("abort", abort);
      delete job.resume;
      resolve();
    };
    void chrome.runtime.sendMessage({type: "vcl-offscreen-paused"}).catch(() => {});
  });
}

function waitForIdleWindow(job, milliseconds) {
  const {signal} = job.controller;
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const finish = () => {
      clearTimeout(timer);
      delete job.endCooling;
      signal.removeEventListener("abort", finish);
      if (signal.aborted) reject(signal.reason);
      else resolve();
    };
    const timer = setTimeout(finish, milliseconds);
    job.endCooling = finish;
    signal.addEventListener("abort", finish, {once: true});
  });
}

async function downloadTrack(job, url, type, rangeRequest) {
  const signal = rangeRequest?.signal ?? job.controller.signal;
  const connection = new AbortController();
  const abort = () => connection.abort(signal.reason);
  signal.throwIfAborted();
  signal.addEventListener("abort", abort, {once: true});
  let timer;
  const resetTimeout = milliseconds => {
    clearTimeout(timer);
    timer = setTimeout(() => connection.abort(new Error("音轨下载超时，请检查网络后重试。")), milliseconds);
  };
  let total = rangeRequest?.length;
  let received = rangeRequest?.start ?? 0;
  let lastUpdate = -Infinity;
  const parts = [];
  try {
    do {
      resetTimeout(12_000);
      const end = job.media.youtube ? Math.min(received + YOUTUBE_RANGE_BYTES, rangeRequest?.end ?? total ?? Infinity) - 1 : "";
      const response = await fetch(url, {
        credentials: "omit", redirect: job.media.youtube ? "follow" : "error", cache: "no-store",
        headers: {Range: `bytes=${received}-${end}`}, signal: connection.signal,
      });
      if (job.media.youtube) {
        const address = new URL(response.url);
        if (address.protocol !== "https:" || !address.hostname.endsWith(".googlevideo.com")
          || address.pathname !== "/videoplayback") throw new Error("音轨返回了非 YouTube 下载地址。");
      }
      if (!response.ok || !response.body) {
        const cause = job.media.youtube && response.status === 403 ? "youtube-media-forbidden" : undefined;
        const position = job.media.youtube && received > 0 ? "中途" : "";
        throw new Error(`音轨${position}下载失败（HTTP ${response.status}）。`, {cause});
      }
      resetTimeout(45_000);
      const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get("content-range") ?? "");
      if (response.status === 206) {
        if (!range || Number(range[1]) !== received || (total && total !== Number(range[3]))
          || (rangeRequest && Number(range[2]) >= rangeRequest.end)) {
          throw new Error("下载服务器返回了不完整的音轨。");
        }
        total = Number(range[3]);
      } else if (received || rangeRequest) {
        throw new Error("下载服务器无法继续传输音轨。");
      } else {
        total = response.headers.get("content-encoding") ? undefined
          : Number(response.headers.get("content-length")) || undefined;
      }
      if (total > MAX_AUDIO_DOWNLOAD_BYTES) throw new Error(AUDIO_TOO_LARGE);

      const previous = received;
      const reader = response.body.getReader();
      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        if (received + value.byteLength > MAX_AUDIO_DOWNLOAD_BYTES) throw new Error(AUDIO_TOO_LARGE);
        resetTimeout(45_000);
        parts.push(value);
        received += value.byteLength;
        if (!rangeRequest && performance.now() - lastUpdate >= 200) {
          lastUpdate = performance.now();
          void report(job, {phase: "downloading", received, total});
        }
      }
      if (received === previous || (range && received !== Number(range[2]) + 1) || (total && received > total)) {
        throw new Error("音轨下载未完成，请重试。");
      }
    } while (total && received < (rangeRequest?.end ?? total));
    if (!rangeRequest) await report(job, {phase: "downloading", received, total: total ?? received});
    return new Blob(parts, {type});
  } finally {
    connection.abort();
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
  }
}

async function download(job) {
  let lastError;
  for (const url of job.media.urls) {
    try {
      void report(job, {phase: "downloading", received: 0});
      return await downloadTrack(job, url, job.media.type);
    } catch (error) {
      job.controller.signal.throwIfAborted();
      lastError = error.name === "TypeError"
        ? new Error("无法连接音轨下载服务器，请检查网络后重试。") : error;
    }
  }
  throw lastError ?? new Error("未找到可下载的音轨。");
}

async function decodeTrack(blob) {
  const decoder = new OfflineAudioContext(1, 1, SAMPLE_RATE);
  const audio = await decoder.decodeAudioData(await blob.arrayBuffer());
  const samples = audio.getChannelData(0);
  for (let channel = 1; channel < audio.numberOfChannels; channel += 1) {
    const input = audio.getChannelData(channel);
    for (let index = 0; index < samples.length; index += 1) samples[index] += input[index];
  }
  if (audio.numberOfChannels > 1) {
    for (let index = 0; index < samples.length; index += 1) samples[index] /= audio.numberOfChannels;
  }
  return samples;
}

async function downloadYouTubeTrack(job, {url, type, length}) {
  if (length > MAX_AUDIO_DOWNLOAD_BYTES) throw new Error(AUDIO_TOO_LARGE);
  if (!(length > YOUTUBE_RANGE_BYTES)) return downloadTrack(job, url, type);
  const controller = new AbortController();
  const signal = AbortSignal.any([job.controller.signal, controller.signal]);
  const parts = [];
  try {
    const ranges = Array.from({length: Math.ceil(length / YOUTUBE_RANGE_BYTES)}, (_, index) => ({
      start: index * YOUTUBE_RANGE_BYTES, end: Math.min(length, (index + 1) * YOUTUBE_RANGE_BYTES),
      length, signal,
    }));
    for (let index = 0; index < ranges.length; index += 3) {
      const batch = ranges.slice(index, index + 3);
      parts.push(...await Promise.all(batch.map(range => downloadTrack(job, url, type, range))));
      await report(job, {phase: "downloading", received: batch.at(-1).end, total: length});
    }
    return new Blob(parts, {type});
  } catch {
    controller.abort();
    job.controller.signal.throwIfAborted();
    return downloadTrack(job, url, type);
  }
}

async function* youtubeAudioBlobs(job, track) {
  const {signal} = job.controller;
  const {kind} = track;
  await report(job, {phase: "downloading", step: kind, received: 0});
  if (!kind) {
    yield await downloadYouTubeTrack(job, track);
    return;
  }
  let lastUpdate = 0;
  const options = {signal, maxBytes: MAX_AUDIO_DOWNLOAD_BYTES, videoId: vclVideoPage(job.url)?.key,
    onProgress(received) {
      if (performance.now() - lastUpdate < 250) return;
      lastUpdate = performance.now();
      void report(job, {phase: "downloading", step: kind, received});
    }};
  yield* kind === "sabr" ? youtubeSabrAudio(track, options) : youtubeSegmentAudio(track, options);
}

async function decodeCompleteYouTubeAudio(job, track, duration) {
  let failure;
  for await (const blob of youtubeAudioBlobs(job, track)) {
    job.controller.signal.throwIfAborted();
    await report(job, {phase: "processing", step: "decoding"});
    try {
      const samples = await decodeTrack(blob);
      if (duration && samples.length / SAMPLE_RATE < duration - Math.min(5, Math.max(2, duration * 0.01))) {
        throw new Error("音轨未覆盖视频全长。");
      }
      return samples;
    } catch (error) {
      failure = error;
    }
  }
  throw failure ?? new Error("媒体清单没有提供可解码的音频。");
}

async function decodeYouTube(job) {
  const signal = job.controller.signal;
  const triedUrls = new Set();
  const triedSources = new Set();
  const failedMethods = new Set();
  const deferred = [];
  let lastError;
  let forbidden = false;
  let connectionFailed = false;
  let checkedTabId;
  const tryTrack = async (track, duration) => {
    try {
      return await decodeCompleteYouTubeAudio(job, track, duration);
    } catch (error) {
      signal.throwIfAborted();
      lastError = error;
      forbidden ||= error.cause === "youtube-media-forbidden";
      connectionFailed ||= ["TypeError", "TimeoutError"].includes(error.name) || /超时|HTTP 5\d\d/.test(error.message);
      failedMethods.add(track.kind?.toUpperCase() ?? "直链");
      return null;
    }
  };
  const refresh = async sources => chrome.runtime.sendMessage({
    type: "vcl-offscreen-refresh-youtube", url: job.url, clientId: job.media.clientId,
    language: job.language, audioOnly: job.media.audioOnly, triedUrls: [...triedUrls], triedSources: sources,
  }).catch(() => null);
  let media = job.media;
  const alternatives = [...(media.alternatives ?? [])];
  let renewed = false;
  while (media) {
    triedSources.add(media.sourceId);
    const duration = media.duration ?? job.media.duration;
    for (const track of media.tracks) {
      signal.throwIfAborted();
      if (triedUrls.has(track.url)) continue;
      triedUrls.add(track.url);
      if (track.kind === "sabr") {
        deferred.push({track, duration});
        continue;
      }
      const samples = await tryTrack(track, duration);
      if (samples) return {samples};
    }
    if (alternatives.length) {
      media = alternatives.shift();
      continue;
    }
    let refreshed = await refresh([...triedSources]);
    checkedTabId = refreshed?.checkedTabId ?? checkedTabId;
    if (!refreshed?.media && !renewed && !deferred.length) {
      renewed = true;
      refreshed = await refresh([]);
      checkedTabId = refreshed?.checkedTabId ?? checkedTabId;
    }
    if (refreshed?.media?.transcript) return {caption: refreshed.media};
    media = refreshed?.media;
    if (media?.alternatives) alternatives.push(...media.alternatives);
  }
  for (const {track, duration} of deferred) {
    signal.throwIfAborted();
    const samples = await tryTrack(track, duration);
    if (samples) return {samples};
  }
  signal.throwIfAborted();
  const methods = `已尝试${[...failedMethods].join("、")}。`;
  if (forbidden) {
    const message = "YouTube 拒绝下载音轨（HTTP 403）。" + methods + (checkedTabId === undefined
      ? "打开对应播放页后，扩展会自动重试。" : "可以使用「从头采集字幕」。");
    return {failure: {phase: "error", code: "youtube-media-forbidden", checkedTabId, message}};
  }
  if (lastError?.message === AUDIO_TOO_LARGE) throw lastError;
  if (connectionFailed) throw new Error(`YouTube 音轨下载连接中断或超时。${methods}请稍后重试。`);
  return {failure: {phase: "error", code: "youtube-audio-unavailable", checkedTabId,
    message: `未取得完整的 YouTube 音轨。${methods}${checkedTabId === undefined
      ? "打开对应播放页后，扩展会自动重试。" : "可以使用「从头采集字幕」。"}`}};
}

function infer(worker, samples, job, onStep) {
  const {signal} = job.controller;
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    let timer;
    const end = (result, error) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      worker.onmessage = null;
      worker.onerror = null;
      if (error) reject(error);
      else resolve(result);
    };
    const abort = () => end(undefined, signal.reason);
    const restartTimer = () => {
      clearTimeout(timer);
      timer = setTimeout(() => end(undefined, new DOMException("单段转录超时。", "TimeoutError")),
        INFERENCE_STEP_TIMEOUT_MS);
    };
    restartTimer();
    signal.addEventListener("abort", abort, {once: true});
    worker.onmessage = ({data}) => {
      if (data.step) {
        restartTimer();
        onStep(data.step);
      } else if (data.error) {
        end(undefined, new Error(data.error, {cause: data.loading ? "model" : undefined}));
      } else {
        end({...data.result, inferenceMs: data.inferenceMs});
      }
    };
    worker.onerror = event => end(undefined, new Error(event.message || "本地识别进程异常。", {cause: "model"}));
    try {
      const clip = samples.slice();
      worker.postMessage({samples: clip, language: job.language}, [clip.buffer]);
    } catch (error) {
      end(undefined, error);
    }
  });
}

function draftResult(job, draft) {
  const transcript = mergeSegments(draft.partialSegments) || "[音轨未检出语音]";
  const degradedSegments = draft.partialSegments.filter(segment => segment.degraded).length;
  const timeScale = job.media.captureRate ?? 1;
  const segments = draft.partialSegments.filter(segment => segment.text || segment.degraded)
    .map(({start, end, text, degraded}) => ({startSec: start / SAMPLE_RATE * timeScale, endSec: end / SAMPLE_RATE * timeScale,
      text: degraded ? "[该段识别异常]" : text}));
  if (job.media.captureRate && !segments.length) {
    return {phase: "error", message: "采集的音轨中没有识别到语音。请确认视频有声后重试。"};
  }
  return {phase: "ready", transcript, segments, degradedSegments, language: draft.language || job.language, title: job.media.title,
    author: job.media.author, description: job.media.description};
}

async function recognize(job, samples, saved) {
  const {signal} = job.controller;
  const draft = saved ?? {urls: job.cacheKeys, pendingSegments: planSegments(samples), partialSegments: []};
  const {pendingSegments, partialSegments} = draft;
  const last = pendingSegments.at(-1);
  if (last && last.end !== samples.length) {
    // Different AAC renditions can have slightly different encoder padding.
    if (Math.abs(last.end - samples.length) > SAMPLE_RATE || samples.length <= last.start) {
      throw new Error("音轨时长变化，无法对齐已保存的草稿，请重试。");
    }
    last.end = samples.length;
  }
  const resumed = partialSegments.length;
  let degraded = partialSegments.filter(segment => segment.degraded).length;
  let covered = partialSegments.at(-1)?.end ?? 0;
  let measuredSamples = 0;
  let measuredMs = 0;
  let nextWindowAt = 0;

  function update(step = "recognizing", checkpointed = false) {
    if (job.local && !checkpointed) return;
    const pacedMs = measuredMs * (job.lowUsage ? 1 + QUIET_REST_RATIO : 1);
    const timing = vclLocalProgress(pacedMs, measuredSamples, samples.length - covered, SAMPLE_RATE);
    void report(job, {phase: "processing", step, completed: partialSegments.length,
      total: partialSegments.length + pendingSegments.length, resumed, degraded, ...timing});
  }

  async function checkpoint() {
    signal.throwIfAborted();
    await saveSubtitleDraft(job.draftKey, draft);
    signal.throwIfAborted();
  }

  update(resumed ? "resuming" : "recognizing", true);
  while (pendingSegments.length) {
    signal.throwIfAborted();
    await pauseAtBoundary(job);
    const segment = pendingSegments[0];
    const {start, end} = segment;
    const clip = samples.subarray(start, end);
    let result = {text: ""};
    if (hasSpeechInput(clip)) {
      const waitMs = Math.ceil(nextWindowAt - performance.now());
      if (job.lowUsage && waitMs > 0) {
        update("cooling");
        await waitForIdleWindow(job, waitMs);
        await pauseAtBoundary(job);
      }
      try {
        worker ??= new Worker("inference-worker.js", {type: "module"});
        result = await infer(worker, clip, job, update);
        if (result.inferenceMs > 0) {
          measuredMs += result.inferenceMs;
          measuredSamples += end - start;
          nextWindowAt = performance.now() + QUIET_REST_RATIO * result.inferenceMs;
        }
      } catch (error) {
        stopWorker();
        signal.throwIfAborted();
        if (error.cause === "model") throw new Error("SenseVoice 模型加载失败，请在扩展选项中重新下载或导入。");
        console.warn("VideoCaptioner transcription window:", error);
        result = {text: "", degraded: true};
      }
    }
    partialSegments.push({start, end, text: result.text, ...(result.degraded ? {degraded: true} : {})});
    if (result.language && !draft.language) draft.language = result.language;
    pendingSegments.shift();
    covered = end;
    if (result.degraded) degraded += 1;
    await checkpoint();
    update("recognizing", true);
  }
  return draftResult(job, draft);
}

async function run(job) {
  const {signal} = job.controller;
  let result;
  try {
    let draft = await readSubtitleDraft(job.draftKey);
    if (!draft && job.legacyDraftKey) {
      draft = await readSubtitleDraft(job.legacyDraftKey);
      if (draft) await saveSubtitleDraft(job.draftKey, draft, job.legacyDraftKey);
    }
    signal.throwIfAborted();
    if (draft && !draft.pendingSegments.length) {
      await report(job, draftResult(job, draft));
      return;
    }
    await prepareModel(job);
    signal.throwIfAborted();
    await pauseAtBoundary(job);
    let samples;
    if (job.media.youtube) {
      const decoded = await decodeYouTube(job);
      signal.throwIfAborted();
      if (decoded.failure || decoded.caption) {
        await report(job, decoded.failure ?? {...decoded.caption, phase: "ready", source: "site"});
        return;
      }
      samples = decoded.samples;
      await pauseAtBoundary(job);
    } else {
      const blob = job.local || job.media.captureRate ? await vclLocalMedia(job.id) : await download(job);
      signal.throwIfAborted();
      await pauseAtBoundary(job);
      await report(job, {phase: "processing", step: "decoding"});
      try {
        samples = await decodeTrack(blob);
      } catch (error) {
        console.warn("VideoCaptioner audio decode:", error);
        throw new Error(job.local ? "浏览器无法解码该文件。请检查文件是否损坏，或先转换为 WAV。" : "下载完成，浏览器无法解码这条音轨。");
      }
    }
    const inferenceStarted = performance.now();
    result = await recognize(job, samples, draft);
    result.elapsedMs = Math.round(performance.now() - inferenceStarted);
  } catch (error) {
    if (signal.aborted) return;
    result = {phase: "error", message: error.message ?? "后台转录失败，请重试。"};
  }
  await report(job, result);
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.target !== "vcl-offscreen" || sender.url !== chrome.runtime.getURL("bilibili.js")) return false;
  if (message.type === "copy-subtitles") {
    const input = document.createElement("textarea");
    input.value = message.text;
    document.body.append(input);
    try {
      input.select();
      reply(document.execCommand("copy"));
    } catch {
      reply(false);
    } finally {
      input.remove();
    }
  } else if (message.type === "model-status") {
    modelStatus().then(reply);
    return true;
  } else if (message.type === "defer-close") {
    scheduleIdle();
    reply(Boolean(worker) || modelPreparations > 0 || vclPlaybackCaptures.size > 0);
  } else if (message.type === "set-background-mode") {
    for (const job of [active, paused]) {
      if (!job?.queued) continue;
      job.lowUsage = message.lowUsage;
      if (!job.lowUsage) job.endCooling?.();
    }
    reply(true);
  } else if (message.type === "status" || message.type === "paused") {
    const job = message.type === "status" ? active : paused;
    if (job) {
      const {id, tabId, url, queued, state, cacheKeys, language, source, draftKey, local} = job;
      reply({id, tabId, url, queued, state, cacheKeys, language, source, draftKey, local, title: job.media.title});
    } else reply(null);
  } else if (message.type === "start" && !active) {
    idle.cancel();
    const {id, tabId, url, media, language, source, cacheKeys, draftKey, legacyDraftKey, queued, lowUsage, modelSource, local} = message;
    active = {id, tabId, url, media, language, source, cacheKeys, draftKey, legacyDraftKey, queued, lowUsage, modelSource, local,
      controller: new AbortController()};
    void run(active);
    reply(true);
  } else if (active && active.id === message.id && ["cancel", "release"].includes(message.type)) {
    if (message.type === "cancel") {
      active.controller.abort();
      stopWorker();
    }
    active = undefined;
    scheduleIdle();
    reply(true);
  } else if (message.type === "pause" && active?.id === message.id && active.queued && !paused) {
    active.pauseRequested = true;
    active.endCooling?.();
    reply(true);
  } else if (message.type === "resume" && !active && paused?.id === message.id) {
    active = paused;
    paused = undefined;
    active.resume();
    reply(true);
  } else if (message.type === "cancel" && paused?.id === message.id) {
    paused.controller.abort();
    paused = undefined;
    scheduleIdle();
    reply(true);
  } else reply(false);
  return false;
});
