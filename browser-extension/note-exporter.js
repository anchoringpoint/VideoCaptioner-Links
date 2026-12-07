function vclTimestamp(seconds) {
  const time = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const fields = [Math.floor(time / 60) % 60, time % 60];
  if (time >= 3600) fields.unshift(Math.floor(time / 3600));
  return fields.map(value => String(value).padStart(2, "0")).join(":");
}

function vclNoteUrl(value, seconds) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port
      || !["www.bilibili.com", "www.youtube.com", "space.bilibili.com"].includes(url.hostname)) return "";
    if (Number.isFinite(seconds) && seconds >= 0) url.searchParams.set("t", Math.floor(seconds));
    return url.href.replace(/[()]/g, character => character === "(" ? "%28" : "%29");
  } catch {
    return "";
  }
}

function vclMarkdownText(value) {
  return String(value ?? "").replace(/[\r\n]+/g, " ").replace(/[<>&]/g,
    character => ({"<": "&lt;", ">": "&gt;", "&": "&amp;"})[character])
    .replace(/[\\`*_~\[\]#!|]/g, "\\$&");
}

function vclNoteSegments(segments) {
  return (Array.isArray(segments) ? segments : []).filter(segment =>
    Number.isFinite(segment?.startSec) && segment.startSec >= 0 && typeof segment.text === "string" && segment.text.trim());
}

function vclNoteBody(record) {
  const segments = vclNoteSegments(record.segments);
  if (!segments.length) {
    const lines = String(record.transcript ?? "").split(/\r?\n/).map(vclMarkdownText).filter(Boolean);
    const warning = record.url ? "_当前字幕缓存没有时间轴。_" : "";
    return [warning, ...lines].filter(Boolean).join("\n\n") || "_暂无可导出的字幕。_";
  }
  return segments.map(segment => {
    const time = vclTimestamp(segment.startSec);
    const link = vclNoteUrl(record.url, segment.startSec);
    return `- ${link ? `[${time}](${link})` : `**${time}**`} ${vclMarkdownText(segment.text)}`;
  }).join("\n");
}

function vclNoteText(record, parts = [], createdAt = new Date()) {
  const title = record.title || "视频字幕笔记";
  const partAuthors = [...new Set(parts.map(part => part.author).filter(Boolean))];
  const author = record.author || record.channel || partAuthors.join(" / ");
  const source = record.platform || (record.url?.includes("youtube.com") ? "YouTube"
    : record.url?.includes("bilibili.com") ? "Bilibili" : "本地文件");
  const url = vclNoteUrl(record.url);
  const partLanguages = [...new Set(parts.map(part => part.language || part.transcriptionLanguage).filter(Boolean))];
  const language = record.language || record.transcriptionLanguage || partLanguages.join(" / ") || "未标注";
  const properties = {title, author, channel: record.channel || author, source, url, language, created_at: createdAt.toISOString()};
  const frontmatter = Object.entries(properties).map(([key, value]) => `${key}: ${JSON.stringify(String(value))}`).join("\n");
  const overview = [
    `> **来源** ${vclMarkdownText(source)}`,
    author && `> **作者 / 频道** ${vclMarkdownText(author)}`,
    `> **语种** ${vclMarkdownText(language)}`,
    url && `> **原视频** [打开视频](${url})`,
  ].filter(Boolean).join("\n");
  const description = record.description && `## 简介\n\n${vclMarkdownText(record.description)}`;
  const body = record.batch && parts.length ? [
    "## 目录", ...parts.map(part => `- [${part.order}. ${vclMarkdownText(part.title)}](#batch-${part.order})`),
    "", ...parts.map(part => `<a id="batch-${part.order}"></a>\n\n## [${part.order}/${record.total}] ${vclMarkdownText(part.title)}\n\n${[
      part.description && vclMarkdownText(part.description), vclNoteBody(part),
    ].filter(Boolean).join("\n\n")}\n`),
  ].join("\n") : parts.length ? parts.map((part, index) =>
    `## P${part.number ?? index + 1}：${vclMarkdownText(part.title || "分集")}\n\n${vclNoteBody(part)}`).join("\n\n")
    : `## 字幕\n\n${vclNoteBody(record)}`;
  return [`---\n${frontmatter}\n---`, `# ${vclMarkdownText(title)}`, overview, description, body].filter(Boolean).join("\n\n") + "\n";
}

function vclFileName(title) {
  const name = String(title || "字幕笔记").replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").trim().replace(/[. ]+$/, "").slice(0, 100);
  return !name || /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(name) ? `字幕_${name}` : name;
}

function vclDownloadText(text, name, type = "text/plain") {
  const url = URL.createObjectURL(new Blob([text], {type: `${type};charset=utf-8`}));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function vclObsidianUri(title, markdown) {
  const uri = `obsidian://new?name=${encodeURIComponent(vclFileName(title))}&content=${encodeURIComponent(markdown)}`;
  return uri.length <= 1900 ? uri : "";
}

async function vclExportNote(kind, {record, parts}, status) {
  const markdown = vclNoteText(record, parts);
  if (kind === "file") {
    vclDownloadText(markdown, `${vclFileName(record.title)}.md`, "text/markdown");
    status.textContent = "Markdown 笔记已下载。";
  } else if (kind === "obsidian") {
    const uri = vclObsidianUri(record.title, markdown);
    if (uri) {
      const link = document.createElement("a");
      link.href = uri;
      document.body.append(link);
      link.click();
      link.remove();
      status.textContent = "已请求打开 Obsidian。";
    } else {
      await navigator.clipboard.writeText(markdown);
      alert("笔记太长，已复制完整 Markdown。请在 Obsidian 新建笔记并粘贴。");
    }
  } else {
    await navigator.clipboard.writeText(markdown);
    status.textContent = "Markdown 笔记已复制。";
  }
}

function vclMakeNoteButtons(container, getNote, status) {
  for (const [label, kind] of [["复制 Markdown 笔记", "copy"], ["下载 .md 文件", "file"], ["打开 Obsidian 创建", "obsidian"]]) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", async event => {
      if (!event.isTrusted) return;
      try {
        const note = await getNote();
        if (!note) return;
        await vclExportNote(kind, note, status);
      } catch (error) {
        status.textContent = error?.message || "导出失败，请重试。";
      }
    });
    container.append(button);
  }
}
