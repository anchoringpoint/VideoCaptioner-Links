(() => {
  const workspace = document.getElementById("vcl-later-workspace");
  if (!workspace && location.hostname !== "www.youtube.com") return;
  if (globalThis.vclLaterPanelMounted) return;
  globalThis.vclLaterPanelMounted = true;
  const youtubeHeader = !workspace;
  const preferred = new URLSearchParams(location.search).get("site");
  let site = youtubeHeader ? "youtube" : Object.hasOwn(vclLaterSites, preferred) ? preferred : "bilibili";
  const el = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const button = text => Object.assign(el("button", text), {type: "button"});
  const link = (text, href) => Object.assign(el("a", text), {href, target: "_blank", rel: "noopener noreferrer"});
  if (youtubeHeader) {
    for (const id of ["vcl-yt-later-panel", "vcl-yt-later-button", "vcl-later-panel", "vcl-later-button", "vcl-youtube-later-trigger"]) {
      document.getElementById(id)?.remove();
    }
  }
  const panel = el("section");
  panel.id = "vcl-later-panel";
  panel.setAttribute("aria-label", "稍后再看");
  if (!workspace) {
    panel.setAttribute("popover", "manual");
    panel.setAttribute("role", "dialog");
    panel.classList.add("vcl-later-dropdown");
  }
  const tabs = el("nav", "", "vcl-later-tabs");
  tabs.setAttribute("aria-label", "观看平台");
  const siteTabs = Object.keys(vclLaterSites).map(key => {
    const choice = button(vclLaterSites[key].label);
    choice.dataset.site = key;
    choice.addEventListener("click", () => { if (!working && site !== key) switchSite(key); });
    return choice;
  });
  tabs.append(...siteTabs);
  tabs.hidden = !workspace;
  const search = Object.assign(el("input"), {type: "search", placeholder: "搜标题或频道，-排除，* 和 ? 通配", maxLength: 160});
  search.setAttribute("aria-label", "搜索稍后再看");
  const count = el("span");
  const searchRow = el("div", "", "vcl-later-search");
  searchRow.append(search, count);
  const notice = el("p");
  notice.setAttribute("role", "status");
  const list = el("ul");
  const sort = el("select");
  sort.setAttribute("aria-label", "视频排序");
  for (const [label, value] of [["原列表顺序", "native"], ["原顺序倒序", "reverse"], ["时长从短到长", "short"],
    ["时长从长到短", "long"], ["观看进度优先", "progress"], ["最近发布优先", "published"]]) sort.add(new Option(label, value));
  const sync = button("刷新");
  const history = button(workspace ? "移除记录" : "历史");
  const play = link(workspace ? "播放列表" : "播放", "");
  const official = link("打开原生列表", "");
  const footer = el("footer");
  const actions = el("details", "", "vcl-later-actions");
  const settingsButton = button("设置");
  const sorting = el("details", "", "vcl-later-dropdown-sort");
  const manageRemove = button("移除");
  if (workspace) footer.append(sort, sync, history, play, official);
  else {
    sorting.append(el("summary", "排序"), sort);
    footer.append(settingsButton, history, play, sorting, manageRemove);
  }
  const tools = el("div", "", "vcl-later-tools");
  const selectVisible = button("全选当前结果");
  const selectWatched = button("选已看完");
  const selectUnavailable = button("选失效视频");
  const queue = button("备字幕");
  const remove = button("移除所选");
  const exportList = button("导出链接");
  const importList = button("从链接添加");
  const clearSelection = button("取消选择");
  tools.append(selectVisible, selectWatched, selectUnavailable, clearSelection, queue, remove, exportList, importList);
  const importForm = el("form", "", "vcl-later-import");
  importForm.hidden = true;
  const importText = Object.assign(el("textarea"), {placeholder: "每行粘贴一个当前平台的视频链接", rows: 4, maxLength: 12000});
  importText.setAttribute("aria-label", "要加入稍后再看的视频链接");
  importForm.append(importText, Object.assign(button("添加视频"), {type: "submit"}));
  const automatic = Object.assign(el("input"), {type: "checkbox"});
  const autoLabel = el("label", " 自动备字幕");
  autoLabel.prepend(automatic);
  const autoRemove = Object.assign(el("input"), {type: "checkbox"});
  const autoRemoveLabel = el("label", " 播完自动移除（保留置顶）");
  autoRemoveLabel.prepend(autoRemove);
  actions.append(el("summary", "批量操作与设置"), tools, autoLabel, autoRemoveLabel, importForm);
  if (!workspace) {
    actions.firstElementChild.hidden = true;
    const nativeTools = el("div", "", "vcl-later-native-links");
    nativeTools.append(sync, official);
    actions.append(nativeTools);
  }
  panel.append(tabs, searchRow, ...(youtubeHeader ? [list, notice] : [notice, list]), actions, footer);
  if (!youtubeHeader) (workspace ?? document.body).append(panel);

  const initial = () => ({items: [], removed: [], pins: [], queue: []});
  let data = initial();
  let selection = new Set();
  let showingHistory = false;
  let working = false;
  let stateDirty = false;
  let feedback = "";
  let generation = 0;
  let renderFrame;
  const pendingRemovals = new Set();
  let removalFailed = false;
  let removedCount = 0;
  let renderedRows = new Map();

  function switchSite(key) {
    site = key;
    const url = new URL(location.href);
    url.searchParams.set("site", key);
    window.history.replaceState(window.history.state, "", url);
    selection = new Set();
    search.value = "";
    showingHistory = false;
    data = initial();
    sort.value = "native";
    feedback = "";
    render();
    void request("list");
  }

  function visibleRows() {
    const rows = vclLaterSearch(showingHistory ? data.removed : data.items.filter(row => !pendingRemovals.has(row.id)), search.value);
    if (showingHistory) return rows;
    const pins = new Set(data.pins);
    if (sort.value === "reverse") rows.reverse();
    const comparisons = {
      short: (a, b) => (a.duration || Infinity) - (b.duration || Infinity),
      long: (a, b) => b.duration - a.duration,
      progress: (a, b) => b.percent - a.percent,
      published: (a, b) => (b.publishedAt || 0) - (a.publishedAt || 0),
    };
    return rows.sort((a, b) => Number(pins.has(b.id)) - Number(pins.has(a.id)) || (comparisons[sort.value]?.(a, b) ?? 0));
  }

  function playback(row) {
    const url = new URL(row.url);
    if (site === "youtube") url.searchParams.set("list", "WL");
    if (row.progress > 0 && row.percent < 100) url.searchParams.set("t", row.progress);
    return url.href;
  }

  function rowElement(row, task, problem, pinned) {
    const item = el("li");
    const thumb = el("div", "", "vcl-later-thumb");
    const player = link("", playback(row));
    player.tabIndex = -1;
    player.setAttribute("aria-hidden", "true");
    const img = Object.assign(el("img"), {alt: "", loading: "lazy"});
    if (row.picture) img.src = row.picture;
    player.append(img);
    if (row.duration) player.append(el("time", vclLaterTime(row.duration)));
    thumb.append(player);
    if (!showingHistory) {
      const deleteButton = button("🗑︎");
      deleteButton.className = "vcl-later-delete";
      deleteButton.title = `从${vclLaterSites[site].label}稍后再看移除`;
      deleteButton.setAttribute("aria-label", `${deleteButton.title} ${row.title}`);
      deleteButton.disabled = working;
      deleteButton.addEventListener("click", event => {
        event.preventDefault();
        event.stopPropagation();
        if (!event.isTrusted || working) return;
        if (youtubeHeader) void removeVideos([row.id]);
        else void request("remove", {ids: [row.id]});
      });
      thumb.append(deleteButton);
    }
    const description = el("div", "", "vcl-later-description");
    const title = link(row.title, playback(row));
    const progress = row.percent >= 100 ? "已看完" : row.progress > 0 ? `▶ ${vclLaterTime(row.progress)}` : "";
    description.append(title, el("small", [row.author, progress, row.unavailable ? "不可播放" : task].filter(Boolean).join(" · ")));
    if (problem) description.append(el("small", problem, "vcl-later-problem"));
    const side = el("div", "", "vcl-later-item-actions");
    const pin = button(showingHistory ? "恢复" : pinned ? "取消置顶" : "置顶");
    pin.disabled = working;
    if (!showingHistory) pin.setAttribute("aria-pressed", String(pinned));
    pin.addEventListener("click", event => {
      if (event.isTrusted && !working) void request(showingHistory ? "restore" : "pin", {id: row.id, ids: [row.id]});
    });
    side.append(pin);
    if (!showingHistory && !row.unavailable) {
      const save = button(site === "bilibili" ? "收藏" : "保存");
      save.title = "打开原生列表选择器";
      save.disabled = working;
      save.addEventListener("click", event => { if (event.isTrusted) void request("save", {id: row.id}); });
      side.append(save);
    }
    if (!showingHistory && actions.open) {
      const select = Object.assign(el("input"), {type: "checkbox", checked: selection.has(row.id), disabled: working});
      select.setAttribute("aria-label", `选择 ${row.title}`);
      select.addEventListener("change", () => {
        if (select.checked) selection.add(row.id);
        else selection.delete(row.id);
        selectionState();
      });
      side.prepend(select);
    }
    item.append(thumb, description, side);
    return item;
  }

  function selectionState() {
    queue.disabled = remove.disabled = clearSelection.disabled = working || selection.size === 0 || showingHistory;
    queue.textContent = selection.size ? `备字幕（${selection.size}）` : "备字幕";
    remove.textContent = selection.size ? `移除所选（${selection.size}）` : "移除所选";
  }

  function renderRows(visible, tasks) {
    const next = new Map();
    const pins = new Set(data.pins);
    for (const row of visible) {
      const jobs = (row.parts ?? [row]).map(part => tasks.get(part.url)).filter(Boolean);
      const badges = jobs.map(job => job.label).filter(Boolean);
      const task = badges.includes("正在准备") ? "正在准备" : badges.includes("已缓存字幕") ? "已缓存字幕" : badges[0];
      const problem = jobs.find(job => job.status === "error")?.message;
      const pinned = pins.has(row.id);
      const key = JSON.stringify([site, showingHistory, actions.open, pinned, row.title, row.picture, row.url,
        row.duration || 0, row.progress || 0, row.percent || 0, row.author || "", Boolean(row.unavailable), task, problem]);
      const old = renderedRows.get(row.id);
      const element = old?.key === key ? old.element : rowElement(row, task, problem, pinned);
      if (old && old.element !== element) old.element.replaceWith(element);
      for (const control of element.querySelectorAll("button, input")) {
        const locked = working || pendingRemovals.size > 0 && !control.classList.contains("vcl-later-delete");
        if (control.disabled !== locked) control.disabled = locked;
        if (control.type === "checkbox") control.checked = selection.has(row.id);
      }
      next.set(row.id, {key, element});
    }
    for (const [id, {element}] of renderedRows) if (!next.has(id)) element.remove();
    let at = list.firstElementChild;
    for (const {element} of next.values()) {
      if (element !== at) {
        if (element.parentElement === list && list.moveBefore) list.moveBefore(element, at);
        else list.insertBefore(element, at);
      }
      at = element.nextElementSibling;
    }
    renderedRows = next;
  }

  function scheduleRender() {
    if (renderFrame) return;
    renderFrame = requestAnimationFrame(() => {
      renderFrame = undefined;
      render();
    });
  }

  function render() {
    const platform = vclLaterSites[site];
    const visible = visibleRows();
    const labels = {ready: "已缓存字幕", queued: "待处理", running: "正在准备", error: "准备失败", "model-required": "等待安装模型"};
    const tasks = new Map(data.queue.map(job => [job.url, {...job,
      label: job.waitingForYouTubeTab ? "等待打开 YouTube" : labels[job.status]}]));
    for (const tab of siteTabs) tab.setAttribute("aria-pressed", String(tab.dataset.site === site));
    panel.setAttribute("aria-label", `${platform.label} 稍后再看`);
    count.textContent = data.syncedAt || showingHistory || youtubeHeader && data.items.length ? `${visible.length} 项` : "";
    const pending = pendingRemovals.size ? `正在移除 ${pendingRemovals.size} 项…` : working ? "正在处理…" : "";
    const loading = youtubeHeader && !data.syncedAt && !data.items.length ? "正在读取稍后再看…" : "";
    notice.textContent = pending || feedback || data.error || (showingHistory && !visible.length ? "暂无移除记录。"
      : data.syncedAt && !visible.length ? (data.items.length ? "没有匹配的视频。" : "稍后再看暂无视频。")
        : data.more && !showingHistory ? "面板显示已读取的项目。更多视频可在原生列表查看。" : loading);
    notice.hidden = !notice.textContent;
    renderRows(visible, tasks);
    official.href = platform.url;
    play.href = !visible[0] ? platform.url : site === "bilibili"
      ? `${platform.url}?${new URLSearchParams(visible[0].id.startsWith("BV") ? {bvid: visible[0].id}
        : {oid: visible[0].id.slice(2)})}` : playback(visible[0]);
    history.textContent = showingHistory ? "返回列表" : workspace ? "移除记录" : "历史";
    settingsButton.setAttribute("aria-expanded", String(actions.open));
    manageRemove.setAttribute("aria-expanded", String(actions.open));
    automatic.checked = Boolean(data.automatic);
    autoRemove.checked = Boolean(data.autoRemove);
    for (const control of [sync, automatic, autoRemove, importList, exportList]) control.disabled = working || pendingRemovals.size > 0;
    selectionState();
  }

  async function request(action, payload = {}, background = false) {
    if (working || !background && pendingRemovals.size) return;
    const token = ++generation;
    if (!background) {
      working = true;
      feedback = "";
      render();
    }
    try {
      const next = await chrome.runtime.sendMessage({type: "vcl-later", site, action, ...payload});
      if (token !== generation) return;
      if (!next || next.requestError) throw new Error(next?.requestError || "无法连接扩展，请刷新后重试。");
      data = next;
      selection = new Set([...selection].filter(id => data.items.some(row => row.id === id)));
      if (!background && next.failures?.length) feedback = `${next.updated ? `已处理 ${next.updated} 项。` : ""}${next.failures[0]}`;
      else if (!background && next.updated) feedback = action === "remove"
        ? `已从稍后再看移除 ${next.updated} 项。` : `已更新 ${next.updated} 项。`;
      else if (action === "enqueue") feedback = "所选视频已加入转录队列。";
    } catch (error) {
      if (token === generation) feedback = error.message;
    } finally {
      if (token === generation) {
        working = false;
        if (background) scheduleRender();
        else render();
        if (stateDirty) {
          stateDirty = false;
          void request("state", {}, true);
        }
      }
    }
  }

  async function removeVideos(ids) {
    const requested = new Set(ids.filter(id => !pendingRemovals.has(id)));
    if (!requested.size) return;
    if (!pendingRemovals.size) {
      removalFailed = false;
      removedCount = 0;
      feedback = "";
    }
    for (const id of requested) pendingRemovals.add(id);
    generation += 1;
    render();
    try {
      const next = await chrome.runtime.sendMessage({type: "vcl-later", site, action: "remove", ids: [...requested]});
      if (!next || next.requestError) throw new Error(next?.requestError || "无法连接扩展，请刷新后重试。");
      const stillListed = new Set(next.items.map(row => row.id));
      const confirmed = next.removed.filter(row => requested.has(row.id) && !stillListed.has(row.id));
      const removed = new Set(confirmed.map(row => row.id));
      if (removed.size) {
        data.items = data.items.filter(row => !removed.has(row.id));
        data.removed = [...confirmed, ...data.removed.filter(row => !removed.has(row.id))].sort((a, b) => b.removedAt - a.removedAt);
        for (const id of removed) selection.delete(id);
        removedCount += removed.size;
      }
      if (next.failures?.length) throw new Error(next.failures[0]);
      if (!removalFailed && removedCount) feedback = `已从稍后再看移除 ${removedCount} 项。`;
    } catch (error) {
      removalFailed = true;
      feedback = error.message;
    } finally {
      for (const id of requested) pendingRemovals.delete(id);
      generation += 1;
      render();
      if (!pendingRemovals.size) void request("state", {}, true);
    }
  }

  function selectRows(predicate) {
    if (working || showingHistory) return;
    selection = new Set(visibleRows().filter(predicate).map(row => row.id));
    render();
  }

  selectVisible.addEventListener("click", () => selectRows(() => true));
  selectWatched.addEventListener("click", () => selectRows(row => row.percent >= 100));
  selectUnavailable.addEventListener("click", () => selectRows(row => row.unavailable));
  clearSelection.addEventListener("click", () => selectRows(() => false));
  remove.addEventListener("click", event => {
    if (event.isTrusted && !working && selection.size && confirm(`从${vclLaterSites[site].label}稍后再看移除所选的 ${selection.size} 个视频？`)) {
      if (youtubeHeader) void removeVideos([...selection]);
      else void request("remove", {ids: [...selection]});
    }
  });
  queue.addEventListener("click", event => { if (event.isTrusted) void request("enqueue", {ids: [...selection]}); });
  sync.addEventListener("click", () => void request("sync"));
  history.addEventListener("click", () => { showingHistory = !showingHistory; feedback = ""; render(); });
  sort.addEventListener("change", () => { sorting.open = false; render(); });
  settingsButton.addEventListener("click", () => { actions.open = !actions.open; });
  manageRemove.addEventListener("click", () => {
    if (showingHistory) showingHistory = false;
    actions.open = true;
    render();
  });
  search.addEventListener("input", render);
  actions.addEventListener("toggle", render);
  automatic.addEventListener("change", event => { if (event.isTrusted) void request("settings", {enabled: automatic.checked}); });
  autoRemove.addEventListener("change", event => { if (event.isTrusted) void request("settings", {autoRemove: autoRemove.checked}); });
  exportList.addEventListener("click", event => {
    if (!event.isTrusted) return;
    const urls = visibleRows().map(item => item.url).join("\n");
    if (!urls) return;
    const url = URL.createObjectURL(new Blob([urls + "\n"], {type: "text/plain;charset=utf-8"}));
    Object.assign(el("a"), {href: url, download: `${site}-watch-later.txt`}).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  importList.addEventListener("click", () => { importForm.hidden = !importForm.hidden; if (!importForm.hidden) importText.focus(); });
  importForm.addEventListener("submit", event => {
    event.preventDefault();
    if (!event.isTrusted || working) return;
    const ids = [...new Set(importText.value.match(/https:\/\/[^\s]+/g) ?? [])];
    if (ids.length > 25) {
      feedback = "每次最多添加 25 个链接。";
      render();
      return;
    }
    if (ids.length) void request("import", {ids});
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && (changes[`vclLaterLibrary:${site}`] || changes.watchLaterQueue)
      && (workspace || panel.matches(":popover-open"))) {
      if (working) stateDirty = true;
      else void request("state", {}, true);
    }
  });
  if (youtubeHeader) {
    render();
    vclMountYouTubeLaterHeader(panel, async () => {
      await request("state", {}, true);
      if (panel.matches(":popover-open")) await request("list", {}, true);
    });
    panel.addEventListener("toggle", () => { if (!panel.matches(":popover-open")) sorting.open = false; });
  } else void request("list");
})();
