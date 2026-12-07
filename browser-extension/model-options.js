import {deleteModel, downloadModel, importModel, modelStatus} from "./model-manager.js";

const summary = document.getElementById("model-summary");
const source = document.getElementById("model-source");
const download = document.getElementById("model-download");
const importButton = document.getElementById("model-import");
const picker = document.getElementById("model-files");
const cancel = document.getElementById("model-cancel");
const remove = document.getElementById("model-delete");
const progress = document.getElementById("model-progress");
const feedback = document.getElementById("model-feedback");
let operation;
let statusRequest = 0;

const megabytes = bytes => `${(bytes / 1e6).toFixed(1)} MB`;

function setFeedback(message, error = false) {
  feedback.dataset.state = error ? "error" : "";
  feedback.textContent = message;
}

async function refresh() {
  const request = ++statusRequest;
  const [model, {automaticModelDownload: automatic}] = await Promise.all([
    modelStatus(), chrome.storage.session.get("automaticModelDownload").catch(() => ({})),
  ]);
  if (operation || request !== statusRequest) return;
  const background = model.state === "busy" && automatic;
  progress.hidden = !background;
  if (background) {
    progress.max = automatic.total;
    progress.value = automatic.received;
  }
  summary.dataset.state = model.state;
  summary.textContent = {
    ready: `已就绪 · ${megabytes(model.bytes)}`,
    missing: "未安装",
    damaged: "文件损坏或无法读取",
    busy: background
      ? `正在自动下载 · ${megabytes(automatic.received)} / ${megabytes(automatic.total)}`
      : "模型正在安装",
  }[model.state];
  download.disabled = importButton.disabled = model.state === "busy";
  remove.hidden = !["ready", "damaged"].includes(model.state);
}

async function install(action, text) {
  if (operation) return;
  operation = new AbortController();
  download.disabled = importButton.disabled = source.disabled = true;
  cancel.hidden = progress.hidden = false;
  remove.hidden = true;
  progress.max = 1;
  progress.value = 0;
  summary.textContent = text;
  setFeedback(text);
  try {
    await action(operation.signal, (received, total) => {
      progress.max = total;
      progress.value = received;
      setFeedback(`${megabytes(received)} / ${megabytes(total)} · ${Math.floor(received * 100 / total)}%`);
    });
    await chrome.storage.local.set({localModelState: {ready: true, changedAt: Date.now()}});
    setFeedback("模型已就绪，等待的后台任务会自动继续。");
  } catch (error) {
    setFeedback(operation.signal.aborted ? "已取消安装。" : error.message, !operation.signal.aborted);
  } finally {
    operation = undefined;
    source.disabled = false;
    cancel.hidden = progress.hidden = true;
    void refresh();
  }
}

download.addEventListener("click", () => void install(
  (signal, report) => downloadModel(source.value, signal, report), "正在下载模型…",
));
importButton.addEventListener("click", () => picker.click());
picker.addEventListener("change", () => {
  const files = Array.from(picker.files);
  picker.value = "";
  if (files.length) void install((signal, report) => importModel(files, signal, report), "正在校验并导入模型…");
});
cancel.addEventListener("click", () => operation?.abort());
remove.addEventListener("click", async () => {
  if (!confirm("删除本地语音模型？已保存的字幕会保留。")) return;
  remove.disabled = true;
  try {
    await deleteModel();
    await chrome.storage.local.set({localModelState: {ready: false, changedAt: Date.now()}});
    setFeedback("已删除本地模型。");
  } catch (error) {
    setFeedback(error.message, true);
  } finally {
    remove.disabled = false;
    void refresh();
  }
});
chrome.storage.onChanged.addListener((changes, area) => {
  if ((area === "local" && changes.localModelState)
    || (area === "session" && changes.automaticModelDownload)) void refresh();
});
window.addEventListener("focus", () => void refresh());
void refresh();
