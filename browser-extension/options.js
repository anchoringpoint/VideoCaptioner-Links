const language = document.getElementById("language");
const aiAnswerLanguage = document.getElementById("ai-answer-language");
const automatic = document.getElementById("automatic");
const automaticStatus = document.getElementById("automatic-status");
const backgroundMode = document.getElementById("background-mode");
const cacheSummary = document.getElementById("cache-summary");
const clearCache = document.getElementById("clear-cache");
const reloadExtension = document.getElementById("reload-extension");
const status = document.getElementById("status");

let savedAutomatic;
let savingAutomatic = false;
let automaticRevision = 0;
let savedAiAnswerLanguage = vclDefaultAiAnswerLanguage;
let answerLanguageRevision = 0;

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
});

const initialAutomaticRevision = automaticRevision;
const initialAnswerLanguageRevision = answerLanguageRevision;
try {
  const settings = await chrome.storage.local.get([
    "transcriptionLanguage", "watchLaterAuto", "backgroundTranscriptionMode", "aiAnswerLanguage",
  ]);
  const {transcriptionLanguage, watchLaterAuto, backgroundTranscriptionMode} = settings;
  if (["zh", "en"].includes(transcriptionLanguage)) language.value = transcriptionLanguage;
  if (initialAutomaticRevision === automaticRevision) showSavedAutomatic(watchLaterAuto);
  if (initialAnswerLanguageRevision === answerLanguageRevision) showAiAnswerLanguage(settings.aiAnswerLanguage);
  backgroundMode.value = backgroundTranscriptionMode === "fast" ? "fast" : "quiet";
} catch {
  status.textContent = "无法读取设置。";
  if (savedAutomatic === undefined) {
    automatic.indeterminate = true;
    automaticStatus.textContent = "无法确认自动转录设置，请刷新选项页。";
  }
}
language.disabled = false;
aiAnswerLanguage.disabled = false;
backgroundMode.disabled = false;

aiAnswerLanguage.addEventListener("change", async () => {
  const value = aiAnswerLanguage.value;
  const revision = answerLanguageRevision;
  aiAnswerLanguage.disabled = true;
  try {
    await chrome.storage.local.set({aiAnswerLanguage: value});
    if (revision === answerLanguageRevision) showAiAnswerLanguage(value);
    status.textContent = "AI 回答语言已保存。";
  } catch {
    aiAnswerLanguage.value = savedAiAnswerLanguage;
    status.textContent = "设置保存失败，请重试。";
  } finally {
    aiAnswerLanguage.disabled = false;
  }
});

language.addEventListener("change", async () => {
  try {
    await chrome.storage.local.set({transcriptionLanguage: language.value});
    status.textContent = "设置已保存。";
  } catch {
    status.textContent = "设置保存失败，请重试。";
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
    automaticStatus.textContent = savedAutomatic ? "自动转录已开启。" : "自动转录已关闭。";
  } catch {
    automatic.checked = savedAutomatic;
    automaticStatus.textContent = "设置保存失败，请重试。";
  } finally {
    savingAutomatic = false;
    automatic.disabled = false;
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
