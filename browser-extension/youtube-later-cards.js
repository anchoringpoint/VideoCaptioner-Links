(() => {
  if (globalThis.vclYouTubeLaterCards) return;
  globalThis.vclYouTubeLaterCards = true;
  document.querySelectorAll(".vcl-later-card-button, .vcl-later-card-feedback, .vcl-later-current-button").forEach(node => node.remove());
  const thumbnails = "ytd-thumbnail a#thumbnail[href], yt-lockup-view-model a[class*='__content-image'][href], yt-lockup-view-model a[href]:has(yt-thumbnail-view-model)";
  const cardSelector = "ytd-video-renderer, ytd-rich-grid-media, ytd-grid-video-renderer, ytd-compact-video-renderer, yt-lockup-view-model";
  const previewSelector = "ytd-video-preview, ytd-inline-player-renderer, #inline-preview-player, .ytp-inline-preview-controls";
  const cacheKey = "vclLaterLibrary:youtube";
  const records = new Map();
  const operations = new Set();
  let saved = new Set();
  let feedbackTimer;
  let hovered;
  let pointer;
  let frame;
  const feedback = document.createElement("div");
  feedback.className = "vcl-later-card-feedback";
  feedback.setAttribute("role", "status");
  feedback.hidden = true;
  document.body.append(feedback);

  function videoAt(anchor) {
    const video = vclVideoPage(anchor.href);
    return video?.site === "youtube" ? video : null;
  }

  function showFeedback(message) {
    clearTimeout(feedbackTimer);
    feedback.textContent = message;
    feedback.hidden = false;
    feedbackTimer = setTimeout(() => { feedback.hidden = true; }, 4500);
  }

  function updateButton({button, label}, video) {
    const added = saved.has(video.key);
    const busy = operations.has(video.key);
    const text = added ? "已添加" : busy ? "正在添加…" : "添加至稍后再看";
    if (label.textContent !== text) label.textContent = text;
    button.title = added ? "已在稍后再看" : text;
    button.setAttribute("aria-label", button.title);
    button.setAttribute("aria-busy", String(busy));
    button.setAttribute("aria-disabled", String(added || busy));
    button.dataset.saved = String(added);
  }

  function update(record) {
    const {button, anchor, host, card} = record;
    const box = anchor.getBoundingClientRect();
    const parent = host.getBoundingClientRect();
    const video = videoAt(anchor);
    button.hidden = !video || box.width <= 0 || box.height <= 0;
    if (button.hidden) return;
    const cardBox = card.getBoundingClientRect();
    record.bounds = {top: box.top - cardBox.top, left: box.left - cardBox.left, width: box.width, height: box.height};
    button.style.setProperty("--vcl-card-top", `${box.top - parent.top - host.clientTop + host.scrollTop + 6}px`);
    button.style.setProperty("--vcl-card-right", `${box.right - parent.left - host.clientLeft + host.scrollLeft - 6}px`);
    updateButton(record, video);
  }

  function updateVideo(id) {
    for (const record of records.values()) if (videoAt(record.anchor)?.key === id) update(record);
    if (hovered?.video.key === id) updateButton(overlay, hovered.video);
    const video = vclVideoPage(location.href);
    if (video?.key === id) updateButton(current, video);
  }

  function cardTitle(card) {
    return card?.querySelector("#video-title, h3 a, [class*='__title']")?.textContent;
  }

  async function add(event, video, title) {
    if (!event.isTrusted) return;
    event.preventDefault();
    event.stopPropagation();
    if (!video || saved.has(video.key) || operations.has(video.key)) return;
    operations.add(video.key);
    updateVideo(video.key);
    try {
      const result = await chrome.runtime.sendMessage({type: "vcl-later", site: "youtube", action: "add-card", url: video.url, title});
      if (!result?.added) throw new Error(result?.requestError || "未收到 YouTube 的确认，请重试。");
      saved.add(video.key);
      showFeedback("已添加至稍后再看。");
    } catch (error) {
      showFeedback(error.message);
    } finally {
      operations.delete(video.key);
      updateVideo(video.key);
    }
  }

  const resize = new ResizeObserver(entries => {
    for (const {target} of entries) {
      const record = records.get(target);
      if (record) update(record);
    }
    if (hovered) scheduleOverlay();
  });

  function makeButton(onClick) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "vcl-later-card-button";
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.8");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(svg.namespaceURI, "path");
    path.setAttribute("d", "M12 2.75a9.25 9.25 0 1 0 0 18.5 9.25 9.25 0 0 0 0-18.5ZM12 6.75v5.5l3.5 2");
    path.setAttribute("stroke-linecap", "round");
    svg.append(path);
    const label = document.createElement("span");
    button.append(svg, label);
    button.addEventListener("click", onClick, {capture: true});
    return {button, label};
  }

  const overlay = makeButton(event => void add(event, hovered?.video, cardTitle(hovered?.record.card)));
  overlay.button.classList.add("vcl-later-card-overlay");
  overlay.button.hidden = true;
  document.body.append(overlay.button);

  const currentButton = document.createElement("button");
  currentButton.type = "button";
  currentButton.className = "vcl-secondary vcl-later-current-button";
  const current = {button: currentButton, label: currentButton};
  currentButton.addEventListener("click", event => {
    const video = vclVideoPage(location.href);
    const watch = currentButton.closest("ytd-watch-flexy");
    const title = watch?.querySelector("ytd-watch-metadata h1")?.textContent;
    void add(event, video, title);
  }, {capture: true});

  function mountCurrentButton() {
    const video = vclVideoPage(location.href);
    if (!video) return currentButton.remove();
    const more = document.querySelector("#vcl-copy-control.vcl-youtube-inline .vcl-toolbar > .vcl-more");
    if (!more) return currentButton.remove();
    if (currentButton.nextElementSibling !== more) more.before(currentButton);
    updateButton(current, video);
  }

  function setHovered(next) {
    if (hovered?.record !== next?.record) {
      hovered?.record.button.classList.remove("vcl-later-card-underlay");
      next?.record.button.classList.add("vcl-later-card-underlay");
    }
    hovered = next;
    overlay.button.hidden = !next;
    if (!next) return;
    const {record, rect, video, preview} = next;
    overlay.button.dataset.compact = String(rect.width < 160);
    overlay.button.style.setProperty("--vcl-card-top", `${Math.round(rect.top + 6)}px`);
    overlay.button.style.setProperty("--vcl-card-right", `${Math.round(rect.right - (preview ? 40 : 6))}px`);
    updateButton(overlay, video);
  }

  function placeOverlay() {
    frame = undefined;
    if (!pointer || !chrome.runtime?.id) return setHovered(null);
    const {x, y} = pointer;
    const stack = document.elementsFromPoint(x, y);
    const onButton = overlay.button.contains(stack[0] ?? null);
    const target = onButton ? stack.find(node => !overlay.button.contains(node)) : stack[0];
    const card = target?.closest(cardSelector);
    const record = records.get(card?.querySelector(thumbnails)) ?? hovered?.record;
    if (!record?.bounds || !record.card.isConnected) return setHovered(null);
    const box = record.card.getBoundingClientRect();
    const {top, left, width, height} = record.bounds;
    const rect = new DOMRect(box.left + left, box.top + top, width, height);
    const preview = target?.closest(previewSelector) || record.card.querySelector(`${previewSelector}, video`);
    const inThumbnail = x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
    if (!box.width || (card !== record.card && (!inThumbnail || !preview))) return setHovered(null);
    const video = videoAt(record.anchor) ?? (hovered?.record === record ? hovered.video : null);
    const previewing = Boolean(preview?.getClientRects().length || onButton && hovered?.record === record && hovered.preview);
    if (video) setHovered({record, rect, video, preview: previewing});
    else setHovered(null);
  }

  function scheduleOverlay() {
    if (!frame) frame = requestAnimationFrame(placeOverlay);
  }

  function attach(anchor) {
    const host = anchor.parentElement;
    const card = anchor.closest(cardSelector);
    if (!host || !card || records.has(anchor) || !videoAt(anchor)) return;
    const {button, label} = makeButton(event => void add(event, videoAt(anchor), cardTitle(card)));
    host.classList.add("vcl-later-card-host");
    if (getComputedStyle(host).position === "static") host.classList.add("vcl-later-thumbnail");
    anchor.after(button);
    const record = {anchor, host, card, button, label};
    records.set(anchor, record);
    resize.observe(anchor);
    update(record);
  }

  function scan(node) {
    if (node.matches?.(thumbnails)) attach(node);
    for (const anchor of node.querySelectorAll?.(thumbnails) ?? []) attach(anchor);
  }

  const observer = new MutationObserver(changes => {
    if (!chrome.runtime?.id) {
      observer.disconnect();
      resize.disconnect();
      return;
    }
    let removed = false;
    for (const change of changes) {
      if (change.type === "attributes") {
        const record = records.get(change.target);
        if (record) update(record);
        else if (change.target.matches(thumbnails)) attach(change.target);
      } else {
        removed ||= change.removedNodes.length > 0;
        for (const node of change.addedNodes) if (node.nodeType === Node.ELEMENT_NODE) scan(node);
      }
    }
    if (removed) for (const [anchor, record] of records) {
      if (anchor.isConnected && record.button.isConnected && anchor.parentElement === record.host) continue;
      resize.unobserve(anchor);
      record.button.remove();
      records.delete(anchor);
      if (anchor.isConnected) attach(anchor);
    }
    if (hovered) scheduleOverlay();
    if (!currentButton.isConnected) mountCurrentButton();
  });
  function updateSaved(state) {
    saved = new Set(state?.items?.map(row => row.id));
    for (const record of records.values()) update(record);
    if (hovered) updateButton(overlay, hovered.video);
    mountCurrentButton();
  }
  document.addEventListener("pointermove", event => {
    if (event.pointerType !== "mouse" || !chrome.runtime?.id) return;
    pointer = {x: event.clientX, y: event.clientY};
    scheduleOverlay();
  }, {capture: true, passive: true});
  const dismiss = () => { pointer = undefined; setHovered(null); };
  document.documentElement.addEventListener("mouseleave", dismiss);
  document.addEventListener("yt-navigate-start", dismiss);
  document.addEventListener("yt-navigate-finish", mountCurrentButton);
  window.addEventListener("popstate", mountCurrentButton);
  document.addEventListener("scroll", scheduleOverlay, {capture: true, passive: true});
  window.addEventListener("resize", scheduleOverlay);
  chrome.storage.local.get(cacheKey).then(result => updateSaved(result[cacheKey])).catch(() => {});
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[cacheKey]) updateSaved(changes[cacheKey].newValue);
  });
  scan(document);
  mountCurrentButton();
  observer.observe(document.body, {childList: true, subtree: true, attributes: true, attributeFilter: ["href"]});
})();
