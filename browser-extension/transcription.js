(() => {
  const offscreenPage = chrome.runtime.getURL("offscreen.html");
  const refererRuleId = 1;
  const queueAlarm = "vcl-watch-later-queue";
  const syncAlarm = "vcl-watch-later-sync";
  const optionsPage = chrome.runtime.getURL("options.html");
  const popupPage = chrome.runtime.getURL("popup.html");
  const workbenchPage = chrome.runtime.getURL("workbench.html");
  const collectionPage = chrome.runtime.getURL("collection.html");
  const retryMinutes = [1, 5, 30, 120, 1440];
  const PARTIAL_TRANSCRIPTION_MESSAGE = "部分片段识别失败或出现重复，请重试以获取完整字幕。";
  const SUBTITLE_LOOKUP_TIMEOUT_MS = 25_000;
  const WATCH_LATER_OPEN_SYNC_MS = 15_000;
  const supportedLanguages = ["auto", "zh", "en", "ja"];
  const subtitleLookups = new Map();
  let lastWatchLaterOpenSync = -Infinity;
  let starting;
  let closing;
  let creatingJobPage;
  let clipboardOperations = 0;
  let queueOperations = Promise.resolve();
  let syncOperations;
  let modelOperations = Promise.resolve();

  const videoUrl = value => vclVideoPage(value)?.url ?? null;

  async function hasJobPage() {
    return (await chrome.runtime.getContexts({
      contextTypes: ["OFFSCREEN_DOCUMENT"], documentUrls: [offscreenPage],
    })).length !== 0;
  }

  const jobPage = (type, data = {}) => chrome.runtime.sendMessage({target: "vcl-offscreen", type, ...data});

  function ensureJobPage() {
    creatingJobPage ??= (async () => {
      await closing;
      if (!await hasJobPage()) {
        await chrome.offscreen.createDocument({
          url: "offscreen.html", reasons: ["BLOBS", "CLIPBOARD"],
          justification: "在本机解码转录音轨，并在视频页失去焦点时将字幕复制到剪贴板。",
        });
      }
    })().finally(() => { creatingJobPage = undefined; });
    return creatingJobPage;
  }

  async function jobStatus(type = "status") {
    await closing;
    if (!await hasJobPage()) return null;
    try {
      return await jobPage(type);
    } catch (error) {
      if (await hasJobPage()) throw error;
      return null;
    }
  }

  async function showState(tabId, url, state) {
    if (tabId === undefined) return;
    const badges = {resolving: "…", downloading: "↓", processing: "…", ready: "✓", error: "!"};
    await Promise.allSettled([
      chrome.action.setBadgeText({tabId, text: badges[state.phase] ?? ""}),
      chrome.tabs.sendMessage(tabId, {type: "vcl-transcription-state", url, ...state}, {frameId: 0}),
    ]);
  }

  function audioReferer(urls = []) {
    return chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [refererRuleId],
      addRules: urls.length ? [{
        id: refererRuleId,
        priority: 1,
        action: {
          type: "modifyHeaders",
          requestHeaders: [{header: "Referer", operation: "set", value: "https://www.bilibili.com/"}],
        },
        condition: {
          requestDomains: [...new Set(urls.map(url => new URL(url).hostname))],
          initiatorDomains: [chrome.runtime.id],
          resourceTypes: ["xmlhttprequest"],
        },
      }] : [],
    });
  }

  function closeIdle() {
    if (starting || creatingJobPage || clipboardOperations || closing) return closing;
    closing = (async () => {
      if (await hasJobPage()) {
        if (await jobPage("status") || await jobPage("paused")) return;
        if (!await jobPage("defer-close")) await chrome.offscreen.closeDocument();
      }
      await audioReferer();
    })().catch(error => console.warn("VideoCaptioner background cleanup:", error))
      .finally(() => { closing = undefined; });
    return closing;
  }

  function readYouTubePlayer(videoId) {
    const responses = [
      document.getElementById("movie_player")?.getPlayerResponse?.(),
      window.ytInitialPlayerResponse,
    ];
    const player = responses.find(response => response?.videoDetails?.videoId === videoId
      && response.playabilityStatus?.status === "OK" && !response.videoDetails.isLive);
    if (!player) return null;
    return {videoDetails: player.videoDetails, streamingData: player.streamingData, captions: player.captions,
      playerConfig: player.playerConfig, clientInfo: window.ytcfg?.get?.("INNERTUBE_CONTEXT")?.client};
  }

  function youtubeMediaAddress(value, playbackOnly = false) {
    if (typeof value !== "string") return null;
    try {
      const url = new URL(value);
      if (url.protocol === "https:" && !url.username && !url.password && url.hostname.endsWith(".googlevideo.com")
        && (!playbackOnly || url.pathname === "/videoplayback")) return url.href;
    } catch {}
    return null;
  }

  function audioFromYouTubePlayer(player, clientInfo) {
    const streaming = player?.streamingData;
    const audio = (streaming?.adaptiveFormats ?? [])
      .filter(format => /^audio\/(mp4|webm)\b/.test(format.mimeType ?? "") && format.url && !format.drmFamilies?.length)
      .sort((a, b) => (b.audioTrack?.audioIsDefault === true) - (a.audioTrack?.audioIsDefault === true)
        || a.bitrate - b.bitrate);
    const combined = (streaming?.formats ?? [])
      .filter(format => /^video\/mp4\b.*\bmp4a\./.test(format.mimeType ?? "") && format.url && !format.drmFamilies?.length)
      .sort((a, b) => a.bitrate - b.bitrate);
    const tracks = new Map();
    for (const format of [...audio, ...combined.slice(0, 1)]) {
      const url = youtubeMediaAddress(format.url, true);
      if (url) tracks.set(url, {url, type: format.mimeType.split(";")[0], length: Number(format.contentLength) || undefined});
    }
    const candidates = [...tracks.values()].slice(0, 4);
    for (const [kind, value] of [["hls", streaming?.hlsManifestUrl], ["dash", streaming?.dashManifestUrl]]) {
      const url = youtubeMediaAddress(value);
      if (url) candidates.push({kind, url});
    }
    const config = player.playerConfig?.mediaCommonConfig?.mediaUstreamerRequestConfig?.videoPlaybackUstreamerConfig;
    const sabr = youtubeMediaAddress(streaming?.serverAbrStreamingUrl, true);
    if (sabr && config && clientInfo?.clientVersion) {
      const formats = (streaming.adaptiveFormats ?? [])
        .filter(format => /^audio\/mp4\b/.test(format.mimeType ?? "") && format.lastModified && !format.drmFamilies?.length)
        .map(({itag, mimeType, bitrate, lastModified, approxDurationMs, audioChannels, audioTrack}) => (
          {itag, mimeType, bitrate, lastModified, approxDurationMs, audioChannels, audioTrack}));
      if (formats.length) candidates.push({kind: "sabr", url: sabr, config, formats, clientInfo});
    }
    if (!candidates.length) return null;
    const {title, author, lengthSeconds, shortDescription: description} = player.videoDetails;
    return {youtube: true, tracks: candidates, duration: Number(lengthSeconds) || undefined, title, author, description};
  }

  async function readYouTubePageMedia(tabId, video, language, audioOnly) {
    const [{result}] = await chrome.scripting.executeScript({
      target: {tabId}, world: "MAIN", func: readYouTubePlayer, args: [video.key],
    });
    const current = await chrome.tabs.get(tabId).catch(() => null);
    if (!result || vclVideoPage(current?.url)?.url !== video.url) return null;
    const {clientVersion, osName, osVersion} = result.clientInfo ?? {};
    return (!audioOnly && await vclReadYouTubeCaption(result, language))
      || audioFromYouTubePlayer(result, {clientName: 1, clientVersion, osName, osVersion});
  }

  async function findYouTubePlaybackTab(video, tabId) {
    const tabs = tabId === undefined ? await readyYouTubeTabs() : [await chrome.tabs.get(tabId).catch(() => null)];
    return tabs.find(tab => vclVideoPage(tab?.url)?.url === video.url);
  }

  async function mediaFromYouTubeTab(playing, video, language, audioOnly) {
    if (!audioOnly && await vclEnsureYouTubeControls(playing.id)) {
      const result = await chrome.tabs.sendMessage(playing.id, {type: "vcl-youtube-read-transcript", url: video.url},
        {frameId: 0}).catch(() => null);
      const current = await chrome.tabs.get(playing.id).catch(() => null);
      if (result?.transcript && vclVideoPage(current?.url)?.url === video.url) return result;
    }
    return readYouTubePageMedia(playing.id, video, language, audioOnly).catch(() => null);
  }

  async function prepareYouTubeMedia(video, language,
    {tabId, audioOnly = false, previousClient, triedUrls = [], triedSources = []} = {}) {
    const attempted = new Set(triedUrls);
    const available = [];
    const untried = media => {
      if (!media?.youtube) return media;
      const tracks = media.tracks.filter(track => !attempted.has(track.url));
      return tracks.length ? {...media, tracks} : null;
    };
    const playing = await findYouTubePlaybackTab(video, tabId);
    if (playing && !triedSources.includes("page")) {
      const media = untried(await mediaFromYouTubeTab(playing, video, language, audioOnly));
      if (media?.transcript) return media;
      if (media) available.push({...media, sourceId: "page"});
    }
    let needsPage = false;
    let lastFailure;
    const deadline = Date.now() + 8000;
    const clients = [...VCL_YOUTUBE_CLIENTS].sort((a, b) => Number(a.id === previousClient) - Number(b.id === previousClient));
    for (const client of clients) {
      if (available.length && (audioOnly || Date.now() >= deadline)) break;
      if (triedSources.includes(client.id)) continue;
      try {
        const player = await vclYouTubePlayerRequest(video.key, client);
        const status = player?.playabilityStatus?.status;
        if (["LOGIN_REQUIRED", "UNPLAYABLE"].includes(status)) needsPage = true;
        if (status !== "OK" || player.videoDetails?.videoId !== video.key || player.videoDetails.isLive) continue;
        const {clientVersion, deviceMake, deviceModel, osName, osVersion} = client.client;
        const clientInfo = {clientName: Number(client.id), clientVersion, deviceMake, deviceModel, osName, osVersion};
        const media = (!audioOnly && await vclReadYouTubeCaption(player, language))
          || untried(audioFromYouTubePlayer(player, clientInfo));
        if (media?.transcript) return media;
        if (media) available.push({...media, clientId: client.id, sourceId: client.id});
      } catch (error) {
        lastFailure = error;
      }
    }
    if (available.length) {
      const [first, ...alternatives] = available;
      return {...first, alternatives};
    }
    if (!needsPage && lastFailure) {
      throw new Error("读取 YouTube 播放信息超时或连接中断。请稍后重试。");
    }
    const message = needsPage && !playing ? "YouTube 要求播放验证。请打开对应视频页，按页面提示完成验证。"
      : "YouTube 暂未提供可直接读取的字幕或音轨。可在播放页重试，或导入本地文件转录。";
    throw new Error(message, {cause: "youtube-audio-unavailable"});
  }

  async function languageFor() {
    const {transcriptionLanguage} = await chrome.storage.local.get("transcriptionLanguage").catch(() => ({}));
    return supportedLanguages.includes(transcriptionLanguage)
      ? transcriptionLanguage : "auto";
  }

  async function start(tabId, video, queued, checkedPart, requestedLanguage, modelSource) {
    if (starting) return {busy: true};
    const task = {id: queued?.id ?? crypto.randomUUID(), tabId, url: video.url,
      controller: new AbortController(), canceled: false};
    starting = task;
    try {
      await closing;
      if (await jobStatus()) return {busy: true};
      const needsVideoInfo = video.site === "bilibili" && !checkedPart;
      await showState(tabId, video.url, {phase: "resolving", step: needsVideoInfo ? "video-info" : undefined});
      const language = requestedLanguage ?? await languageFor();
      const cached = queued && await readSavedSubtitle(video.url, language);
      if (cached) return {ready: true, source: cached.source, degradedSegments: cached.degradedSegments};
      if (queued?.groupProbe && !checkedPart && !(queued.siteCheckedAt > Date.now() - 600_000)) {
        await new Promise(resolve => setTimeout(resolve, 1500 + Math.random() * 1500));
      }
      const part = needsVideoInfo ? await bilibiliPart(new URL(video.url), task.controller.signal, queued).catch(error => {
        throw new Error(`无法取得 B 站视频信息。${bilibiliRequestProblem(error)}`);
      }) : checkedPart;
      const cacheKeys = part?.cacheKeys ?? [video.url];
      const canonicalUrl = cacheKeys.find(url => url.includes("/video/BV")) ?? cacheKeys[0];
      const source = requestedLanguage ? "manual" : language;
      const draftKey = queued?.captureRate ? `capture:${queued.id}`
        : `${requestedLanguage ? "manual:" : ""}${language}:${part?.cid ?? ""}:${canonicalUrl}`;
      const legacyDraftKey = !queued?.captureRate && !requestedLanguage && language === "auto"
        ? `${video.site === "bilibili" ? "zh" : "en"}:${part?.cid ?? ""}:${canonicalUrl}` : undefined;
      if (part && !checkedPart && !requestedLanguage && !(queued?.siteCheckedAt > Date.now() - 600_000)) {
        const subtitles = await readBilibiliSubtitles(part, task.controller.signal).catch(error => {
          task.controller.signal.throwIfAborted();
          if (isBilibiliConnectionFailure(error)) return null;
          throw new Error(`无法读取站内字幕。${bilibiliRequestProblem(error)}`);
        });
        if (subtitles) {
          await saveSubtitle(cacheKeys, "site", subtitles);
          return {ready: true, source: "site"};
        }
      }
      const {backgroundTranscriptionMode} = queued
        ? await chrome.storage.local.get("backgroundTranscriptionMode").catch(() => ({})) : {};
      const lowUsage = Boolean(queued && !queued.captureRate) && backgroundTranscriptionMode !== "fast";
      if (task.canceled) return {canceled: true};
      if (needsVideoInfo) await showState(tabId, video.url, {phase: "resolving"});
      const media = queued?.captureRate ? {captureRate: queued.captureRate, title: queued.title}
        : part ? await bilibiliAudio(part, lowUsage).catch(error => {
        throw new Error(`无法获取 B 站音轨地址。${bilibiliRequestProblem(error)}`);
      }) : await prepareYouTubeMedia(video, language, {tabId, audioOnly: Boolean(requestedLanguage)});
      if (media.transcript) {
        await saveSubtitle(cacheKeys, "site", media);
        return {ready: true, source: "site"};
      }
      if (task.canceled) return {canceled: true};
      await ensureJobPage();
      if (!queued && !modelSource) {
        const model = await jobPage("model-status");
        if (model?.state === "missing" || model?.state === "damaged") return {modelNeeded: true};
      }
      if (video.site === "bilibili") await audioReferer(media.urls);
      if (task.canceled) return {canceled: true};
      if (media.youtube) {
        media.title ||= queued?.title;
        media.audioOnly = Boolean(requestedLanguage);
      }
      const response = await jobPage("start", {
        id: task.id, tabId, url: video.url, media,
        language, source, cacheKeys, queued: Boolean(queued),
        lowUsage, draftKey, legacyDraftKey, modelSource,
      });
      if (response !== true) throw new Error("无法启动本地转录，请稍后重试。");
      return {ok: true};
    } catch (error) {
      if (task.canceled) return {canceled: true};
      console.warn("VideoCaptioner background transcription:", error);
      return {error: error.name === "Error" ? error.message : "获取音轨失败。请检查网络后重试。",
        code: error.cause === "youtube-audio-unavailable" ? error.cause : undefined};
    } finally {
      starting = undefined;
      void closeIdle();
    }
  }

  async function cancel(tabId, url, navigating = false) {
    if (await hasJobPage()) {
      void chrome.runtime.sendMessage({target: "vcl-playback-capture", type: "capture-cleanup", tabId, url, navigating})
        .catch(() => {});
    }
    const matches = otherUrl => navigating ? otherUrl !== url : otherUrl === url;
    const lookup = subtitleLookups.get(tabId);
    if (lookup && matches(lookup.url)) lookup.controller.abort();
    if (starting?.tabId === tabId && matches(starting.url)) {
      starting.canceled = true;
      starting.controller?.abort();
    }
    const changed = await serialQueue(async () => {
      const waiting = await readPriorities();
      const remaining = waiting.filter(request => request.tabId !== tabId || !matches(request.video.url));
      if (remaining.length !== waiting.length) await savePriorities(remaining);
      const job = await jobStatus();
      if (job?.tabId === tabId && matches(job.url)) {
        await jobPage("cancel", {id: job.id});
        if (!starting) await closeIdle();
        return true;
      }
      return remaining.length !== waiting.length;
    });
    if (changed) void runQueue().catch(() => {});
    await chrome.action.setBadgeText({tabId, text: ""}).catch(() => {});
    return true;
  }

  const readQueue = async () => (await chrome.storage.local.get("watchLaterQueue")).watchLaterQueue ?? [];
  const saveQueue = queue => chrome.storage.local.set({watchLaterQueue: queue});
  const readPriorities = async () => (await chrome.storage.session.get("prioritySubtitles")).prioritySubtitles ?? [];
  const savePriorities = requests => chrome.storage.session.set({prioritySubtitles: requests});
  const pending = task => task.status === "queued" || task.status === "running";
  const queueSettings = ["watchLaterAuto", "watchLaterSync", "youtubeWatchLaterAuto", "youtubeWatchLaterSync"];

  function automaticAllowed(task, settings) {
    return vclVideoPage(task.url)?.site === "youtube"
      ? settings.youtubeWatchLaterAuto === true && settings.youtubeWatchLaterSync?.ok
      : settings.watchLaterAuto !== false && settings.watchLaterSync?.ok;
  }

  async function readyYouTubeTabs() {
    return (await chrome.tabs.query({url: "https://www.youtube.com/*", status: "complete"}))
      .filter(tab => !tab.incognito && Number.isInteger(tab.id));
  }

  function serialQueue(operation) {
    const result = queueOperations.then(operation);
    queueOperations = result.catch(error => console.warn("VideoCaptioner watch later:", error));
    return result;
  }

  async function ensureQueueAlarm() {
    if (!await chrome.alarms.get(queueAlarm)) {
      await chrome.alarms.create(queueAlarm, {periodInMinutes: 1});
    }
  }

  function updateTask(task, status, message) {
    if (status === "ready" && task.status !== "ready") task.finishedAt = Date.now();
    task.status = status;
    task.message = message ?? "";
    if (status !== "ready") {
      delete task.source;
      delete task.degradedSegments;
    }
    delete task.waitingForYouTubeVideo;
    delete task.waitingForYouTubeTab;
    if (status === "error" && task.automatic) {
      const step = Math.min(task.failures ?? 0, retryMinutes.length - 1);
      task.retryAt = Date.now() + retryMinutes[step] * 60_000;
      task.failures = step + 1;
    } else if (status === "ready" || status === "canceled") {
      delete task.retryAt;
      delete task.failures;
    }
  }

  async function releaseCapturedMedia(task) {
    if (!task.captureRate) return;
    await vclRemoveLocalMedia(task.id).catch(() => {});
    delete task.captureRate;
  }

  async function finish(job, queue) {
    let state = job.state;
    if (job.local) {
      const ready = state.phase === "ready";
      const saved = await changeLocalJob(job.id,
        {status: ready ? "ready" : "error", progress: undefined, message: state.message, finishedAt: Date.now()},
        ready ? {...state, platform: "本地文件", language: state.language || job.language} : undefined);
      await jobPage("release", {id: job.id});
      if (saved) {
        await chrome.storage.local.set({localTranscriptionChangedAt: Date.now()}).catch(() => {});
        await vclRemoveLocalMedia(job.id).catch(error => console.warn("VideoCaptioner local cleanup:", error));
        if (ready) {
          await chrome.notifications.create(`vcl-local:${job.id}`, {
            type: "basic", iconUrl: chrome.runtime.getURL("icon-v-128.png"),
            title: "本地转录完成", message: saved.title.slice(0, 100),
          }).catch(() => {});
        }
      }
      return;
    }
    const source = state.source ?? job.source ?? job.language;
    const task = job.queued ? queue.find(item => item.id === job.id && item.status === "running")
      : state.phase === "ready" && queue.find(item => job.cacheKeys.includes(item.url));
    if (task || !job.queued) {
      if (state.phase === "ready") {
        try {
          state = {...state, source, transcriptionLanguage: job.language};
          await saveSubtitle(job.cacheKeys, source, state, job.draftKey);
        } catch (error) {
          console.warn("VideoCaptioner subtitle cache:", error);
          state = {...state, storageWarning: "字幕未能保存到本机，可重试。"};
        }
      }
      if (task) {
        await releaseCapturedMedia(task);
        if (["youtube-media-forbidden", "youtube-audio-unavailable"].includes(state.code)) {
          const playing = await findYouTubePlaybackTab(vclVideoPage(job.url));
          if (playing && playing.id !== state.checkedTabId) updateTask(task, "queued");
          else {
            updateTask(task, "error", state.message);
            task.waitingForYouTubeVideo = true;
          }
          delete task.retryAt;
          delete task.failures;
        } else if (state.phase === "error" || state.storageWarning) {
          updateTask(task, "error", state.message || state.storageWarning
            || "后台转录失败，请重试。");
        } else {
          updateTask(task, "ready");
          task.source = source;
          task.degradedSegments = state.degradedSegments;
        }
        await saveQueue(queue);
      }
      if (!job.queued) {
        await showState(job.tabId, job.url, state);
      }
    }
    await jobPage("release", {id: job.id});
  }

  function terminal(job) {
    return ["ready", "error"].includes(job?.state?.phase);
  }

  function isSameVideo(job, request) {
    return job.url === request.video.url || request.part?.cacheKeys?.includes(job.url);
  }

  async function runPriority(requests, paused) {
    while (requests.length) {
      const request = requests[0];
      const {tabId, part, language, modelSource} = request;
      const tab = await chrome.tabs.get(tabId).catch(() => null);
      const video = vclVideoPage(tab?.url);
      let running = false;
      if (video && isSameVideo(video, request)) {
        const {saved} = await subtitleStatus(video);
        if (saved && !language) {
          await showState(tabId, video.url, {phase: "ready", ...saved});
        } else if (!language && paused && isSameVideo(paused, request)) {
          running = await jobPage("resume", {id: paused.id});
          if (running) await showState(tabId, video.url, {phase: "queued", running: true});
        } else {
          const result = await start(tabId, video, undefined, part, language, modelSource);
          if (result.busy) return true;
          if (result.modelNeeded) await showState(tabId, video.url, {phase: "model-needed", language});
          if (result.error) await showState(tabId, video.url, {phase: "error", message: result.error, code: result.code});
          running = result.ok;
        }
      }
      requests.shift();
      await savePriorities(requests);
      if (running) return true;
    }
    return false;
  }

  function runQueue() {
    return serialQueue(async () => {
      const settings = await chrome.storage.local.get(["watchLaterQueue", ...queueSettings]);
      const queue = settings.watchLaterQueue ?? [];
      let active = await jobStatus();
      if (terminal(active)) {
        await finish(active, queue);
        active = null;
      }
      const requests = await readPriorities();
      const local = (!active || active.queued) && (await readLocalJobs()).filter(vclLocalPending)
        .sort((left, right) => left.createdAt - right.createdAt)[0];
      if (starting || active) {
        if (active?.queued && (local || (requests.length
          && (requests[0].language || !isSameVideo(active, requests[0]))))) {
          await jobPage("pause", {id: active.id});
        }
        return;
      }
      const paused = await jobStatus("paused");
      if (requests.length && await runPriority(requests, paused)) return;
      if (local) {
        await ensureQueueAlarm();
        starting = {id: local.id};
        try {
          await ensureJobPage();
          await changeLocalJob(local.id, {status: "running", progress: {phase: "processing", step: "reading"}});
          const started = await jobPage("start", {id: local.id, local: true, language: local.language,
            cacheKeys: [], draftKey: `local:${local.id}`, media: {title: local.title}, lowUsage: false});
          if (!started) throw new Error("无法启动本地转录，请重新选择文件。");
        } catch (error) {
          await changeLocalJob(local.id, {status: "error", message: error.message, finishedAt: Date.now()});
          await vclRemoveLocalMedia(local.id).catch(() => {});
          void runQueue().catch(() => {});
        } finally {
          starting = undefined;
        }
        return;
      }
      if (paused) {
        if (queue.some(item => item.id === paused.id && item.status === "running")) {
          if (await jobPage("resume", {id: paused.id})) return;
        } else await jobPage("cancel", {id: paused.id});
      }
      const availableProbes = queue.filter(task => task.batchProbe && task.status === "queued");
      const probe = availableProbes[0]?.groupProbe ? availableProbes.slice(0, 1)
        : availableProbes.filter(task => !task.groupProbe).slice(0, 3);
      if (probe.length) {
        await ensureQueueAlarm();
        if (probe[0].groupProbe) await new Promise(resolve => setTimeout(resolve, 1500 + Math.random() * 1500));
        const remaining = new Map((await vclProbeCollection(probe)).map(task => [task.url, task]));
        for (const task of probe) {
          delete task.batchProbe;
          const unchecked = remaining.get(task.url);
          if (unchecked) {
            task.siteCheckedAt = unchecked.siteCheckedAt;
          } else {
            updateTask(task, "ready");
            task.source = (await readSavedSubtitle(task.url, "auto"))?.source;
          }
        }
        await saveQueue(queue);
        void runQueue().catch(() => {});
        return;
      }
      const now = Date.now();
      const item = queue.find(task => task.automatic
        ? automaticAllowed(task, settings) && (pending(task) || (task.status === "error" && task.retryAt <= now))
        : pending(task));
      if (!item) {
        const retryingYouTube = queue.some(task => task.automatic && task.status === "error" && task.retryAt > now
          && vclVideoPage(task.url)?.site === "youtube" && automaticAllowed(task, settings));
        if (retryingYouTube) await ensureQueueAlarm();
        else await chrome.alarms.clear(queueAlarm);
        void closeIdle();
        return;
      }
      await ensureQueueAlarm();
      updateTask(item, "running");
      await saveQueue(queue);
      const result = await start(undefined, vclVideoPage(item.url), item);
      if (result.ok) return;
      if (!result.busy) await releaseCapturedMedia(item);
      updateTask(item, modelQueueStatus(result), result.error);
      if (result.code === "youtube-audio-unavailable") {
        item.waitingForYouTubeVideo = true;
        delete item.retryAt;
        delete item.failures;
      }
      if (result.ready) {
        item.source = result.source;
        item.degradedSegments = result.degradedSegments;
      }
      await saveQueue(queue);
      if (!result.busy) void runQueue().catch(() => {});
    });
  }

  async function queueSnapshot({unified = false, includeForeground = false} = {}) {
    const queue = await readQueue();
    const [active, paused] = unified || includeForeground || queue.some(pending)
      ? await Promise.all([jobStatus(), jobStatus("paused")]) : [];
    const {watchLaterAuto, watchLaterSync} = await chrome.storage.local.get(["watchLaterAuto", "watchLaterSync"]);
    const state = {
      queue: queue.map(item => item.id === active?.id && !terminal(active)
        ? {...item, progress: active.state}
        : item.id === paused?.id ? {...item, progress: {...paused.state, step: "paused"}} : item),
      automatic: watchLaterAuto !== false, sync: watchLaterSync,
    };
    if (includeForeground && active && !active.queued && !active.local && !terminal(active)) {
      state.queue.unshift({url: active.url, status: "running", progress: active.state});
    }
    if (!unified) return state;
    const [local, history] = await Promise.all([readLocalJobs(), readTranscriptionHistory()]);
    const localTasks = local.sort((left, right) => right.createdAt - left.createdAt).map(item => ({
      ...item, local: true, url: `${workbenchPage}#${item.id}`,
      progress: item.id === active?.id && !terminal(active) ? active.state : item.progress,
    }));
    const current = active && !terminal(active) && (localTasks.find(item => item.id === active.id)
      ?? state.queue.find(item => item.id === active.id)
      ?? {id: active.id, url: active.url, title: active.title || active.url, progress: active.state,
        status: "running", foreground: true});
    const historyByUrl = new Map(history.flatMap(item => item.urls.map(url => [url, item])));
    const videoTasks = state.queue.filter(item => item.source !== "site").map(item => {
      const recorded = historyByUrl.get(item.url);
      return item.status === "ready" && recorded ? {...item, finishedAt: recorded.finishedAt,
        source: recorded.source, urls: recorded.urls} : item;
    });
    const listedUrls = new Set(videoTasks.flatMap(item => [item.url, ...(item.urls ?? [])]));
    const completed = history.filter(item => !item.urls.some(url => listedUrls.has(url)));
    const tasks = [...localTasks, ...(current?.foreground ? [current] : []), ...videoTasks, ...completed];
    return {...state, tasks, current};
  }

  async function recentTasks(tasks) {
    const candidates = tasks.filter(item => item.status === "ready" && item.source !== "site")
      .sort((left, right) => (right.finishedAt ?? 0) - (left.finishedAt ?? 0));
    const recent = [];
    for (const item of candidates) {
      const target = item.local ? {id: item.id}
        : {url: item.url, source: item.source, urls: item.urls};
      if (!item.local && !await transcribedVideo(target, true)) continue;
      recent.push({title: item.title || item.url, url: item.url, target});
      if (recent.length === 2) break;
    }
    return recent;
  }

  async function transcribedVideo(target, keyOnly = false) {
    if (!["manual", ...supportedLanguages].includes(target.source) || !videoUrl(target.url)) return null;
    for (const url of [target.url, ...(Array.isArray(target.urls) ? target.urls.slice(0, 4) : [])]) {
      if (videoUrl(url) !== url) continue;
      const result = await readTranscribedSubtitle(url, target.source, keyOnly);
      if (result) return result;
    }
    return null;
  }

  async function popupTranscript(target = {}) {
    const result = VCL_LOCAL_ID.test(target.id ?? "") ? await readLocalResult(target.id) : await transcribedVideo(target);
    if (!result?.transcript?.trim()) return {error: "字幕已清理或尚未就绪。"};
    const {title, description, transcript} = result;
    return {title, description, transcript};
  }

  async function subtitleStatus(video) {
    const language = await languageFor();
    const saved = await readSavedSubtitle(video.url, language).catch(() => undefined);
    if (saved) return {saved};
    const settings = await chrome.storage.local.get(["watchLaterQueue", ...queueSettings]);
    const {watchLaterQueue = []} = settings;
    const task = watchLaterQueue.find(item => item.url === video.url || item.urls?.includes(video.url));
    for (const link of task?.urls ?? []) {
      if (link === video.url) continue;
      const alternate = await readSavedSubtitle(link, language).catch(() => undefined);
      if (alternate) return {saved: alternate};
    }
    const captureFailure = video.site === "youtube" && task?.status === "error" && task.waitingForYouTubeVideo
      ? {message: task.message, code: /HTTP 403/i.test(task.message) ? "youtube-media-forbidden" : "youtube-audio-unavailable"}
      : undefined;
    return {captureFailure, queued: task && pending(task) && (!task.automatic
      || automaticAllowed(task, settings)) ? task.status : undefined};
  }

  async function popupSnapshot(message) {
    const [snapshot, tab] = await Promise.all([
      queueSnapshot({unified: true}),
      Number.isInteger(message.tabId) ? chrome.tabs.get(message.tabId).catch(() => null) : null,
    ]);
    const {tasks, current: active} = snapshot;
    const video = vclVideoPage(tab?.url);
    let caption;
    if (video && video.url === message.url) {
      const state = await subtitleStatus(video);
      caption = {cached: Boolean(state.saved), queued: state.queued};
    }
    return {
      caption, automatic: snapshot.automatic, syncFailed: snapshot.sync?.ok === false,
      ready: tasks.filter(task => task.status === "ready").length,
      waiting: tasks.filter(task => task.status === "queued" || task.progress?.step === "paused").length,
      running: active && {title: active.title, url: active.url, progress: active.progress},
      recent: await recentTasks(tasks),
    };
  }

  async function lookupSubtitle(tabId, video, signal, language, modelSource) {
    let status = await subtitleStatus(video);
    signal.throwIfAborted();
    if (status.saved && !language) return status;
    let part;
    let subtitleTimedOut = false;
    if (video.site === "bilibili" && !language) {
      part = await bilibiliPart(new URL(video.url), signal).catch(error => {
        signal.throwIfAborted();
        throw new Error(`无法取得 B 站视频信息。${bilibiliRequestProblem(error)}`);
      });
      const subtitles = await readBilibiliSubtitles(part, signal).catch(error => {
        signal.throwIfAborted();
        if (!isBilibiliConnectionFailure(error)) throw error;
        subtitleTimedOut = true;
        return null;
      });
      signal.throwIfAborted();
      if (subtitles) {
        void saveSubtitle(part.cacheKeys, "site", subtitles)
          .catch(error => console.warn("VideoCaptioner subtitle cache:", error));
        return {saved: {...subtitles, source: "site"}};
      }
      status = await subtitleStatus(video);
      if (status.saved) return status;
    }
    const result = await serialQueue(async () => {
      signal.throwIfAborted();
      const tab = await chrome.tabs.get(tabId).catch(() => null);
      const current = vclVideoPage(tab?.url);
      if (!current || !isSameVideo(current, {video, part})) return {canceled: true};
      const active = await jobStatus();
      signal.throwIfAborted();
      if (!language && active?.queued && isSameVideo(active, {video, part})) return {queued: "running"};
      const requests = (await readPriorities()).filter(request => request.tabId !== tabId);
      requests.push({tabId, video, part, language, modelSource});
      await ensureQueueAlarm();
      signal.throwIfAborted();
      await savePriorities(requests);
      if (signal.aborted) {
        await savePriorities(requests.filter(request => request.tabId !== tabId));
        signal.throwIfAborted();
      }
      return {priority: true, subtitleTimedOut};
    });
    if (result.priority) void runQueue().catch(() => {});
    return result;
  }

  async function requestSubtitle(tabId, video, language, modelSource) {
    subtitleLookups.get(tabId)?.controller.abort();
    const controller = new AbortController();
    const lookup = {url: video.url, controller};
    subtitleLookups.set(tabId, lookup);
    const timer = setTimeout(() => controller.abort(new DOMException("读取字幕超时。", "TimeoutError")),
      SUBTITLE_LOOKUP_TIMEOUT_MS);
    const interrupted = new Promise(resolve => {
      controller.signal.addEventListener("abort", () => {
        resolve(controller.signal.reason.name === "TimeoutError"
          ? {error: "读取字幕超时，请重试。"} : {canceled: true});
      }, {once: true});
    });
    try {
      return await Promise.race([lookupSubtitle(tabId, video, controller.signal, language, modelSource), interrupted]);
    } catch (error) {
      if (error.name === "TimeoutError") return {error: "读取字幕超时，请重试。"};
      if (controller.signal.aborted) return {canceled: true};
      throw error;
    } finally {
      clearTimeout(timer);
      if (subtitleLookups.get(tabId) === lookup) subtitleLookups.delete(tabId);
    }
  }

  function queueItem(entry, automatic = false) {
    return {
      id: crypto.randomUUID(), url: entry.url, urls: entry.urls,
      cid: entry.cid, author: entry.author, description: entry.description,
      title: typeof entry.title === "string" ? entry.title.slice(0, 400) : entry.url,
      status: "queued", automatic, collectionTask: entry.collectionTask === true,
    };
  }

  function changeQueue(message) {
    const result = serialQueue(async () => {
      const queue = await readQueue();
      if (message.type === "vcl-watch-later-enqueue") {
        if (!Array.isArray(message.items)) throw new Error("请选择要提前转录的视频。");
        for (const entry of message.items) {
          const video = vclVideoPage(entry?.url);
          if (!video || video.url !== entry.url || video.site === "youtube" && entry.batchProbe) continue;
          const index = queue.findIndex(item => item.url === video.url);
          if (index < 0 || !pending(queue[index]) || (queue[index].automatic && queue[index].status === "queued")) {
            if (index >= 0) queue.splice(index, 1);
            queue.push({...queueItem({url: video.url, title: entry.title, collectionTask: entry.batchProbe}),
              batchProbe: entry.batchProbe === true, groupProbe: entry.groupProbe === true});
          } else if (entry.batchProbe && queue[index].status === "queued") {
            queue[index].batchProbe = true;
            if (entry.groupProbe) queue[index].groupProbe = true;
            queue[index].collectionTask = true;
          } else if (entry.batchProbe) {
            queue[index].collectionTask = true;
          }
        }
      } else {
        const index = queue.findIndex(item => item.id === message.id);
        if (index >= 0) {
          const task = queue[index];
          if (message.type === "vcl-watch-later-retry" && ["error", "canceled"].includes(task.status)) {
            const settings = await chrome.storage.local.get(queueSettings);
            queue.splice(index, 1);
            queue.push(queueItem(task, Boolean(task.automatic && automaticAllowed(task, settings))));
          } else if (message.type === "vcl-watch-later-cancel" && pending(task)) {
            const active = await jobStatus();
            if (active?.id === task.id && terminal(active)) {
              await finish(active, queue);
            } else {
              await releaseCapturedMedia(task);
              updateTask(task, "canceled");
              await saveQueue(queue);
              if (active?.id === task.id || (await jobStatus("paused"))?.id === task.id) {
                await jobPage("cancel", {id: task.id});
              }
            }
          }
        }
      }
      if (queue.some(pending)) await ensureQueueAlarm();
      await saveQueue(queue);
      return {queue};
    });
    void result.then(() => runQueue(), () => {}).catch(() => {});
    return result;
  }

  function syncWatchLater() {
    if (syncOperations) return syncOperations;
    const result = (async () => {
      let items;
      try {
        items = await readWatchLater();
      } catch (error) {
        const message = error.name === "Error" ? error.message : "同步「稍后再看」超时，将自动重试。";
        const {watchLaterSync, subtitleCacheCheckedOfflineAt = 0} =
          await chrome.storage.local.get(["watchLaterSync", "subtitleCacheCheckedOfflineAt"]);
        const updates = {};
        if (watchLaterSync?.ok !== false || watchLaterSync.message !== message) {
          updates.watchLaterSync = {ok: false, message};
        }
        const now = Date.now();
        if (now - subtitleCacheCheckedOfflineAt >= SUBTITLE_DAY_MS) {
          await manageSubtitleCache(await cacheMembership(null), "expire");
          updates.subtitleCacheCheckedOfflineAt = now;
          updates.subtitleCacheChangedAt = now;
        }
        if (Object.keys(updates).length) await chrome.storage.local.set(updates);
        throw new Error(message);
      }
      return serialQueue(async () => {
        const {watchLaterQueue = [], watchLaterAuto, watchLaterMemberUrls = [], subtitleCacheCheckedAt = 0} =
          await chrome.storage.local.get([
            "watchLaterQueue", "watchLaterAuto", "watchLaterMemberUrls", "subtitleCacheCheckedAt",
          ]);
        const previousQueue = JSON.stringify(watchLaterQueue);
        const members = new Set(items.flatMap(item => item.urls));
        const queue = watchLaterQueue.filter(task => vclVideoPage(task.url)?.site === "youtube" || task.collectionTask || members.has(task.url));
        if (queue.length !== watchLaterQueue.length) {
          const active = await jobStatus();
          if (active?.queued && !queue.some(task => task.id === active.id)) {
            if (terminal(active)) await finish(active, watchLaterQueue);
            else await jobPage("cancel", {id: active.id});
          }
          const paused = await jobStatus("paused");
          if (paused && !queue.some(task => task.id === paused.id)) await jobPage("cancel", {id: paused.id});
        }
        const automatic = watchLaterAuto !== false;
        if (automatic) {
          const known = new Map(queue.map(task => [task.url, task]));
          const keys = await savedSubtitleKeys();
          const language = await languageFor();
          for (const entry of items) {
            const previous = entry.urls.map(url => known.get(url)).find(Boolean);
            const source = ["site", "manual", language, ...(language === "auto" ? ["zh"] : [])].find(candidate =>
              entry.urls.some(url => keys.has(`${candidate}:${url}`)));
            if (!previous) {
              const item = queueItem(entry, true);
              if (source) {
                updateTask(item, "ready");
                item.source = source;
              }
              queue.push(item);
            } else {
              previous.urls = entry.urls;
              if (entry.cid) {
                if (!previous.cid && previous.automatic && previous.status === "error"
                    && previous.message?.startsWith("无法取得 B 站视频信息。")) {
                  delete previous.failures;
                  delete previous.retryAt;
                  updateTask(previous, "queued");
                }
                previous.cid = entry.cid;
                previous.author = entry.author;
                previous.description = entry.description;
              } else {
                delete previous.cid;
              }
              if (previous.status === "ready" && !source) updateTask(previous, "queued");
              if (source && ["ready", "canceled", "error", "queued", "model-required"].includes(previous.status)) {
                updateTask(previous, "ready");
                if (source !== previous.source) delete previous.degradedSegments;
                previous.source = source;
              }
              if (previous.status === "error" && !previous.automatic && !previous.collectionTask) {
                previous.automatic = true;
                updateTask(previous, "queued");
              }
            }
          }
        }
        const now = Date.now();
        const order = new Map(items.flatMap((item, index) => item.urls.map(url => [url, index])));
        queue.sort((left, right) => (order.get(left.url) ?? Infinity) - (order.get(right.url) ?? Infinity));
        const stored = {
          watchLaterMemberUrls: [...members], watchLaterSync: {ok: true, at: now},
        };
        if (previousQueue !== JSON.stringify(queue)) stored.watchLaterQueue = queue;
        if (members.size !== watchLaterMemberUrls.length
          || watchLaterMemberUrls.some(url => !members.has(url))
          || now - subtitleCacheCheckedAt >= SUBTITLE_DAY_MS) {
          await manageSubtitleCache(await cacheMembership(members), "expire", {bilibili: new Set(watchLaterMemberUrls)});
          stored.subtitleCacheCheckedAt = now;
          stored.subtitleCacheChangedAt = now;
        }
        await chrome.storage.local.set(stored);
        return {items, queue, automatic, sync: stored.watchLaterSync};
      });
    })().finally(() => { syncOperations = undefined; });
    syncOperations = result;
    void result.then(() => runQueue(), () => runQueue()).catch(() => {});
    return result;
  }

  async function scheduleSync() {
    const {watchLaterAuto} = await chrome.storage.local.get("watchLaterAuto");
    const periodInMinutes = watchLaterAuto === false ? 24 * 60 : 1;
    const alarm = await chrome.alarms.get(syncAlarm);
    if (alarm?.periodInMinutes !== periodInMinutes) {
      await chrome.alarms.create(syncAlarm, {periodInMinutes});
    }
  }

  async function startWatching() {
    await scheduleSync();
    await syncWatchLater();
  }

  function retryFailedTranscriptionsAfterUpdate() {
    return serialQueue(async () => {
      const queue = await readQueue();
      const retry = queue.filter(task => {
        if (vclVideoPage(task.url)?.site === "youtube") {
          if (task.waitingForYouTubeTab) return true;
          if (task.status !== "error") return false;
          if (task.waitingForYouTubeVideo) return true;
          return /^(?:No tab with id:|平台页面没有加载完成|YouTube 播放页(?:尚未就绪|还在加载)|请保留一个已加载的 YouTube 标签页|无法连接音轨下载服务器|(?:YouTube )?音轨下载失败|本机 yt-dlp|暂未取得 YouTube 文字稿|无法直接读取 YouTube 音轨)/i.test(task.message);
        }
        if (!task.automatic || task.status !== "error") return false;
        return task.message === PARTIAL_TRANSCRIPTION_MESSAGE
          || /^无法读取站内字幕。(?:连接失败|请求超时)/.test(task.message)
          || task.message === "无法连接音轨下载服务器，请检查网络后重试。";
      });
      const resumed = wakeModelTasks(queue, updateTask);
      if (!retry.length && !resumed) return;
      for (const task of retry) {
        updateTask(task, "queued");
        delete task.failures;
        delete task.retryAt;
      }
      await saveQueue(queue);
    });
  }

  function syncOnWatchLaterOpen(address) {
    if (!address || !vclWatchLaterPage(new URL(address))) return;
    const now = Date.now();
    if (now - lastWatchLaterOpenSync < WATCH_LATER_OPEN_SYNC_MS) return;
    lastWatchLaterOpenSync = now;
    void startWatching().catch(() => {});
  }

  function resumeYouTubeOnTabOpen(address) {
    if (!address?.startsWith("https://www.youtube.com/")) return;
    const video = vclVideoPage(address);
    void serialQueue(async () => {
      const settings = await chrome.storage.local.get(["watchLaterQueue", ...queueSettings]);
      const queue = settings.watchLaterQueue ?? [];
      const task = queue.find(item => item.url === video?.url
        && item.status === "error" && item.waitingForYouTubeVideo);
      if (task && (!task.automatic || automaticAllowed(task, settings))) {
        updateTask(task, "queued");
        await saveQueue(queue);
        return true;
      }
      return false;
    }).then(retry => { if (retry) void runQueue().catch(() => {}); }).catch(() => {});
  }

  chrome.webRequest.onCompleted.addListener(details => {
    if (details.method !== "POST" || details.statusCode < 200 || details.statusCode >= 300
      || details.initiator !== "https://www.bilibili.com"
      || !/^\/x\/v2\/history\/toview\/(add|del|clear)\/?$/.test(new URL(details.url).pathname)) return;
    const currentSync = syncOperations;
    if (currentSync) void currentSync.then(syncWatchLater, syncWatchLater).catch(() => {});
    else void syncWatchLater().catch(() => {});
  }, {urls: ["https://api.bilibili.com/x/v2/history/toview/*"], types: ["xmlhttprequest"]});

  chrome.alarms.onAlarm.addListener(alarm => {
    if (alarm.name === queueAlarm) void runQueue().catch(() => {});
    if (alarm.name === syncAlarm) void startWatching().catch(() => {});
  });
  chrome.runtime.onStartup.addListener(() => {
    void runQueue().catch(() => {});
    void startWatching().catch(() => {});
  });
  chrome.runtime.onInstalled.addListener(details => {
    const upgraded = details.reason === "update" && details.previousVersion
      && details.previousVersion !== chrome.runtime.getManifest().version;
    const prepare = upgraded ? chrome.storage.local.remove("youtubeNativeReady").then(retryFailedTranscriptionsAfterUpdate)
      : Promise.resolve();
    void prepare.finally(() => {
      void startWatching().catch(() => {});
      if (upgraded) void runQueue().catch(() => {});
    }).catch(() => {});
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.backgroundTranscriptionMode) {
      void serialQueue(async () => {
        if (await hasJobPage()) {
          const {backgroundTranscriptionMode} = await chrome.storage.local.get("backgroundTranscriptionMode");
          await jobPage("set-background-mode", {lowUsage: backgroundTranscriptionMode !== "fast"});
        }
      }).catch(() => {});
    }
    if (area === "local" && (changes.watchLaterAuto || changes.transcriptionLanguage)) {
      void startWatching().catch(() => {});
    }
    if (area === "local" && changes.localModelState?.newValue?.ready) {
      void serialQueue(async () => {
        const queue = await readQueue();
        if (wakeModelTasks(queue, updateTask)) await saveQueue(queue);
      }).then(runQueue).catch(() => {});
    }
  });

  async function cacheSettings(clear) {
    if (clear) {
      await syncWatchLater().catch(() => {});
      return serialQueue(async () => {
        const stats = await manageSubtitleCache(await cacheMembership(), "clear");
        await chrome.storage.local.set({subtitleCacheChangedAt: Date.now()});
        return stats;
      });
    }
    return manageSubtitleCache(await cacheMembership());
  }

  async function cacheMembership(bilibili) {
    const data = await chrome.storage.local.get(["watchLaterMemberUrls", "watchLaterSync", "youtubeWatchLaterMembers", "youtubeWatchLaterSync"]);
    return {
      bilibili: bilibili === undefined ? data.watchLaterSync?.ok ? new Set(data.watchLaterMemberUrls) : null : bilibili,
      youtube: data.youtubeWatchLaterSync?.ok && !data.youtubeWatchLaterSync.more ? new Set(data.youtubeWatchLaterMembers) : null,
    };
  }

  function reconcileYouTube(library, removedUrl) {
    const result = serialQueue(async () => {
      const {youtubeWatchLaterAuto, youtubeWatchLaterMembers = []} = await chrome.storage.local.get([
        "youtubeWatchLaterAuto", "youtubeWatchLaterMembers",
      ]);
      const known = library.items.map(item => item.url);
      const members = new Set(library.more ? [...youtubeWatchLaterMembers, ...known] : known);
      if (removedUrl) members.delete(removedUrl);
      const previousQueue = await readQueue();
      const previousQueueJson = JSON.stringify(previousQueue);
      const queue = previousQueue.filter(task => vclVideoPage(task.url)?.site !== "youtube" || task.collectionTask
        || task.url !== removedUrl && (!task.automatic || members.has(task.url)));
      if (queue.length !== previousQueue.length) {
        for (const command of [undefined, "paused"]) {
          const job = await jobStatus(command);
          if (!job?.queued || queue.some(item => item.id === job.id)) continue;
          if (terminal(job)) await finish(job, previousQueue);
          else await jobPage("cancel", {id: job.id});
        }
      }
      if (youtubeWatchLaterAuto === true) {
        const saved = await savedSubtitleKeys();
        const existing = new Map(queue.map(item => [item.url, item]));
        const language = await languageFor();
        for (const item of library.items) {
          if (item.unavailable) continue;
          const task = existing.get(item.url) ?? queueItem(item, true);
          const source = ["site", "manual", language, ...(language === "auto" ? ["en"] : [])]
            .find(candidate => saved.has(`${candidate}:${item.url}`));
          if (source && task.status !== "running" && (task.status !== "ready" || task.source !== source)) {
            updateTask(task, "ready");
            task.source = source;
          } else if (!source && task.status === "ready") updateTask(task, "queued");
          if (!existing.has(item.url)) queue.push(task);
        }
      }
      const membershipChanged = members.size !== youtubeWatchLaterMembers.length || youtubeWatchLaterMembers.some(url => !members.has(url));
      if (membershipChanged && !library.more) {
        const membership = await cacheMembership();
        await manageSubtitleCache({...membership, youtube: members}, "expire", {youtube: new Set(youtubeWatchLaterMembers)});
      }
      const stored = {youtubeWatchLaterMembers: [...members],
        youtubeWatchLaterSync: {ok: true, at: library.syncedAt, more: library.more}};
      if (JSON.stringify(queue) !== previousQueueJson) stored.watchLaterQueue = queue;
      await chrome.storage.local.set(stored);
      if (queue.some(pending)) await ensureQueueAlarm();
    });
    void result.then(runQueue).catch(() => {});
    return result;
  }

  async function handleVideoMessage(message, tabId) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    const video = vclVideoPage(tab?.url);
    if (message.type === "vcl-video-navigated") {
      await cancel(tabId, video?.url, true);
      return;
    }
    if (!video || message.url !== video.url) {
      return {canceled: true, message: "播放页正在切换，请在当前视频重新点击。"};
    }
    if (message.type === "vcl-subtitle-status") return subtitleStatus(video);
    if (message.type === "vcl-open-workbench" && video.site === "youtube") {
      await chrome.tabs.create({url: workbenchPage});
      return true;
    }
    if (message.type === "vcl-youtube-capture-open") {
      if (video.site !== "youtube" || tab.incognito || !(message.rate > 0 && message.rate <= 16)) {
        throw new Error("请在 YouTube 播放页开始采集。");
      }
      const id = crypto.randomUUID();
      await ensureJobPage();
      const result = await chrome.runtime.sendMessage({target: "vcl-playback-capture", type: "capture-open",
        id, tabId, url: video.url, title: tab.title, rate: message.rate});
      if (result !== true) throw new Error(result?.error || "无法启动音频采集。");
      return {id};
    }
    if (message.type === "vcl-save-youtube") {
      if (video.site !== "youtube" || typeof message.result?.transcript !== "string") return false;
      await saveSubtitle([video.url], "site", message.result);
      return true;
    }
    if (message.type === "vcl-copy-ai-fallback") {
      if (typeof message.text !== "string" || !message.text.trim()) return false;
      clipboardOperations += 1;
      try {
        await ensureJobPage();
        if (vclVideoPage((await chrome.tabs.get(tabId)).url)?.url !== video.url) return false;
        return await jobPage("copy-subtitles", {text: message.text});
      } finally {
        clipboardOperations -= 1;
        void closeIdle();
      }
    }
    if (message.type === "vcl-launch-ai") {
      if (!vclAiPlatforms.has(message.platform) || typeof message.text !== "string" || !message.text.trim()) {
        throw new Error("AI 总结请求无效。");
      }
      const {aiAutoSend} = await chrome.storage.local.get("aiAutoSend").catch(() => ({}));
      return {ai: await vclAiLaunch({
        platform: vclAiPlatform(message.platform), text: message.text, autoSend: aiAutoSend === true,
      })};
    }
    if (message.type === "vcl-transcribe") {
      if (message.language !== undefined && !supportedLanguages.includes(message.language)) {
        return {error: "请选择自动识别、中文、日语或英语。"};
      }
      const modelSource = ["mirror", "huggingface"].includes(message.modelSource) ? message.modelSource : undefined;
      return requestSubtitle(tabId, video, message.language, modelSource);
    }
    return cancel(tabId, video.url);
  }

  async function handleModelEvent({event, id, version, received, total}) {
    if (event === "retry-blocked") {
      const {modelAutoRetry} = await chrome.storage.local.get("modelAutoRetry");
      return modelAutoRetry?.version === version && modelAutoRetry.at > Date.now();
    }
    if (event === "downloading") {
      return chrome.storage.session.set({automaticModelDownload: {id, received, total}});
    }
    if (event === "ready") {
      return chrome.storage.local.set({localModelState: {ready: true, changedAt: Date.now()}, modelAutoRetry: null});
    }
    if (event === "failed") {
      return chrome.storage.local.set({modelAutoRetry: {version, at: Date.now() + 120_000}});
    }
    if (event === "finished") {
      const {automaticModelDownload} = await chrome.storage.session.get("automaticModelDownload");
      if (automaticModelDownload?.id === id) await chrome.storage.session.remove("automaticModelDownload");
    }
  }

  async function changeWorkbench(message) {
    if (!VCL_LOCAL_ID.test(message.id ?? "")) throw new Error("本地任务 ID 无效。");
    const id = message.id;
    if (message.type === "vcl-local-add") {
      if (typeof message.name !== "string" || !VCL_LOCAL_FILE.test(message.name)
        || !VCL_LOCAL_LANGUAGES.includes(message.language)) throw new Error("文件格式或语种无效。");
      const file = await vclLocalMedia(id);
      if (!file.size) throw new Error("文件为空。");
      await addLocalJob({id, title: message.name.slice(-240), language: message.language,
        status: "queued", createdAt: Date.now()});
      await ensureQueueAlarm();
    } else if (message.type === "vcl-local-cancel") {
      await serialQueue(async () => {
        const active = await jobStatus();
        if (active?.id === id && terminal(active)) return finish(active, []);
        if (active?.id === id) await jobPage("cancel", {id});
        if (await changeLocalJob(id, {status: "canceled", progress: undefined, finishedAt: Date.now()})) {
          await vclRemoveLocalMedia(id).catch(() => {});
        }
      });
    } else await removeLocalResult(id);
    void runQueue().catch(() => {});
    await chrome.storage.local.set({localTranscriptionChangedAt: Date.now()}).catch(() => {});
    return true;
  }

  async function openCollection(sender, message) {
    const address = sender.url ?? sender.tab.url;
    if (!vclCollectionPage(address) && vclVideoPage(address)?.site !== "bilibili") return false;
    const id = crypto.randomUUID();
    const visible = vclUniqueEpisodes(Array.isArray(message.visible) ? message.visible.slice(0, 1500) : []);
    await chrome.storage.session.set({[`vcl-collection:${id}`]: {address, visible}});
    await chrome.tabs.create({url: `${collectionPage}#${id}`});
    return true;
  }

  async function handleCollection(message, sender) {
    const id = sender.url.split("#")[1];
    if (!VCL_LOCAL_ID.test(id ?? "")) throw new Error("请从 B 站播放页打开合集面板。");
    const key = `vcl-collection:${id}`;
    const context = (await chrome.storage.session.get(key))[key];
    if (!context) throw new Error("请从 B 站重新打开合集面板。");
    if (message.type === "vcl-collection-open") {
      if (!context.collection) {
        context.collection = await vclGetCollection(context.address, context.visible);
        await chrome.storage.session.set({[key]: context});
      }
      return context.collection;
    }
    const entries = context.collection?.entries ?? [];
    const chosen = new Set(Array.isArray(message.urls) ? message.urls : []);
    if (message.type === "vcl-collection-status") {
      const [keys, snapshot] = await Promise.all([savedSubtitleKeys(), queueSnapshot()]);
      const urls = new Set([...keys].map(item => item.slice(item.indexOf(":") + 1)));
      const tasks = new Map(snapshot.queue.map(task => [task.url, task]));
      return entries.map(({url}) => {
        const task = tasks.get(url);
        return {url, status: urls.has(url) ? "ready" : task?.status === "ready" ? "missing" : task?.status ?? "missing",
          progress: task?.progress, message: task?.message, batchProbe: task?.batchProbe};
      });
    }
    const selected = entries.filter(entry => chosen.has(entry.url));
    if (message.type === "vcl-collection-enqueue") {
      const keys = await savedSubtitleKeys();
      const cached = new Set([...keys].map(item => item.slice(item.indexOf(":") + 1)));
      const missing = selected.filter(entry => !cached.has(entry.url));
      if (missing.length) await changeQueue({type: "vcl-watch-later-enqueue",
        items: missing.map(entry => ({...entry, batchProbe: true}))});
      return {siteOrCached: selected.length - missing.length, queued: missing.length};
    }
    const records = await Promise.all(selected.map(async entry => {
      const saved = await readSavedSubtitle(entry.url, "auto");
      return saved ? {...saved, ...entry} : null;
    }));
    return {record: context.collection.record, parts: records.filter(Boolean)};
  }

  chrome.notifications.onClicked.addListener(notificationId => {
    const id = notificationId.replace(/^vcl-local:/, "");
    if (id !== notificationId && VCL_LOCAL_ID.test(id)) {
      void chrome.tabs.create({url: `${workbenchPage}#${id}`});
    }
  });

  vclStartBatchRecovery(changeQueue);
  vclStartLaterLibrary({syncBilibili: syncWatchLater, reconcileYouTube, queueSnapshot, changeQueue});

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.type === "vcl-offscreen-captured" && sender.url === offscreenPage) {
      serialQueue(async () => {
        const video = vclVideoPage(message.url);
        if (video?.site !== "youtube" || !VCL_LOCAL_ID.test(message.id)) throw new Error("采集音频来源无效。");
        const queue = await readQueue();
        const previous = queue.find(item => item.url === video.url && item.status !== "running");
        if (previous) await releaseCapturedMedia(previous);
        const next = {...queueItem({url: video.url, urls: [video.url], title: message.title}),
          id: message.id, captureRate: message.rate};
        await saveQueue([next, ...queue.filter(item => item !== previous)]);
        await ensureQueueAlarm();
      }).then(async () => {
        await showState(message.tabId, message.url, {phase: "queued"});
        reply(true);
        void runQueue().catch(() => {});
      }, error => reply({error: error.message}));
      return true;
    }
    if (message?.type === "vcl-youtube-playlist-progress") {
      const page = vclVideoPage(sender.url);
      if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || sender.tab?.incognito
        || page?.site !== "youtube" || new URL(sender.url).searchParams.get("list") !== "WL"
        || !Array.isArray(message.urls)) return false;
      const urls = new Set(message.urls.slice(0, 200).filter(url => vclVideoPage(url)?.site === "youtube"));
      (async () => {
        const {queue} = await queueSnapshot({includeForeground: true});
        const jobs = queue.filter(task => urls.has(task.url));
        if (!message.includeCached) return {jobs};
        const [saved, language] = await Promise.all([savedSubtitleKeys(), languageFor()]);
        const sources = ["site", "manual", language, ...(language === "auto" ? ["en"] : [])];
        const cached = [...urls].filter(url => sources.some(source => saved.has(`${source}:${url}`)));
        return {jobs, cached};
      })().then(reply, () => reply(null));
      return true;
    }
    if (message?.type?.startsWith("vcl-batch-")) {
      if (sender.id !== chrome.runtime.id || sender.frameId > 0) return false;
      vclHandleBatch(message, sender, changeQueue).then(reply, error => reply({error: error.message}));
      return true;
    }
    const fromOptions = sender.id === chrome.runtime.id && sender.url?.split("#", 1)[0] === optionsPage;
    if (sender.id === chrome.runtime.id && sender.url === popupPage
      && ["vcl-popup-snapshot", "vcl-popup-transcript"].includes(message?.type)) {
      const result = message.type === "vcl-popup-snapshot" ? popupSnapshot(message) : popupTranscript(message.target);
      result.then(reply, error => reply({error: error.message}));
      return true;
    }
    if (sender.id === chrome.runtime.id && sender.url?.split("#")[0] === collectionPage
      && ["vcl-collection-open", "vcl-collection-status", "vcl-collection-enqueue", "vcl-collection-notes"].includes(message?.type)) {
      handleCollection(message, sender).then(reply, error => reply({error: error.message}));
      return true;
    }
    if (sender.id === chrome.runtime.id && sender.frameId === 0 && sender.tab?.id !== undefined
      && message?.type === "vcl-open-collection") {
      openCollection(sender, message).then(reply, error => reply({error: error.message}));
      return true;
    }
    const fromWorkbench = sender.id === chrome.runtime.id && sender.url?.split("#", 1)[0] === workbenchPage;
    if ((fromWorkbench && message?.type === "vcl-local-add")
      || ((fromWorkbench || fromOptions) && ["vcl-local-cancel", "vcl-local-remove"].includes(message?.type))) {
      changeWorkbench(message).then(reply, error => reply({error: error.message}));
      return true;
    }
    if (message?.type === "vcl-offscreen-model" && sender.url === offscreenPage) {
      const operation = modelOperations.then(() => handleModelEvent(message));
      modelOperations = operation.catch(error => console.warn("VideoCaptioner model status:", error));
      operation.then(reply, () => reply(false));
      return true;
    }
    if (message?.type === "vcl-offscreen-idle" && sender.url === offscreenPage) {
      void closeIdle();
      return false;
    }
    if (message?.type === "vcl-offscreen-paused" && sender.url === offscreenPage) {
      runQueue().then(() => reply(true), () => reply(false));
      return true;
    }
    if (message?.type === "vcl-offscreen-state" && sender.url === offscreenPage) {
      const {tabId, url, state} = message;
      const result = terminal(message) ? runQueue() : showState(tabId, url, state);
      result.then(() => reply(true), () => reply(false));
      return true;
    }
    if (message?.type === "vcl-offscreen-refresh-youtube" && sender.url === offscreenPage) {
      const video = vclVideoPage(message.url);
      if (video?.site !== "youtube") return false;
      findYouTubePlaybackTab(video).then(async playing => {
        const checkedTabId = playing?.id;
        const media = await prepareYouTubeMedia(video, message.language, {
          tabId: checkedTabId,
          audioOnly: message.audioOnly === true,
          previousClient: message.clientId,
          triedUrls: message.triedUrls,
          triedSources: message.triedSources,
        }).catch(() => null);
        return {media, checkedTabId};
      }).then(reply, () => reply(null));
      return true;
    }
    if (fromOptions && ["vcl-cache-stats", "vcl-cache-clear"].includes(message?.type)) {
      cacheSettings(message.type === "vcl-cache-clear").then(reply, error => reply({error: error.message}));
      return true;
    }
    if (fromOptions && message?.type?.startsWith("vcl-watch-later-")) {
      const task = {
        "vcl-watch-later-list": syncWatchLater,
        "vcl-watch-later-state": () => queueSnapshot({unified: true}),
        "vcl-watch-later-enqueue": () => changeQueue(message),
        "vcl-watch-later-retry": () => changeQueue(message),
        "vcl-watch-later-cancel": () => changeQueue(message),
      }[message.type];
      if (!task) return false;
      task().then(reply, error => reply({error: error.name === "Error" ? error.message : "操作超时，请重试。"}));
      return true;
    }
    if (sender.frameId !== 0 || sender.id !== chrome.runtime.id || sender.tab?.id === undefined) return false;
    if (message?.type === "vcl-ai-permission") {
      const video = vclVideoPage(sender.tab.url);
      if (!video || video.url !== message.url || !vclAiPlatforms.has(message.platform)) return false;
      chrome.permissions.request(vclAiPermissions(vclAiPlatform(message.platform)))
        .then(reply, () => reply(false));
      return true;
    }
    if (!["vcl-transcribe", "vcl-cancel-transcription", "vcl-video-navigated", "vcl-subtitle-status", "vcl-save-youtube", "vcl-open-workbench", "vcl-youtube-capture-open",
      "vcl-launch-ai", "vcl-copy-ai-fallback"].includes(message?.type)) {
      return false;
    }
    handleVideoMessage(message, sender.tab.id).then(reply, error => reply({
      error: error.name === "Error" ? error.message : "读取站内字幕超时或失败，请重试。",
    }));
    return true;
  });

  chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
    if (change.status === "loading") void cancel(tabId, null, true).catch(() => {});
    else if (change.url) void cancel(tabId, videoUrl(change.url), true).catch(() => {});
    syncOnWatchLaterOpen(change.url ?? (change.status === "complete" ? tab.url : undefined));
    if (!tab.incognito && tab.status === "complete" && (change.url || change.status === "complete")) {
      resumeYouTubeOnTabOpen(tab.url);
    }
  });
  chrome.tabs.onActivated.addListener(({tabId}) => {
    void chrome.tabs.get(tabId).then(tab => {
      syncOnWatchLaterOpen(tab.url);
      if (!tab.incognito && tab.status === "complete") resumeYouTubeOnTabOpen(tab.url);
    }).catch(() => {});
  });
  chrome.tabs.onRemoved.addListener(tabId => { void cancel(tabId, null, true).catch(() => {}); });
})();
