(() => {
  if (location.hostname !== "www.bilibili.com") return;

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    if (tag === "button") node.type = "button";
    return node;
  }

  const launch = element("button", "提前转录");
  launch.id = "vcl-watch-launch";
  launch.setAttribute("aria-haspopup", "dialog");
  const dialog = element("dialog");
  dialog.id = "vcl-watch-dialog";
  dialog.setAttribute("aria-labelledby", "vcl-watch-heading");
  const header = element("header");
  const heading = element("h2", "提前转录");
  heading.id = "vcl-watch-heading";
  const close = element("button", "关闭", "vcl-watch-secondary");
  header.append(heading, close);
  const tabs = element("nav");
  tabs.setAttribute("aria-label", "提前转录");
  const listButton = element("button", "稍后再看");
  const queueButton = element("button", "后台任务");
  tabs.append(listButton, queueButton);
  const listPage = element("section");
  const listMessage = element("p", "勾选视频后加入队列，处理完即可打开视频复制全文。");
  listMessage.setAttribute("role", "status");
  const list = element("ul");
  const listActions = element("footer");
  const automaticLabel = element("label", "", "vcl-watch-auto");
  const automaticBox = element("input");
  automaticBox.type = "checkbox";
  automaticLabel.append(automaticBox, document.createTextNode("自动转录"));
  const refresh = element("button", "同步列表", "vcl-watch-secondary");
  const enqueue = element("button", "加入队列");
  enqueue.disabled = true;
  listActions.append(automaticLabel, refresh, enqueue);
  listPage.append(listMessage, list, listActions);
  const queuePage = element("section");
  const queueMessage = element("p", "后台任务会逐个处理，离开本页后仍会继续。");
  const queueError = element("p");
  queueError.setAttribute("role", "status");
  const jobs = element("ul");
  queuePage.append(queueMessage, queueError, jobs);
  dialog.append(header, tabs, listPage, queuePage);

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
      const state = tasks.get(url)?.status;
      box.hidden = automatic;
      box.disabled = automatic || state === "running" || (state === "queued" && !tasks.get(url)?.automatic);
      if (box.disabled) {
        selected.delete(url);
        box.checked = false;
      }
      detail.textContent = [duration, {queued: "已排队", running: "正在处理", ready: "已保存字幕"}[state]]
        .filter(Boolean).join(" · ");
    }
    updateSelection();
  }

  function listStatus() {
    if (sync?.ok === false) {
      listMessage.textContent = sync.message;
    } else if (listLoaded) {
      listMessage.textContent = !listRows.size ? "「稍后再看」列表为空。"
        : automatic ? "自动转录已开启，列表里的视频会自动排队。"
        : "自动转录已关闭，可以勾选视频手动加入队列。";
    }
  }

  function applyState(state) {
    automatic = state.automatic ?? automatic;
    sync = state.sync ?? sync;
    automaticBox.checked = automatic;
    renderQueue(state.queue);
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
      applyState(state);
    } catch (error) {
      if (generation === listRequest) listMessage.textContent = error.message;
    } finally {
      if (generation === listRequest) refresh.disabled = false;
    }
  }

  function describe(task) {
    const state = task.progress;
    if (task.status === "running") {
      if (state?.phase === "downloading") {
        return state.total ? `正在下载音轨 · ${Math.floor(state.received * 100 / state.total)}%` : "正在下载音轨";
      }
      if (state?.completed !== undefined) {
        const minutes = Math.ceil(state.remainingSeconds / 60);
        return `识别语音 · ${state.completed}/${state.total} 段${minutes > 0 ? ` · 约剩 ${minutes} 分钟` : ""}`;
      }
      if (state?.step === "decoding") return "正在解码音轨";
      return "正在查找字幕和音轨";
    }
    if (!automatic && task.automatic && task.status === "queued") return "自动转录已暂停";
    if (task.status === "error" && task.retryAt && automatic) {
      const minutes = Math.max(1, Math.ceil((task.retryAt - Date.now()) / 60_000));
      const when = minutes >= 60 ? `约 ${Math.ceil(minutes / 60)} 小时后` : `约 ${minutes} 分钟后`;
      return `${task.message} ${when}自动重试。`;
    }
    return {
      queued: "等待处理", ready: "已保存全文", canceled: task.automatic ? "已暂停，可手动重试" : "已取消",
      error: task.message || "处理失败，请重试。",
    }[task.status] ?? "";
  }

  async function act(action, data) {
    try {
      const {queue} = await request(action, data);
      queueRequest += 1;
      renderQueue(queue);
      queueError.textContent = "";
      return true;
    } catch (error) {
      queueError.textContent = error.message;
      return false;
    }
  }

  function renderQueue(queue) {
    latestQueue = queue;
    const ids = new Set(queue.map(task => task.id));
    for (const [id, row] of jobRows) {
      if (!ids.has(id)) {
        row.node.remove();
        jobRows.delete(id);
      }
    }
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
        jobs.append(node);
        row = {node, detail, action};
        jobRows.set(task.id, row);
        action.addEventListener("click", async event => {
          if (!event.isTrusted) return;
          action.disabled = true;
          const type = ["queued", "running"].includes(row.status) ? "cancel" : "retry";
          await act(type, {id: task.id});
          action.disabled = false;
        });
      }
      row.status = task.status;
      row.node.dataset.status = task.status;
      const description = describe(task);
      if (row.detail.textContent !== description) row.detail.textContent = description;
      row.action.hidden = task.status === "ready";
      const actionLabel = ["queued", "running"].includes(task.status)
        ? (task.automatic ? "暂停" : "取消") : "重试";
      if (row.action.textContent !== actionLabel) row.action.textContent = actionLabel;
    }
    const pending = queue.filter(task => task.status === "running"
      || (task.status === "queued" && (automatic || !task.automatic))).length;
    queueButton.textContent = pending ? `后台任务（${pending}）` : "后台任务";
    queueMessage.textContent = queue.length ? "离开本页后，扩展仍会逐个处理后台任务。" : "还没有后台任务。";
    updateListStatuses();
  }

  async function loadQueue() {
    const generation = ++queueRequest;
    try {
      const state = await request("state");
      if (generation === queueRequest && dialog.open) {
        applyState(state);
      }
    } catch (error) {
      if (generation === queueRequest && dialog.open) queueError.textContent = error.message;
    }
  }

  refresh.addEventListener("click", loadList);
  automaticBox.addEventListener("change", async event => {
    if (!event.isTrusted) return;
    try {
      await chrome.storage.local.set({watchLaterAuto: automaticBox.checked});
      automatic = automaticBox.checked;
      renderQueue(latestQueue);
      listStatus();
    } catch {
      automaticBox.checked = automatic;
      listMessage.textContent = "保存设置失败，请重试。";
    }
  });
  listButton.addEventListener("click", () => tab("list"));
  queueButton.addEventListener("click", () => tab("queue"));
  close.addEventListener("click", () => dialog.close());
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
  launch.addEventListener("click", event => {
    if (!event.isTrusted) return;
    tab("list");
    dialog.showModal();
    void loadList();
    void loadQueue();
    refreshTimer = setInterval(loadQueue, 2000);
  });
  dialog.addEventListener("close", () => clearInterval(refreshTimer));

  function place() {
    if (vclWatchLaterPage(new URL(location.href))) {
      if (!launch.isConnected) document.body.append(launch, dialog);
    } else if (launch.isConnected) {
      if (dialog.open) dialog.close();
      launch.remove();
      dialog.remove();
    }
  }

  navigation.addEventListener("navigatesuccess", place);
  window.addEventListener("popstate", place);
  place();
})();
