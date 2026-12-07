const el = id => document.getElementById(id);
const rows = new Map();
const status = el("status");
let refreshing = false;
let probing = false;

async function request(type, urls) {
  const result = await chrome.runtime.sendMessage({type, urls});
  if (!result || result.error) throw new Error(result?.error || "无法联系后台队列。");
  return result;
}

function selected() {
  return [...rows].filter(([, row]) => row.checkbox.checked).map(([url]) => url);
}

function makeEpisode(entry) {
  const li = document.createElement("li");
  const label = document.createElement("label");
  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  label.append(checkbox, document.createTextNode(`P${entry.number} · ${entry.title}`));
  const details = document.createElement("small");
  const progress = document.createElement("progress");
  progress.hidden = true;
  progress.setAttribute("aria-label", `P${entry.number} 进度`);
  li.append(label, details, progress);
  rows.set(entry.url, {checkbox, details, progress, status: "missing"});
  return li;
}

async function refresh() {
  if (refreshing || !rows.size) return;
  refreshing = true;
  try {
    const states = await request("vcl-collection-status");
    for (const {url, status: state, progress, message, batchProbe} of states) {
      const row = rows.get(url);
      if (!row) continue;
      row.status = state;
      const label = {
        missing: "未缓存", ready: "已就绪", queued: "已排队", running: "正在处理", error: message || "处理失败",
        canceled: "已取消", "model-required": "等待本地模型",
      }[state] || state;
      row.details.textContent = state === "running" && progress?.completed !== undefined ? `${label} · ${progress.completed}/${progress.total} 段`
        : progress?.step === "model" ? "下载本地模型" : batchProbe ? "等待检查站内字幕" : label;
      row.progress.hidden = state !== "running" || !progress?.total;
      if (!row.progress.hidden) {
        row.progress.max = progress.total;
        row.progress.value = progress.completed ?? progress.received ?? 0;
      }
    }
    const ready = states.filter(row => row.status === "ready").length;
    const queued = states.filter(row => ["queued", "running"].includes(row.status)).length;
    const errors = states.filter(row => row.status === "error").length;
    const progress = el("progress");
    progress.hidden = false;
    progress.max = states.length;
    progress.value = ready;
    const summary = [`已就绪 ${ready}/${states.length} 集`, queued && `${queued} 集处理中`,
      errors && `${errors} 集失败`, probing && "正在检查站内字幕"].filter(Boolean);
    el("summary").textContent = summary.join(" · ");
  } catch (error) {
    status.textContent = error.message;
  } finally {
    refreshing = false;
  }
}

for (const [id, predicate] of [
  ["select-all", () => true], ["select-uncached", row => row.status !== "ready"], ["select-none", () => false],
]) {
  el(id).onclick = () => { for (const row of rows.values()) row.checkbox.checked = predicate(row); };
}
el("prepare").onclick = async () => {
  const urls = selected();
  if (!urls.length) {
    status.textContent = "请先选择分集。";
    return;
  }
  probing = true;
  el("prepare").disabled = true;
  status.textContent = "正在提交所选分集…";
  try {
    const {siteOrCached, queued} = await request("vcl-collection-enqueue", urls);
    status.textContent = `站内字幕或缓存已就绪 ${siteOrCached} 集，已加入后台队列 ${queued} 集。`;
  } catch (error) {
    status.textContent = error.message;
  } finally {
    probing = false;
    el("prepare").disabled = false;
    void refresh();
  }
};

async function selectedNotes() {
  const urls = selected();
  if (!urls.length) {
    status.textContent = "请勾选要导出的分集。";
    return null;
  }
  const note = await request("vcl-collection-notes", urls);
  if (!note.parts.length) {
    status.textContent = "所选分集中尚无已就绪的字幕。";
    return null;
  }
  return note;
}

vclMakeNoteButtons(el("exports"), selectedNotes, status);
el("copy-ai").onclick = async () => {
  try {
    const note = await selectedNotes();
    if (!note) return;
    const {aiAnswerLanguage} = await chrome.storage.local.get("aiAnswerLanguage");
    const language = vclAiAnswerLanguages.get(vclAiAnswerLanguage(aiAnswerLanguage)).promptName;
    const text = vclCollectionAiText(note.parts, language);
    if (vclCollectionNeedsAttachment(text)) {
      const name = `${vclFileName(note.record.title)}-合集字幕.md`;
      await navigator.clipboard.writeText(`请根据附件《${name}》的内容体裁选择最合适的总结框架，串联概括各集要点。用${language}回答。`);
      vclDownloadText(vclNoteText(note.record, note.parts), name, "text/markdown");
      status.textContent = "全文已下载为 Markdown 附件。请在 AI 对话上传附件，再粘贴已复制的提示。";
    } else {
      await navigator.clipboard.writeText(text);
      status.textContent = `已按合集顺序复制 ${note.parts.length} 集字幕。`;
    }
  } catch (error) {
    status.textContent = error.message || "串联复制失败。";
  }
};

request("vcl-collection-open").then(info => {
  el("title").textContent = info.record.title;
  el("episodes").append(...info.entries.map(makeEpisode));
  if (!rows.size) {
    el("summary").textContent = "未找到分集。请等 B 站列表加载完成后重试。";
    return;
  }
  void refresh();
  setInterval(() => void refresh(), 1400);
}).catch(error => { el("summary").textContent = error.message; });
