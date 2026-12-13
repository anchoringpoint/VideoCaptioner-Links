const language = document.getElementById("language");
const aiAnswerLanguage = document.getElementById("ai-answer-language");
const aiPlatform = document.getElementById("ai-platform");
const aiAutoSend = document.getElementById("ai-auto-send");
const aiSummaryPrompt = document.getElementById("ai-summary-prompt");
const automatic = document.getElementById("automatic");
const automaticStatus = document.getElementById("automatic-status");
const backgroundMode = document.getElementById("background-mode");
const modeStatus = document.getElementById("mode-status");
const cacheSummary = document.getElementById("cache-summary");
const cacheStatus = document.getElementById("cache-status");
const clearCache = document.getElementById("clear-cache");
const reloadExtension = document.getElementById("reload-extension");
const status = document.getElementById("status");

let savedAutomatic;
let savingAutomatic = false;
let automaticRevision = 0;
let savedAiAnswerLanguage = vclDefaultAiAnswerLanguage;
let answerLanguageRevision = 0;
let modeRevision = 0;
let savedMode = "quiet";

function feedback(element, message, state = "success") {
  element.dataset.state = state;
  element.textContent = message;
}

function showMetadata() {
  const {name, version, icons} = chrome.runtime.getManifest();
  document.getElementById("extension-name").textContent = name;
  const versionBadge = document.getElementById("extension-version");
  versionBadge.textContent = `v${version}`;
  versionBadge.hidden = false;
  const iconSize = Math.max(...Object.keys(icons ?? {}).map(Number));
  if (icons?.[iconSize]) document.getElementById("extension-icon").src = chrome.runtime.getURL(icons[iconSize]);

  const id = chrome.runtime.id;
  const button = document.getElementById("copy-extension-id");
  const announcement = document.getElementById("copy-id-status");
  document.getElementById("extension-id").textContent = id;
  button.disabled = false;
  let resetCopyLabel;
  button.addEventListener("click", async () => {
    clearTimeout(resetCopyLabel);
    try {
      await navigator.clipboard.writeText(id);
      button.textContent = "已复制";
      button.dataset.state = "copied";
      announcement.textContent = "扩展 ID 已复制。";
    } catch {
      button.textContent = "复制失败";
      delete button.dataset.state;
      announcement.textContent = "复制失败，可选中扩展 ID 手动复制。";
    }
    resetCopyLabel = setTimeout(() => {
      button.textContent = "复制 ID";
      delete button.dataset.state;
      announcement.textContent = "";
    }, 1800);
  });
}

async function showInstallSource() {
  const update = document.getElementById("windows-update");
  let touched = false;
  update.querySelector("summary").addEventListener("click", () => { touched = true; }, {once: true});
  try {
    const info = await chrome.management?.getSelf?.();
    if (!info) return;
    const {installType} = info;
    const badge = document.getElementById("install-source");
    badge.textContent = {
      normal: "商店安装", development: "本地开发者模式", sideload: "侧载安装", admin: "组织管理",
    }[installType] ?? "其他安装方式";
    badge.hidden = false;
    if (installType === "normal") document.getElementById("store-update-hint").hidden = false;
    if (!touched && (installType === "development" || installType === "sideload")) update.open = true;
  } catch {
    // Manifest metadata remains available if this browser cannot report the install type.
  }
}

showMetadata();
void showInstallSource();

for (const [id, platform] of vclAiPlatforms) aiPlatform.add(new Option(platform.label, id));
const aiSettings = await chrome.storage.local.get(["aiSummaryPlatform", "aiAutoSend", "aiSummaryPrompt"]).catch(() => ({}));
aiPlatform.value = vclAiPlatforms.has(aiSettings.aiSummaryPlatform) ? aiSettings.aiSummaryPlatform : "deepseek";
aiAutoSend.checked = aiSettings.aiAutoSend === true;
aiSummaryPrompt.value = typeof aiSettings.aiSummaryPrompt === "string" ? aiSettings.aiSummaryPrompt : "";
for (const [control, key, property] of [
  [aiPlatform, "aiSummaryPlatform", "value"], [aiAutoSend, "aiAutoSend", "checked"],
  [aiSummaryPrompt, "aiSummaryPrompt", "value"],
]) {
  control.disabled = false;
  let saved = control[property];
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes[key]) return;
    const value = changes[key].newValue;
    saved = key === "aiSummaryPlatform" ? (vclAiPlatforms.has(value) ? value : "deepseek")
      : key === "aiAutoSend" ? value === true : (typeof value === "string" ? value : "");
    control[property] = saved;
  });
  control.addEventListener("change", async () => {
    const value = control[property];
    control.disabled = true;
    try {
      await chrome.storage.local.set({[key]: value});
      feedback(status, "AI 总结设置已保存。");
    } catch {
      control[property] = saved;
      feedback(status, "设置保存失败，请重试。", "error");
    } finally {
      control.disabled = false;
    }
  });
}

for (const [code, {label}] of vclAiAnswerLanguages) {
  const option = new Option(code === vclDefaultAiAnswerLanguage ? `${label}（默认）` : label, code);
  option.lang = code;
  option.dir = "auto";
  aiAnswerLanguage.add(option);
}

function showAiAnswerLanguage(value) {
  savedAiAnswerLanguage = vclAiAnswerLanguage(value);
  aiAnswerLanguage.value = savedAiAnswerLanguage;
}

function showSavedAutomatic(value) {
  savedAutomatic = value !== false;
  automatic.checked = savedAutomatic;
  automatic.indeterminate = false;
  automatic.disabled = savingAutomatic;
}

function showBackgroundMode(value) {
  savedMode = value === "fast" ? "fast" : "quiet";
  backgroundMode.value = savedMode;
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.watchLaterAuto) {
    automaticRevision++;
    automaticStatus.textContent = "";
    showSavedAutomatic(changes.watchLaterAuto.newValue);
  }
  if (changes.aiAnswerLanguage) {
    answerLanguageRevision++;
    showAiAnswerLanguage(changes.aiAnswerLanguage.newValue);
  }
  if (changes.backgroundTranscriptionMode) {
    modeRevision++;
    showBackgroundMode(changes.backgroundTranscriptionMode.newValue);
  }
});

const initialAutomaticRevision = automaticRevision;
const initialAnswerLanguageRevision = answerLanguageRevision;
const initialModeRevision = modeRevision;
const youtubeAutomatic = document.getElementById("youtube-automatic");
try {
  const settings = await chrome.storage.local.get([
    "transcriptionLanguage", "watchLaterAuto", "youtubeWatchLaterAuto", "backgroundTranscriptionMode", "aiAnswerLanguage",
  ]);
  const {transcriptionLanguage, watchLaterAuto, backgroundTranscriptionMode} = settings;
  if (["zh", "en", "ja"].includes(transcriptionLanguage)) language.value = transcriptionLanguage;
  if (initialAutomaticRevision === automaticRevision) showSavedAutomatic(watchLaterAuto);
  if (initialAnswerLanguageRevision === answerLanguageRevision) showAiAnswerLanguage(settings.aiAnswerLanguage);
  if (initialModeRevision === modeRevision) showBackgroundMode(backgroundTranscriptionMode);
  youtubeAutomatic.checked = settings.youtubeWatchLaterAuto === true;
  youtubeAutomatic.disabled = false;
} catch {
  feedback(status, "无法读取设置。", "error");
  if (savedAutomatic === undefined) {
    automatic.indeterminate = true;
    feedback(automaticStatus, "无法确认自动转录设置，请刷新选项页。", "error");
  }
}
language.disabled = false;
aiAnswerLanguage.disabled = false;
backgroundMode.disabled = false;

youtubeAutomatic.addEventListener("change", async () => {
  try {
    await chrome.storage.local.set({youtubeWatchLaterAuto: youtubeAutomatic.checked});
  } catch {
    youtubeAutomatic.checked = !youtubeAutomatic.checked;
    feedback(automaticStatus, "YouTube 设置保存失败，请重试。", "error");
  }
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.youtubeWatchLaterAuto) youtubeAutomatic.checked = changes.youtubeWatchLaterAuto.newValue === true;
});

aiAnswerLanguage.addEventListener("change", async () => {
  const value = aiAnswerLanguage.value;
  const revision = answerLanguageRevision;
  aiAnswerLanguage.disabled = true;
  try {
    await chrome.storage.local.set({aiAnswerLanguage: value});
    if (revision === answerLanguageRevision) showAiAnswerLanguage(value);
    feedback(status, "AI 回答语言已保存。");
  } catch {
    aiAnswerLanguage.value = savedAiAnswerLanguage;
    feedback(status, "设置保存失败，请重试。", "error");
  } finally {
    aiAnswerLanguage.disabled = false;
  }
});

language.addEventListener("change", async () => {
  try {
    await chrome.storage.local.set({transcriptionLanguage: language.value});
    feedback(status, "设置已保存。");
  } catch {
    feedback(status, "设置保存失败，请重试。", "error");
  }
});

automatic.addEventListener("change", async () => {
  if (savingAutomatic || savedAutomatic === undefined) return;
  const checked = automatic.checked;
  const revision = automaticRevision;
  savingAutomatic = true;
  automatic.disabled = true;
  automaticStatus.textContent = "";
  try {
    await chrome.storage.local.set({watchLaterAuto: checked});
    if (revision === automaticRevision) showSavedAutomatic(checked);
    feedback(automaticStatus, savedAutomatic ? "自动转录已开启。" : "自动转录已关闭。");
  } catch {
    automatic.checked = savedAutomatic;
    feedback(automaticStatus, "设置保存失败，请重试。", "error");
  } finally {
    savingAutomatic = false;
    automatic.disabled = false;
  }
});

backgroundMode.addEventListener("change", async () => {
  try {
    await chrome.storage.local.set({backgroundTranscriptionMode: backgroundMode.value});
    feedback(modeStatus, "已保存，当前后台任务会采用所选模式。");
  } catch {
    backgroundMode.value = savedMode;
    feedback(modeStatus, "设置保存失败，请重试。", "error");
  }
});

function size(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

async function updateCache(clear = false) {
  clearCache.disabled = true;
  cacheSummary.setAttribute("aria-busy", "true");
  if (clear) feedback(cacheStatus, "正在清理列表外的字幕…");
  try {
    const result = await chrome.runtime.sendMessage({type: clear ? "vcl-cache-clear" : "vcl-cache-stats"});
    if (!result || result.error) throw new Error(result?.error || "无法读取字幕缓存。");
    document.getElementById("cache-total").textContent = size(result.totalBytes);
    document.getElementById("cache-outside").textContent = size(result.outsideBytes);
    if (clear) feedback(cacheStatus, "已清除列表外的字幕。");
  } catch (error) {
    feedback(cacheStatus, error.message, "error");
  } finally {
    clearCache.disabled = false;
    cacheSummary.setAttribute("aria-busy", "false");
  }
}

clearCache.addEventListener("click", () => {
  if (confirm("删除所有「稍后再看」列表外的缓存字幕（含 YouTube）？")) void updateCache(true);
});
reloadExtension.addEventListener("click", () => chrome.runtime.reload());
void vclCheckInstalledUpdate();
setInterval(() => {
  if (document.visibilityState === "visible") void vclCheckInstalledUpdate();
}, 2000);
void updateCache();
document.querySelector("#youtube-native-enable").addEventListener("click", async event => {
  const button = event.currentTarget;
  const status = document.querySelector("#youtube-native-status");
  button.disabled = true;
  try {
    const granted = await chrome.permissions.request({permissions: ["nativeMessaging"]});
    if (!granted) {
      status.textContent = "尚未允许连接本机工具。";
      return;
    }
    const response = await chrome.runtime.sendNativeMessage("com.anchoringpoint.videocaptioner.youtube", {type: "ping"});
    status.textContent = response.ok ? `已连接 yt-dlp ${response.version}` : response.error;
    if (response.ok) await chrome.runtime.sendMessage({type: "vcl-youtube-native-ready"});
  } catch {
    status.textContent = "无法连接。请安装 Windows 连接工具，并核对浏览器和扩展 ID。";
  } finally {
    button.disabled = false;
  }
});
