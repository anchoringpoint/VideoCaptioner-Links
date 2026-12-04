const language = document.getElementById("language");
const automatic = document.getElementById("automatic");
const backgroundMode = document.getElementById("background-mode");
const cacheSummary = document.getElementById("cache-summary");
const clearCache = document.getElementById("clear-cache");
const reloadExtension = document.getElementById("reload-extension");
const status = document.getElementById("status");

try {
  const {transcriptionLanguage, watchLaterAuto, backgroundTranscriptionMode} =
    await chrome.storage.local.get(["transcriptionLanguage", "watchLaterAuto", "backgroundTranscriptionMode"]);
  if (["zh", "en"].includes(transcriptionLanguage)) language.value = transcriptionLanguage;
  automatic.checked = watchLaterAuto !== false;
  backgroundMode.value = backgroundTranscriptionMode === "fast" ? "fast" : "quiet";
} catch {
  status.textContent = "无法读取设置。";
}
language.disabled = false;
automatic.disabled = false;
backgroundMode.disabled = false;

language.addEventListener("change", async () => {
  try {
    await chrome.storage.local.set({transcriptionLanguage: language.value});
    status.textContent = "设置已保存。";
  } catch {
    status.textContent = "设置保存失败，请重试。";
  }
});

automatic.addEventListener("change", async () => {
  try {
    await chrome.storage.local.set({watchLaterAuto: automatic.checked});
    status.textContent = "设置已保存。";
  } catch {
    automatic.checked = !automatic.checked;
    status.textContent = "设置保存失败，请重试。";
  }
});

backgroundMode.addEventListener("change", async () => {
  try {
    await chrome.storage.local.set({backgroundTranscriptionMode: backgroundMode.value});
    status.textContent = "后台转录模式已保存，下一个任务生效。";
  } catch {
    status.textContent = "设置保存失败，请重试。";
  }
});

function size(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

async function updateCache(clear = false) {
  clearCache.disabled = true;
  try {
    const result = await chrome.runtime.sendMessage({type: clear ? "vcl-cache-clear" : "vcl-cache-stats"});
    if (!result || result.error) throw new Error(result?.error || "无法读取字幕缓存。");
    cacheSummary.textContent = `约占用 ${size(result.totalBytes)}，列表外约 ${size(result.outsideBytes)}`;
    if (clear) status.textContent = "已清除列表外的字幕。";
  } catch (error) {
    status.textContent = error.message;
  } finally {
    clearCache.disabled = false;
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
