async function vclBatchRequest(action, fields = {}) {
  const result = await chrome.runtime.sendMessage({type: `vcl-batch-${action}`, ...fields});
  if (!result || result.error) throw new Error(result?.error || "暂时无法读取聚合组。");
  return result;
}

function vclBatchElement(tag, text) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (tag === "button") element.type = "button";
  return element;
}

function vclMountBatchCard(container, {all = false, groupId = ""} = {}) {
  const heading = vclBatchElement("h2", "视频聚合组");
  const selector = vclBatchElement("select");
  selector.setAttribute("aria-label", "选择聚合组");
  const title = vclBatchElement("input");
  title.maxLength = 120;
  title.setAttribute("aria-label", "聚合组名称");
  const status = vclBatchElement("p");
  status.setAttribute("role", "status");
  const progress = vclBatchElement("progress");
  progress.setAttribute("aria-label", "聚合组字幕进度");
  const description = vclBatchElement("p");
  const actions = vclBatchElement("div");
  const notes = vclBatchElement("details");
  notes.append(vclBatchElement("summary","导出整组 Markdown 笔记"));
  const ai = vclBatchElement("button");
  const copy = vclBatchElement("button");
  const remove = vclBatchElement("button", "删除组");
  const manage = vclBatchElement("a", "管理所有聚合组");
  manage.href = chrome.runtime.getURL("batch.html");
  manage.target = "_blank";
  manage.rel = "noopener";
  actions.append(ai, copy, manage, remove);
  container.append(heading, selector, title, description, progress, actions, notes, status);
  let groups = [];
  let group;
  let platform = "deepseek";
  let generation = 0;
  let editingGroup;

  const countLabel = count => count < 10000 ? `${count} 字` : `${(count / 10000).toFixed(1)} 万字`;
  async function run(operation) {
    try {
      await operation();
    } catch (error) {
      status.textContent = error.message || "聚合组操作失败，请重试。";
    }
  }
  function render() {
    group = groups.find(item => item.groupId === groupId) ?? groups[0];
    container.hidden = !group && !all;
    for (const element of [title, actions, progress, notes, selector]) element.hidden = !group;
    manage.hidden = all;
    selector.hidden = !all || groups.length < 2;
    if (!group) {
      description.textContent = "暂无聚合组。打开 B 站 UP 主空间选片成组。";
      return;
    }
    selector.value = group.groupId;
    if (document.activeElement !== title) title.value = group.title;
    description.textContent = [`${group.readyCount ?? 0} / ${group.items.length} 已就绪`,
      group.failedCount && `${group.failedCount} 未成功`, group.expiredCount && `${group.expiredCount} 字幕已清理`]
      .filter(Boolean).join(" · ");
    progress.max = group.items.length;
    progress.value = group.readyCount ?? 0;
    copy.disabled = ai.disabled = notes.hidden = !group.readyCount;
    copy.textContent = `复制整组字幕（${countLabel(group.count ?? 0)}）`;
    ai.textContent = `用 ${vclAiPlatform(platform).label} 总结整组`;
  }
  async function refresh() {
    const revision = ++generation;
    const [state, settings] = await Promise.all([vclBatchRequest("state"), chrome.storage.local.get("aiSummaryPlatform")]);
    if (revision !== generation) return;
    groups = state.groups;
    platform = vclAiPlatforms.has(settings.aiSummaryPlatform) ? settings.aiSummaryPlatform : "deepseek";
    if (all) selector.replaceChildren(...groups.map(item => new Option(item.title, item.groupId)));
    render();
  }
  async function output(target, summarize) {
    const [{group: current, parts}, settings] = await Promise.all([
      vclBatchRequest("output", {groupId: target.groupId}),
      chrome.storage.local.get(["aiAnswerLanguage", "aiSummaryPrompt"]),
    ]);
    const language = vclAiAnswerLanguages.get(vclAiAnswerLanguage(settings.aiAnswerLanguage)).promptName;
    const text = vclBatchText(current, parts, language);
    return {text: summarize ? vclAiSummaryText(text, settings.aiSummaryPrompt) : text,
      count: parts.reduce((count, part) => count + part.transcript.replace(/\s/g, "").length, 0)};
  }
  selector.onchange = () => { groupId = selector.value; render(); };
  title.onfocus = () => { editingGroup = group; };
  title.onchange = () => {
    if (!editingGroup) return;
    const value = title.value.trim();
    if (!value) { title.value = group.title; return; }
    void run(() => vclBatchRequest("rename", {groupId: editingGroup.groupId, title: value}));
  };
  remove.onclick = () => {
    if (group && confirm(`删除聚合组《${group.title}》？`)) {
      void run(() => vclBatchRequest("delete", {groupId: group.groupId}));
    }
  };
  copy.onclick = () => {
    if (!group) return;
    const target = group;
    void run(async () => {
      const {text, count} = await output(target, false);
      await navigator.clipboard.writeText(text);
      status.textContent = `✓ 已复制 ${countLabel(count)}字幕`;
    });
  };
  ai.onclick = event => {
    if (!event.isTrusted || !group) return;
    const choice = platform;
    const target = group;
    const permission = chrome.permissions?.request
      ? chrome.permissions.request(vclAiPermissions(vclAiPlatform(choice))).catch(() => false)
      : vclBatchRequest("permission", {platform: choice}).catch(() => false);
    void run(async () => {
      const {text} = await output(target, true);
      await navigator.clipboard.writeText(text);
      await permission;
      const result = await vclBatchRequest("launch", {groupId: target.groupId, platform: choice, text});
      status.textContent = result === "filled" || result === "send-clicked" ? "字幕已交给 AI。" : "字幕已复制，可按 Ctrl+V 粘贴。";
    });
  };
  vclMakeNoteButtons(notes, async () => {
    if (!group) return null;
    const {group: current, parts} = await vclBatchRequest("output", {groupId: group.groupId});
    return {record: {title: current.title, author: current.upName, platform: "Bilibili",
      url: `https://space.bilibili.com/${current.uid}/video`, batch: true, total: current.items.length}, parts};
  }, status);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && (changes.batchGroups || changes.aiSummaryPlatform)) void run(refresh);
  });
  void run(refresh);
  return () => void run(refresh);
}
