const el = id => document.getElementById(id);
const fileInput = el("files");
const dropZone = el("drop-zone");
const selector = el("jobs");
const status = el("status");
let result;
let rendered = "";
let taskList = "";
let updating = false;
let adding = false;

async function notifyWorker(type, fields) {
  const reply = await chrome.runtime.sendMessage({type, ...fields});
  if (reply !== true) throw new Error(reply?.error || "无法联系后台，请重试。");
}

async function addFiles(files) {
  if (adding || !files.length) return;
  adding = true;
  fileInput.disabled = true;
  const language = el("language").value;
  const failures = [];
  let added;
  for (const file of files) {
    const id = crypto.randomUUID();
    status.textContent = `正在暂存 ${file.name}…`;
    try {
      await vclStageLocalMedia(id, file);
      await notifyWorker("vcl-local-add", {id, name: file.name, language});
      added = id;
    } catch (error) {
      await vclRemoveLocalMedia(id).catch(() => {});
      failures.push(`${file.name}：${error.message}`);
    }
  }
  if (added) location.hash = added;
  status.textContent = failures.length ? failures.join("；") : "已加入本地转录队列。";
  fileInput.disabled = false;
  adding = false;
  void refresh();
}

function describe(job) {
  const progress = job.progress;
  if (job.status === "queued") return "等待前一项后台任务完成…";
  if (job.status === "ready") return "转录完成，临时音视频已释放。";
  if (job.status === "canceled") return "已取消。";
  if (job.status === "error") return job.message || "转录失败。";
  if (progress?.step === "model") return "正在下载并校验本地语音模型…";
  if (progress?.step === "decoding") return "正在解码并转换为 16 kHz 单声道…";
  if (progress?.completed === undefined) return "正在读取本地文件…";
  const pace = progress.speed ? ` · ${progress.speed.toFixed(2)}× 实时 · RTF ${progress.rtf.toFixed(2)}` : "";
  const eta = Number.isFinite(progress.remainingSeconds) ? ` · 约剩 ${vclTimestamp(progress.remainingSeconds)}` : "";
  return `已完成 ${progress.completed}/${progress.total} 段${pace}${eta}`;
}

async function refresh() {
  if (updating) return;
  updating = true;
  try {
    const jobs = (await readLocalJobs()).sort((left, right) => right.createdAt - left.createdAt);
    const list = jobs.map(job => `${job.id}:${job.status}`).join("|");
    if (list !== taskList) {
      taskList = list;
      selector.replaceChildren(...jobs.map(job => new Option(job.title, job.id)));
    }
    const id = location.hash.slice(1);
    if (VCL_LOCAL_ID.test(id) && !jobs.some(entry => entry.id === id)) {
      el("tasks").hidden = true;
      status.textContent = "此转录任务已移除。可从「全部转录任务」打开其他结果。";
      return;
    }
    const job = jobs.find(entry => entry.id === id) ?? jobs[0];
    el("tasks").hidden = !job;
    if (!job) return;
    selector.value = job.id;
    el("job-status").textContent = describe(job);
    const progress = el("progress");
    const total = job.progress?.total;
    progress.hidden = !vclLocalPending(job) || job.status === "queued";
    if (total > 0) {
      progress.max = total;
      progress.value = job.progress.completed ?? job.progress.received ?? 0;
    } else progress.removeAttribute("value");
    el("cancel").hidden = !vclLocalPending(job);
    el("remove").hidden = vclLocalPending(job);
    el("exports").hidden = !result || job.status !== "ready" || !rendered.startsWith(`${job.id}:`);
    const signature = `${job.id}:${job.status}:${job.progress?.completed ?? 0}`;
    if (signature === rendered) return;
    const ready = job.status === "ready" ? await readLocalResult(job.id) : undefined;
    const draft = job.status === "running" ? await readSubtitleDraft(`local:${job.id}`) : undefined;
    if (location.hash.slice(1) !== id) return;
    result = ready;
    el("exports").hidden = !result;
    const segments = result?.segments ?? draft?.partialSegments.map(segment => ({
      startSec: segment.start / 16000, text: segment.degraded ? "[该段识别异常]" : segment.text,
    })) ?? [];
    const preview = el("segments");
    if (!rendered.startsWith(`${job.id}:`) || job.status !== "running") preview.replaceChildren();
    const lines = segments.filter(segment => segment.text);
    for (const segment of lines.slice(preview.childElementCount)) {
      const li = document.createElement("li");
      const timestamp = document.createElement("time");
      timestamp.textContent = vclTimestamp(segment.startSec);
      li.append(timestamp, document.createTextNode(segment.text));
      preview.append(li);
    }
    rendered = signature;
  } catch (error) {
    status.textContent = error.message || "读取本地任务失败。";
  } finally {
    updating = false;
  }
}

fileInput.addEventListener("change", () => {
  const files = [...fileInput.files];
  fileInput.value = "";
  void addFiles(files);
});
for (const name of ["dragover", "drop"]) {
  document.addEventListener(name, event => event.preventDefault());
}
dropZone.addEventListener("dragover", () => { dropZone.dataset.dragging = "true"; });
dropZone.addEventListener("dragleave", () => { delete dropZone.dataset.dragging; });
dropZone.addEventListener("drop", event => {
  delete dropZone.dataset.dragging;
  void addFiles([...event.dataTransfer.files]);
});
function switchJob() {
  result = undefined;
  rendered = "";
  el("exports").hidden = true;
  el("segments").replaceChildren();
  void refresh();
}
selector.addEventListener("change", () => {
  location.hash = selector.value;
  switchJob();
});
window.addEventListener("hashchange", switchJob);
for (const [button, type] of [["cancel", "vcl-local-cancel"], ["remove", "vcl-local-remove"]]) {
  el(button).addEventListener("click", async () => {
    try {
      await notifyWorker(type, {id: selector.value});
      if (type === "vcl-local-remove") location.hash = "";
      void refresh();
    } catch (error) {
      status.textContent = error.message;
    }
  });
}
vclMakeNoteButtons(el("exports"), () => result && {record: result}, status);
el("save-txt").onclick = () => {
  if (result) vclDownloadText(result.transcript, `${vclFileName(result.title)}.txt`);
};
el("save-srt").onclick = () => {
  if (result) vclDownloadText(vclSrtText(result.segments), `${vclFileName(result.title)}.srt`);
};
el("copy-ai").onclick = async () => {
  if (!result) return;
  try {
    const {aiAnswerLanguage} = await chrome.storage.local.get("aiAnswerLanguage");
    const language = vclAiAnswerLanguages.get(vclAiAnswerLanguage(aiAnswerLanguage)).promptName;
    await navigator.clipboard.writeText(`${result.title}\n\n字幕\n${result.transcript}\n\n请根据内容体裁选择合适的总结框架，用${language}回答。`);
    status.textContent = "字幕已复制。";
  } catch (error) {
    status.textContent = error.message || "无法复制字幕。";
  }
};
setInterval(() => void refresh(), 650);
void refresh();
