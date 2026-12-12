(() => {
  if (globalThis.vclYouTubeLaterCards) return;
  globalThis.vclYouTubeLaterCards = true;
  document.querySelectorAll(".vcl-later-card-button, .vcl-later-card-feedback").forEach(node => node.remove());
  const thumbnails = "ytd-thumbnail a#thumbnail[href], yt-lockup-view-model a[class*='__content-image'][href], yt-lockup-view-model a[href]:has(yt-thumbnail-view-model)";
  const cardSelector = "ytd-video-renderer, ytd-rich-grid-media, ytd-grid-video-renderer, ytd-compact-video-renderer, yt-lockup-view-model";
  const cacheKey = "vclLaterLibrary:youtube";
  const records = new Map();
  const operations = new Set();
  let saved = new Set();
  let feedbackTimer;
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

  function update(record) {
    const {button, label, anchor, host} = record;
    const video = videoAt(anchor);
    const box = anchor.getBoundingClientRect();
    const parent = host.getBoundingClientRect();
    button.hidden = !video || box.width <= 0 || box.height <= 0;
    if (button.hidden) return;
    button.style.setProperty("--vcl-card-top", `${box.top - parent.top - host.clientTop + host.scrollTop + 6}px`);
    button.style.setProperty("--vcl-card-right", `${box.right - parent.left - host.clientLeft + host.scrollLeft - 6}px`);
    const added = saved.has(video.key);
    const busy = operations.has(video.key);
    const text = added ? "已添加" : busy ? "正在添加…" : "添加至稍后再看";
    label.textContent = text;
    button.title = added ? "已在稍后再看" : text;
    button.setAttribute("aria-label", button.title);
    button.setAttribute("aria-busy", String(busy));
    button.setAttribute("aria-disabled", String(added || busy));
    button.dataset.saved = String(added);
  }

  function updateVideo(id) {
    for (const record of records.values()) if (videoAt(record.anchor)?.key === id) update(record);
  }

  async function add(event, anchor) {
    if (!event.isTrusted) return;
    event.preventDefault();
    event.stopPropagation();
    const video = videoAt(anchor);
    if (!video || saved.has(video.key) || operations.has(video.key)) return;
    operations.add(video.key);
    updateVideo(video.key);
    try {
      const card = anchor.closest(cardSelector);
      const title = card?.querySelector("#video-title, h3 a, [class*='__title']")?.textContent;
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
  });

  function attach(anchor) {
    const host = anchor.parentElement;
    if (!host || !anchor.closest(cardSelector) || records.has(anchor) || !videoAt(anchor)) return;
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
    button.addEventListener("click", event => void add(event, anchor), {capture: true});
    host.classList.add("vcl-later-card-host");
    if (getComputedStyle(host).position === "static") host.classList.add("vcl-later-thumbnail");
    anchor.after(button);
    const record = {anchor, host, button, label};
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
  });
  function updateSaved(state) {
    saved = new Set(state?.items?.map(row => row.id));
    for (const record of records.values()) update(record);
  }
  chrome.storage.local.get(cacheKey).then(result => updateSaved(result[cacheKey])).catch(() => {});
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[cacheKey]) updateSaved(changes[cacheKey].newValue);
  });
  scan(document);
  observer.observe(document.body, {childList: true, subtree: true, attributes: true, attributeFilter: ["href"]});
})();
