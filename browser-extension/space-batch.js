(() => {
  if (location.hostname !== "space.bilibili.com") return;
  const root = vclBatchElement("div");
  root.id = "vcl-space-batch";
  const toggle = vclBatchElement("button", "批量选片成组");
  toggle.setAttribute("aria-expanded", "false");
  const controls = vclBatchElement("div");
  controls.className = "vcl-space-controls";
  const selectAll = vclBatchElement("button", "全选本页");
  const missing = vclBatchElement("button", "仅选未缓存");
  const create = vclBatchElement("button");
  const message = vclBatchElement("span");
  message.setAttribute("role", "status");
  controls.append(selectAll, missing, create, message);
  const groupCard = vclBatchElement("section");
  groupCard.className = "vcl-batch-card";
  groupCard.hidden = true;
  const badges = vclBatchElement("div");
  root.append(toggle, controls, groupCard, badges);
  let uid;
  let selected = new Map();
  let cards = new Map();
  let states = {};
  let enabled = false;
  let busy = false;
  let queued = false;
  let generation = 0;
  let signature = "";
  const gray = {ready: "已缓存", processing: "处理中"};

  function session(read) {
    try {
      const key = `vcl-batch-selection:${uid}`;
      if (read) return new Map(JSON.parse(sessionStorage.getItem(key) || "[]"));
      sessionStorage.setItem(key, JSON.stringify([...selected]));
    } catch {
      if (read) return new Map();
    }
  }

  function refreshButtons() {
    create.textContent = `创建聚合组并开始（已选 ${selected.size} 个）`;
    create.disabled = busy || !selected.size;
    const order = new Map([...selected.keys()].map((id, index) => [id, index + 1]));
    for (const [id, {input, caption}] of cards) {
      input.checked = order.has(id);
      const status = gray[states[id]?.state] || "未提取";
      caption.textContent = order.has(id) ? `${order.get(id)} · ${status}` : status;
    }
  }

  function add(item) {
    if (selected.has(item.bvid)) return true;
    if (selected.size >= VCL_BATCH_LIMIT) {
      message.textContent = "一组最多 200 个视频。";
      return false;
    }
    selected.set(item.bvid, item);
    return true;
  }

  function visibleCards() {
    const found = new Map();
    const links = document.querySelectorAll('main a[href*="/video/BV"], #app a[href*="/video/BV"], #page-index a[href*="/video/BV"]');
    for (const link of links) {
      const video = vclVideoPage(link.href);
      const bvid = video?.url.match(/\/video\/(BV[\da-z]+)\//i)?.[1];
      if (!bvid || found.has(bvid)) continue;
      const node = link.closest(".bili-video-card, .video-card, .small-item, .bili-cover-card, .video-list-item") || link;
      const rect = node.getBoundingClientRect();
      if (rect.width < 80 || rect.height < 56) continue;
      const title = node.querySelector(".bili-video-card__title, .bili-video-card__info--tit, .title, [title]");
      const duration = node.querySelector(".duration, .bili-video-card__stats__duration, .bili-cover-card__stats__duration");
      found.set(bvid, {node, item: {bvid, title: title?.getAttribute("title") || title?.textContent.trim()
        || link.title || node.querySelector("img")?.alt || bvid, duration: duration?.textContent.trim() || ""}});
    }
    return found;
  }

  async function state() {
    const id = ++generation;
    const next = await vclBatchRequest("state", {bvids: [...cards.keys()]});
    if (id !== generation) return;
    states = next.states || {};
    refreshButtons();
  }

  function layout() {
    queued = false;
    const current = vclSpaceUid(location.href);
    if (uid !== current) {
      uid = current;
      selected = uid ? session(true) : new Map();
      enabled = location.hash === "#vcl-batch" || selected.size > 0;
      refreshGroup();
    }
    const found = uid ? visibleCards() : new Map();
    root.hidden = !uid || !found.size;
    controls.hidden = !enabled;
    toggle.setAttribute("aria-expanded", String(enabled));
    if (found.size) {
      const first = found.values().next().value.node.getBoundingClientRect();
      toggle.style.left = `${Math.max(12, first.left)}px`;
      toggle.style.top = `${Math.max(70, first.top - 35)}px`;
    }
    for (const [id, card] of cards) {
      if (!enabled || !found.has(id)) {
        card.label.remove();
        cards.delete(id);
      }
    }
    if (enabled) for (const [id, data] of found) {
      if (!cards.has(id)) {
        const label = vclBatchElement("label");
        const input = vclBatchElement("input");
        input.type = "checkbox";
        const caption = vclBatchElement("span");
        label.append(input, caption);
        badges.append(label);
        cards.set(id, {label, input, caption});
        input.onchange = () => {
          if (input.checked) add(cards.get(id).item);
          else selected.delete(id);
          session(false);
          refreshButtons();
        };
      }
      const card = cards.get(id);
      card.item = data.item;
      card.input.setAttribute("aria-label", `选择 ${data.item.title}`);
      const rect = data.node.getBoundingClientRect();
      card.label.hidden = rect.top < 62 || rect.top >= innerHeight || rect.right <= 0;
      card.label.style.left = `${rect.left + 5}px`;
      card.label.style.top = `${rect.top + 5}px`;
    }
    const next = `${uid}:${[...cards.keys()].join(",")}`;
    if (next !== signature) {
      signature = next;
      void state().catch(() => {});
    }
    refreshButtons();
  }

  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(layout);
  }

  toggle.onclick = () => { enabled = !enabled; schedule(); };
  selectAll.onclick = () => {
    for (const {item} of cards.values()) if (!add(item)) break;
    session(false);
    refreshButtons();
  };
  missing.onclick = async () => {
    try {
      await state();
      for (const {item} of cards.values()) {
        if (states[item.bvid]?.state === "ready") selected.delete(item.bvid);
        else if (!add(item)) break;
      }
      session(false);
      refreshButtons();
    } catch (error) { message.textContent = error.message; }
  };
  create.onclick = async () => {
    if (busy || !selected.size) return;
    const current = uid;
    busy = true;
    refreshButtons();
    try {
      const upName = document.querySelector("#h-name, .upinfo__username, .up-info__name, .nickname")?.textContent.trim()
        || document.title.split(/的个人空间|的主页/)[0];
      await vclBatchRequest("create", {items: [...selected.values()], upName});
      if (uid === current) {
        selected.clear();
        session(false);
        message.textContent = "已创建，后台开始备字幕。";
      }
    } catch (error) { message.textContent = error.message; }
    finally { busy = false; refreshButtons(); }
  };
  new MutationObserver(records => {
    if (records.some(record => !root.contains(record.target))) schedule();
  }).observe(document.body, {childList: true, subtree: true});
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && (changes.watchLaterQueue || changes.batchGroups || changes.subtitleCacheChangedAt)) {
      void state().catch(() => {});
    }
  });
  for (const event of ["resize", "scroll", "popstate", "hashchange"]) window.addEventListener(event, schedule, {passive: true});
  window.navigation?.addEventListener("currententrychange", schedule);
  document.body.append(root);
  const refreshGroup = vclMountBatchCard(groupCard);
  layout();
})();
