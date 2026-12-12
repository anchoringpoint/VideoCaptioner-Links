import {modelStatus} from "./model-manager.js";

const el = id => document.getElementById(id);
const platform = el("ai-platform");
const automatic = el("automatic");
const modes = [...document.querySelectorAll('input[name="mode"]')];
const actionButtons = [...document.querySelectorAll("[data-action]")];
const settingsKeys = ["aiSummaryPlatform", "backgroundTranscriptionMode", "watchLaterAuto", "youtubeWatchLaterAuto"];
let toolbarRestoreKey;
let activeLaterSite = "bilibili";
const settings = {};
let context;
let refreshing = false;
let modelReading = false;
let opening = false;
let captionCache;
let recentSignature = "";

el("version").textContent = `v${chrome.runtime.getManifest().version}`;
for (const [id, item] of vclAiPlatforms) platform.add(new Option(item.label, id));

function showSettings() {
  platform.value = vclAiPlatforms.has(settings.aiSummaryPlatform) ? settings.aiSummaryPlatform : "deepseek";
  el("summarize").textContent = `用 ${vclAiPlatform(platform.value).label} 总结`;
  automatic.checked = activeLaterSite === "youtube" ? settings.youtubeWatchLaterAuto === true : settings.watchLaterAuto !== false;
  document.querySelector('label[for="automatic"]').textContent = activeLaterSite === "youtube" ? "YouTube 自动备字幕" : "B 站自动备字幕";
  for (const radio of modes) radio.checked = radio.value === (settings.backgroundTranscriptionMode === "fast" ? "fast" : "quiet");
}

async function saveSetting(key, value) {
  const previous = settings[key];
  settings[key] = value;
  showSettings();
  try {
    await chrome.storage.local.set({[key]: value});
    el("notice").textContent = "";
  } catch {
    if (settings[key] === value) settings[key] = previous;
    el("notice").textContent = "设置保存失败";
  }
  showSettings();
}

platform.addEventListener("change", () => void saveSetting("aiSummaryPlatform", platform.value));
automatic.addEventListener("change", () => void saveSetting(activeLaterSite === "youtube" ? "youtubeWatchLaterAuto" : "watchLaterAuto", automatic.checked));
for (const radio of modes) {
  radio.addEventListener("change", () => {
    if (radio.checked) void saveSetting("backgroundTranscriptionMode", radio.value);
  });
}

async function refreshModel() {
  if (modelReading) return;
  modelReading = true;
  try {
    const {state} = await modelStatus();
    const engine = el("engine");
    engine.dataset.state = state;
    engine.textContent = {
      ready: "引擎就绪", missing: "未装模型", busy: "模型处理中", damaged: "模型需修复",
    }[state] ?? "模型状态未知";
  } finally {
    modelReading = false;
  }
}

function showRecent(items = []) {
  const signature = JSON.stringify(items);
  if (signature === recentSignature) return;
  recentSignature = signature;
  el("recent").hidden = !items.length;
  el("recent-tasks").replaceChildren(...items.map(item => {
    const row = document.createElement("li");
    const link = document.createElement("a");
    link.className = "task-link ellipsis";
    link.textContent = item.title;
    link.href = item.url;
    link.target = "_blank";
    link.rel = "noopener";
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "复制字幕";
    button.setAttribute("aria-label", `复制字幕 ${item.title}`);
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        const result = await chrome.runtime.sendMessage({type: "vcl-popup-transcript", target: item.target});
        if (!result?.transcript) throw new Error(result?.error || "无法读取字幕");
        const {aiAnswerLanguage} = await chrome.storage.local.get("aiAnswerLanguage").catch(() => ({}));
        const language = vclAiAnswerLanguages.get(vclAiAnswerLanguage(aiAnswerLanguage)).promptName;
        const description = result.description?.trim();
        const text = [result.title?.trim() || item.title, description && description !== "-" ? `简介\n${description}` : "",
          `字幕\n${result.transcript}`, `用${language}回答。`].filter(Boolean).join("\n\n");
        await navigator.clipboard.writeText(text);
        button.textContent = "已复制";
        el("notice").textContent = "";
      } catch (error) {
        el("notice").textContent = error.message || "无法复制字幕";
      } finally {
        button.disabled = false;
      }
    });
    row.append(link, button);
    return row;
  }));
}

function showQueue(snapshot) {
  const message = el("queue-status");
  const progress = el("queue-progress");
  const runningTitle = el("running-title");
  progress.hidden = true;
  runningTitle.hidden = true;
  showRecent(snapshot?.recent);
  if (!snapshot || snapshot.error) {
    message.textContent = "暂时无法读取后台队列";
    return;
  }
  const {ready, waiting, running, syncFailed} = snapshot;
  if (running) {
    const state = running.progress;
    const step = {
      loading: "加载模型", decoding: "解码音轨", cooling: "低占用等待", model: "下载模型",
    }[state?.step] ?? (state?.phase === "downloading" ? "下载音轨" : state?.completed != null ? "正在转录" : "正在处理");
    const complete = state?.completed ?? state?.received;
    progress.hidden = false;
    let detail = "";
    if (state?.total > 0 && Number.isFinite(complete)) {
      progress.max = state.total;
      progress.value = complete;
      detail = ` ${Math.min(100, Math.floor(complete * 100 / state.total))}%`;
    } else {
      progress.removeAttribute("value");
    }
    const eta = state?.remainingSeconds > 0
      ? (state.remainingSeconds >= 60 ? ` · 约剩 ${Math.ceil(state.remainingSeconds / 60)} 分钟` : ` · 约剩 ${state.remainingSeconds} 秒`)
      : "";
    message.textContent = `${step}${detail}${eta}`;
    if (running.url) {
      runningTitle.textContent = running.title || running.url;
      runningTitle.href = running.url;
      runningTitle.hidden = false;
    }
  } else if (snapshot.automatic === false) {
    message.textContent = `自动备字幕已暂停 · 已完成 ${ready}`;
  } else if (syncFailed) {
    message.textContent = `稍后再看同步失败 · 已完成 ${ready}`;
  } else {
    message.textContent = `${waiting ? `待处理 ${waiting}` : "后台空闲"} · 已完成 ${ready}`;
  }
}

function showVideo(tab, video, details, cached) {
  context = video ? {tabId: tab.id, url: video.url, available: Boolean(details), busy: Boolean(details?.busy)} : undefined;
  el("file-card").hidden = Boolean(video);
  el("video-card").hidden = !video;
  el("local-link").hidden = !video;
  if (!video) return;
  const title = details?.title || tab.title || "当前视频";
  el("video-title").textContent = title;
  el("video-title").title = title;
  el("video-site").textContent = video.site === "youtube" ? "YouTube" : "B 站";
  const chip = el("cache-status");
  const state = (details?.cached || cached?.cached) ? "ready" : details?.phase === "model-needed" ? "model"
    : (details?.busy || cached?.queued) ? "running" : "missing";
  chip.dataset.state = state;
  chip.textContent = {ready: "字幕已缓存", running: "字幕准备中", model: "等待下载模型", missing: "未缓存字幕"}[state];
  const transcribe = el("video-card").querySelector('[data-action="transcribe"]');
  transcribe.hidden = video.site !== "youtube" || state === "ready";
  transcribe.textContent = details?.youtubeAudioUnavailable ? "导入文件转录" : "本地转录";
  for (const button of actionButtons) button.disabled = opening || context.busy || !context.available;
  if (!opening) {
    const notice = el("notice");
    if (!context.available) notice.textContent = "刷新视频页后可操作";
    else if (notice.textContent === "刷新视频页后可操作") notice.textContent = "";
  }
}

async function refresh() {
  if (refreshing) return;
  refreshing = true;
  try {
    const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
    const nextLaterSite = tab?.url?.startsWith("https://www.youtube.com/") ? "youtube" : "bilibili";
    if (nextLaterSite !== activeLaterSite) {
      activeLaterSite = nextLaterSite;
      showSettings();
    }
    const video = vclVideoPage(tab?.url);
    const cacheKey = video ? `${tab.id}:${video.key}` : "";
    const needsCache = cacheKey && captionCache?.key !== cacheKey;
    const [snapshot, initialDetails] = await Promise.all([
      chrome.runtime.sendMessage({type: "vcl-popup-snapshot", tabId: needsCache ? tab.id : undefined,
        url: needsCache ? video.url : undefined}).catch(() => null),
      video ? chrome.tabs.sendMessage(tab.id, {type: "vcl-popup-context", url: video.url}, {frameId: 0}).catch(() => null) : null,
    ]);
    let details = initialDetails;
    if (video?.site === "youtube" && !details && tab.status === "complete" && toolbarRestoreKey !== cacheKey) {
      toolbarRestoreKey = cacheKey;
      if (await chrome.runtime.sendMessage({type: "vcl-youtube-restore-toolbar", tabId: tab.id}).catch(() => false)) {
        details = await chrome.tabs.sendMessage(tab.id, {type: "vcl-popup-context", url: video.url}, {frameId: 0}).catch(() => null);
      }
    }
    if (needsCache && snapshot && !snapshot.error) captionCache = {key: cacheKey, ...snapshot.caption};
    showQueue(snapshot);
    showVideo(tab, video, details, captionCache?.key === cacheKey ? captionCache : null);
  } catch {
    showQueue(null);
  } finally {
    refreshing = false;
  }
}

async function openPage(page, anchor = "") {
  try {
    await chrome.tabs.create({url: chrome.runtime.getURL(page) + anchor});
    window.close();
  } catch {
    el("notice").textContent = "无法打开扩展页面";
  }
}

el("settings").addEventListener("click", () => void openPage("options.html"));
el("all-settings").addEventListener("click", () => void openPage("options.html"));
el("engine").addEventListener("click", () => void openPage("options.html", "#local-model"));
el("queue-details").addEventListener("click", () => void openPage("options.html", "#vcl-watch-details"));
for (const id of ["workbench", "local-link"]) el(id).addEventListener("click", () => void openPage("workbench.html"));
el("watch-later").addEventListener("click", () => void openPage("watch-later.html", `?site=${activeLaterSite}`));

for (const button of actionButtons) {
  button.addEventListener("click", async event => {
    if (!event.isTrusted || !context?.available || context.busy || opening) return;
    const target = context;
    const action = button.dataset.action;
    const choice = platform.value;
    opening = true;
    for (const item of actionButtons) item.disabled = true;
    try {
      if (action === "summarize") {
        // Invoke request from the original user click before any other await.
        await chrome.permissions.request(vclAiPermissions(vclAiPlatform(choice))).catch(() => false);
      }
      const result = await chrome.tabs.sendMessage(target.tabId,
        {type: "vcl-popup-action", url: target.url, action, platform: choice}, {frameId: 0});
      if (!result?.accepted) throw new Error("视频已切换，或字幕正在准备");
      window.close();
    } catch (error) {
      el("notice").textContent = error.message;
      opening = false;
      void refresh();
    }
  });
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local") {
    for (const key of settingsKeys) if (changes[key]) settings[key] = changes[key].newValue;
    showSettings();
    if (changes.localModelState) void refreshModel();
    if (changes.subtitleCacheChangedAt || changes.transcriptionLanguage || changes.watchLaterQueue) {
      captionCache = undefined;
      void refresh();
    } else if (changes.watchLaterSync || changes.watchLaterAuto || changes.localTranscriptionChangedAt
      || changes.backgroundTranscriptionMode) void refresh();
  } else if (area === "session" && changes.automaticModelDownload) void refreshModel();
});

Object.assign(settings, await chrome.storage.local.get(settingsKeys).catch(() => ({})));
showSettings();
for (const control of [platform, automatic, ...modes]) control.disabled = false;
void refreshModel();
void refresh();
vclMountBatchCard(el("batch-card"));
setInterval(() => {
  void refresh();
  void refreshModel();
}, 1500);
