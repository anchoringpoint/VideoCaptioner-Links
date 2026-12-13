(() => {
  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    if (tag === "button") node.type = "button";
    return node;
  }

  const details = document.getElementById("vcl-watch-details");
  const badge = document.getElementById("queue-badge");
  const manager = element("div");
  manager.id = "vcl-watch-manager";
  const tabs = element("nav");
  tabs.setAttribute("aria-label", "转录任务管理");
  const listButton = element("button", "B 站稍后再看");
  const queueButton = element("button", "全部转录任务");
  tabs.append(listButton, queueButton);
  const listPage = element("section");
  const listMessage = element("p", "勾选视频后加入队列，处理完即可打开视频复制全文。");
  listMessage.setAttribute("role", "status");
  const list = element("ul");
  const listActions = element("footer");
  const refresh = element("button", "同步列表", "vcl-watch-secondary");
  const enqueue = element("button", "加入队列");
  enqueue.disabled = true;
  listActions.append(refresh, enqueue);
  listPage.append(listMessage, list, listActions);
  const queuePage = element("section");
  const localLink = element("a", "添加本地音视频");
  localLink.href = chrome.runtime.getURL("workbench.html");
  const queueMessage = element("p");
  const queueError = element("p");
  queueError.setAttribute("role", "status");
  const jobs = element("ul");
  queuePage.append(localLink, queueMessage, queueError, jobs);
  manager.append(tabs, listPage, queuePage);
  details.append(manager);

  let selected = new Map();
  let listRows = new Map();
  const jobRows = new Map();
  let latestQueue = [];
  let automatic = true;
  let sync;
  let listLoaded = false;
  let refreshTimer;
  let listRequest = 0;
  let queueRequest = 0;
  let badgeRequest = 0;

  function showBadge(queue, autoEnabled, lastSync) {
    let running = 0;
    let waiting = 0;
    let paused = 0;
    let failed = 0;
    let ready = 0;
    let missingModel = 0;
    for (const task of queue) {
      if (task.source === "site") continue;
      if (task.status === "running") running += 1;
      if (task.status === "queued") {
        if (!task.automatic || (autoEnabled && lastSync?.ok !== false)) waiting += 1;
        else paused += 1;
      }
      if (task.status === "error") failed += 1;
      if (task.status === "ready") ready += 1;
      if (task.status === "model-required") missingModel += 1;
    }
    const active = [
      running ? `进行中 ${running}` : "",
      waiting ? `排队 ${waiting}` : "",
      failed ? `失败 ${failed}` : "",
      missingModel ? `待安装模型 ${missingModel}` : "",
    ].filter(Boolean).join(" · ");
    const label = active || (paused ? `已暂停 ${paused}` : lastSync?.ok === false ? "未同步"
      : ready ? `已完成 ${ready}` : "暂无任务");
    badge.dataset.state = failed ? "warning" : active ? "active" : "";
    if (badge.textContent !== label) badge.textContent = label;
  }

  async function refreshBadge() {
    const generation = ++badgeRequest;
    try {
      const state = await request("state");
      if (generation === badgeRequest && !details.open) {
        showBadge(state.tasks, state.automatic, state.sync);
      }
    } catch {
      if (generation === badgeRequest && !details.open) {
        badge.textContent = "状态暂不可用";
        badge.dataset.state = "warning";
      }
    }
  }

  async function request(action, data = {}) {
    const result = await chrome.runtime.sendMessage({type: `vcl-watch-later-${action}`, ...data});
    if (!result || result.error) throw new Error(result?.error || "无法连接扩展，请刷新页面后重试。");
    return result;
  }

  function tab(name) {
    const showList = name === "list";
    listPage.hidden = !showList;
    queuePage.hidden = showList;
    listButton.setAttribute("aria-pressed", showList);
    queueButton.setAttribute("aria-pressed", !showList);
  }

  function updateSelection() {
    enqueue.hidden = automatic;
    enqueue.disabled = automatic || !selected.size;
    enqueue.textContent = selected.size ? `加入队列（${selected.size}）` : "加入队列";
  }

  function updateListStatuses() {
    const tasks = new Map(latestQueue.map(task => [task.url, task]));
    for (const [url, {box, detail, duration}] of listRows) {
      const task = tasks.get(url);
      const state = task?.status;
      box.hidden = automatic;
      box.disabled = automatic || state === "running" || (state === "queued" && !task.automatic)
        || task?.source === "site";
      if (box.disabled) {
        selected.delete(url);
        box.checked = false;
      }
      detail.textContent = [duration, task?.source === "site" ? "使用站内字幕"
        : {queued: "待检查字幕", running: "正在处理", ready: "已保存转录字幕"}[state]]
        .filter(Boolean).join(" · ");
    }
    updateSelection();
  }

  function listStatus() {
    if (sync?.ok === false) {
      listMessage.textContent = sync.message;
    } else if (listLoaded) {
      listMessage.textContent = !listRows.size ? "「稍后再看」列表为空。"
        : automatic ? "扩展会自动检查列表内的站内字幕。"
        : "自动转录已关闭，可以勾选视频手动加入队列。";
    }
  }

  function applyState(state) {
    automatic = state.automatic ?? automatic;
    sync = state.sync ?? sync;
    latestQueue = state.queue;
    renderQueue(state.tasks);
    listStatus();
  }

  async function loadList() {
    const generation = ++listRequest;
    refresh.disabled = true;
    listMessage.textContent = "正在读取 B 站「稍后再看」…";
    try {
      const state = await request("list");
      if (generation !== listRequest) return;
      const {items} = state;
      const rows = document.createDocumentFragment();
      const current = new Map();
      listRows = new Map();
      for (const item of items) {
        const li = element("li");
        const label = element("label");
        const box = element("input");
        box.type = "checkbox";
        const text = element("span");
        const title = element("strong", item.title);
        const detail = element("small");
        const seconds = Number(item.duration);
        const duration = seconds > 0
          ? `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}` : "";
        if (selected.has(item.url)) {
          box.checked = true;
          current.set(item.url, item);
        }
        box.addEventListener("change", () => {
          if (box.checked) selected.set(item.url, item);
          else selected.delete(item.url);
          updateSelection();
        });
        text.append(title, detail);
        label.append(box, text);
        li.append(label);
        rows.append(li);
        listRows.set(item.url, {box, detail, duration});
      }
      selected = current;
      list.replaceChildren(rows);
      listLoaded = true;
      automatic = state.automatic ?? automatic;
      sync = state.sync ?? sync;
      latestQueue = state.queue;
      updateListStatuses();
      listStatus();
    } catch (error) {
      if (generation === listRequest) listMessage.textContent = error.message;
    } finally {
      if (generation === listRequest) refresh.disabled = false;
    }
  }

  function describe(task) {
    const state = task.progress;
    if (task.status === "running") {
      if (state?.step === "paused") return "已暂停，让位给优先任务，稍后继续";
      if (state?.phase === "downloading") {
        const label = state.step === "model" ? "正在下载语音模型" : "正在下载音轨";
        return state.total ? `${label} · ${Math.floor(state.received * 100 / state.total)}%` : label;
      }
      if (state?.completed !== undefined) {
        const minutes = Math.ceil(state.remainingSeconds / 60);
        const step = {
          cooling: "低占用等待", loading: "加载模型", resuming: "从草稿继续",
        }[state.step] ?? "识别语音";
        return [
          `${step} · ${state.completed}/${state.total} 段`,
          state.resumed ? `已续接 ${state.resumed} 段` : "",
          state.degraded ? `${state.degraded} 段异常` : "",
          minutes > 0 ? `约剩 ${minutes} 分钟` : "",
        ].filter(Boolean).join(" · ");
      }
      if (state?.step === "decoding") return "正在解码音轨";
      return task.local ? "正在读取本地文件" : "正在查找字幕和音轨";
    }
    if (!automatic && task.automatic && task.status === "queued") return "自动转录已暂停";
    if (task.waitingForYouTubeTab) return task.message;
    if (task.status === "error" && task.retryAt && automatic) {
      const minutes = Math.max(1, Math.ceil((task.retryAt - Date.now()) / 60_000));
      const when = minutes >= 60 ? `约 ${Math.ceil(minutes / 60)} 小时后` : `约 ${minutes} 分钟后`;
      return `${task.message} ${when}自动重试。`;
    }
    return {
      queued: task.local ? "等待本地转录" : "等待检查站内字幕",
      "model-required": task.message || "等待安装 SenseVoice 模型",
      ready: task.degradedSegments ? `已保存 · ${task.degradedSegments} 段识别异常` : "已保存全文",
      canceled: task.automatic ? "已暂停，可手动重试" : "已取消",
      error: task.message || (task.local ? "处理失败，请重新添加文件。" : "处理失败，请重试。"),
    }[task.status] ?? "";
  }

  async function act(action, data) {
    try {
      if (action.startsWith("local-")) {
        const reply = await chrome.runtime.sendMessage({type: `vcl-${action}`, ...data});
        if (reply !== true) throw new Error(reply?.error || "无法更新本地任务。");
      } else {
        await request(action, data);
      }
      await loadQueue();
      queueError.textContent = "";
      return true;
    } catch (error) {
      queueError.textContent = error.message;
      return false;
    }
  }

  function renderQueue(queue) {
    showBadge(queue, automatic, sync);
    const ids = new Set(queue.map(task => task.id));
    for (const [id, row] of jobRows) {
      if (!ids.has(id)) {
        row.node.remove();
        jobRows.delete(id);
      }
    }
    let position = jobs.firstElementChild;
    for (const task of queue) {
      let row = jobRows.get(task.id);
      if (!row) {
        const node = element("li", "", "vcl-watch-task");
        const body = element("div");
        const title = element("a", task.title);
        title.href = task.url;
        title.target = "_blank";
        title.rel = "noopener";
        const detail = element("small");
        const action = element("button", "", "vcl-watch-secondary");
        body.append(title, detail);
        node.append(body, action);
        row = {node, detail, action};
        jobRows.set(task.id, row);
        action.addEventListener("click", async event => {
          if (!event.isTrusted) return;
          action.disabled = true;
          const pending = ["queued", "running"].includes(row.status);
          const type = task.local ? (pending ? "local-cancel" : "local-remove") : pending ? "cancel" : "retry";
          await act(type, {id: task.id});
          action.disabled = false;
        });
      }
      if (row.node !== position) jobs.insertBefore(row.node, position);
      position = row.node.nextElementSibling;
      row.status = task.status;
      row.node.dataset.status = task.status;
      const description = describe(task);
      const label = task.local ? `本地文件 · ${description}` : description;
      if (row.detail.textContent !== label) row.detail.textContent = label;
      row.action.hidden = task.foreground || (!task.local && ["ready", "model-required"].includes(task.status));
      const actionLabel = ["queued", "running"].includes(task.status)
        ? (task.automatic ? "暂停" : "取消") : task.local ? "移除" : "重试";
      if (row.action.textContent !== actionLabel) row.action.textContent = actionLabel;
    }
    queueMessage.textContent = queue.length ? "本地任务优先于自动备字幕。关闭此页后，任务继续运行。" : "还没有转录任务。";
    updateListStatuses();
  }

  async function loadQueue() {
    const generation = ++queueRequest;
    try {
      const state = await request("state");
      if (generation === queueRequest && details.open) {
        applyState(state);
      }
    } catch (error) {
      if (generation === queueRequest && details.open) {
        queueError.textContent = error.message;
        badge.textContent = "状态暂不可用";
        badge.dataset.state = "warning";
      }
    }
  }

  refresh.addEventListener("click", loadList);
  listButton.addEventListener("click", () => {
    tab("list");
    if (!listLoaded) void loadList();
  });
  queueButton.addEventListener("click", () => tab("queue"));
  enqueue.addEventListener("click", async event => {
    if (!event.isTrusted) return;
    enqueue.disabled = true;
    tab("queue");
    if (await act("enqueue", {items: [...selected.values()]})) {
      selected.clear();
      for (const {box} of listRows.values()) box.checked = false;
    }
    updateSelection();
  });
  tab("queue");
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && (changes.watchLaterQueue || changes.watchLaterAuto || changes.watchLaterSync
      || changes.localTranscriptionChangedAt)) {
      if (details.open) void loadQueue();
      else void refreshBadge();
    }
  });
  details.addEventListener("toggle", () => {
    clearInterval(refreshTimer);
    if (!details.open) {
      void refreshBadge();
      return;
    }
    void loadQueue();
    refreshTimer = setInterval(loadQueue, 2000);
  });
  function openLinkedQueue() {
    if (location.hash === "#vcl-watch-details") details.open = true;
  }
  window.addEventListener("hashchange", openLinkedQueue);
  openLinkedQueue();
  void refreshBadge();
})();
