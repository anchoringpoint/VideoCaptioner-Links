(() => {
  const marker = "data-vcl-youtube-wl-playback";
  const hovering = "data-vcl-youtube-wl-hover";
  const removedRow = "data-vcl-youtube-wl-removed";
  const libraryKey = "vclLaterLibrary:youtube";
  const panelSelector = "ytd-playlist-panel-renderer:not([hidden])";
  const statusClass = "vcl-youtube-wl-subtitle";
  const thumbClass = "vcl-youtube-wl-thumb";
  const removeClass = "vcl-youtube-wl-remove";
  const pendingRemovals = new Set();
  const confirmedRemovals = new Set();
  const feedback = document.createElement("div");
  feedback.className = "vcl-youtube-wl-feedback";
  feedback.setAttribute("role", "status");
  let jobs = new Map();
  let cached = new Set();
  let cacheKey;
  let foreground;
  let watching = false;
  let frame;
  let timer;
  let request;

  function describe(task) {
    if (task.status !== "running") return {
      ready: "字幕已缓存",
      queued: "字幕待处理",
      error: /HTTP 403/i.test(task.message ?? "") ? "音轨下载被拒绝（403）"
        : task.waitingForYouTubeVideo ? "等待播放验证" : "字幕准备失败",
      "model-required": "等待语音模型",
      canceled: "字幕准备已暂停",
    }[task.status] ?? "";
    const state = task.progress;
    const steps = {
      paused: "转录已暂停", cooling: "低占用等待", loading: "加载语音模型",
      decoding: "解码音轨", model: "下载语音模型",
    };
    const label = steps[state?.step] ?? (state?.phase === "capturing" ? "采集播放音频" : state?.phase === "downloading" ? "下载音轨"
      : Number.isFinite(state?.completed) ? "正在转录" : "正在准备字幕");
    const current = state?.completed ?? state?.received;
    return state?.total > 0 && Number.isFinite(current)
      ? `${label} ${Math.min(100, Math.floor(current * 100 / state.total))}%`
      : label;
  }

  function playlistRows() {
    const panel = document.querySelector(panelSelector);
    if (!panel) return [];
    return [...panel.querySelectorAll("ytd-playlist-panel-video-renderer")].map(row => {
      const link = row.closest('a[href*="/watch?"]') ?? row.querySelector('a[href*="/watch?"]');
      const video = vclVideoPage(link?.href);
      return {row, id: video?.key, url: video?.url};
    });
  }

  function showRemovalError(message) {
    if (!watching) return;
    const panel = document.querySelector(panelSelector);
    if (!panel) return;
    feedback.textContent = message;
    if (feedback.parentElement !== panel) panel.prepend(feedback);
  }

  async function removeVideo(entry) {
    const {row, id} = entry;
    if (!watching || pendingRemovals.has(id) || confirmedRemovals.has(id)) return;
    pendingRemovals.add(id);
    row.setAttribute(removedRow, "");
    feedback.remove();
    try {
      const title = row.querySelector("#video-title")?.textContent?.trim();
      const result = await chrome.runtime.sendMessage({type: "vcl-later", site: "youtube",
        action: "remove", ids: [id], playlistTitle: title ?? ""});
      if (!result?.updated) throw new Error(result?.requestError || result?.failures?.[0] || "移除失败，请重试。");
      if (watching) confirmedRemovals.add(id);
    } catch (error) {
      showRemovalError(error.message);
    } finally {
      pendingRemovals.delete(id);
      if (watching) scheduleRender();
    }
  }

  function renderRemove(entry) {
    const {id, row} = entry;
    row.toggleAttribute(removedRow, pendingRemovals.has(id) || confirmedRemovals.has(id));
    const thumb = row.querySelector("ytd-thumbnail, yt-thumbnail-view-model, #thumbnail");
    if (!id || !thumb) return;
    thumb.classList.add(thumbClass);
    let button = thumb.querySelector(`.${removeClass}`);
    if (button?.dataset.videoId === id) return;
    button?.remove();
    button = document.createElement("button");
    button.type = "button";
    button.className = removeClass;
    button.dataset.videoId = id;
    button.textContent = "🗑︎";
    button.title = "从稍后再看移除";
    button.setAttribute("aria-label", button.title);
    button.addEventListener("pointerdown", event => event.stopPropagation());
    button.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      if (event.isTrusted) void removeVideo(entry);
    }, {capture: true});
    thumb.append(button);
  }

  function updateLibrary(library) {
    for (const {id} of library?.items ?? []) confirmedRemovals.delete(id);
    for (const {id, removedAt} of library?.removed ?? []) {
      if (Date.now() - removedAt < 12_000) confirmedRemovals.add(id);
    }
    if (watching) scheduleRender();
  }

  function updateDownloader(event) {
    const panel = document.querySelector(panelSelector);
    const rect = panel?.getBoundingClientRect();
    const {clientX, clientY} = event;
    document.documentElement.toggleAttribute(hovering, Boolean(rect?.width && rect.height
      && clientX >= rect.left && clientX < rect.right && clientY >= rect.top && clientY < rect.bottom));
  }

  function resetDownloader(event) {
    if (!event.relatedTarget) document.documentElement.removeAttribute(hovering);
  }

  function render() {
    frame = undefined;
    for (const entry of playlistRows()) {
      renderRemove(entry);
      const {row, url} = entry;
      const queued = jobs.get(url);
      const current = foreground?.url === url ? foreground : undefined;
      const running = queued?.status === "running" ? queued : current?.status === "running" ? current : undefined;
      const task = running ?? (cached.has(url) || current?.status === "ready" ? {status: "ready"} : queued ?? current);
      const text = task && describe(task);
      let badge = row.querySelector(`.${statusClass}`);
      const metadata = row.querySelector("#meta") ?? row.querySelector("#byline")?.parentElement;
      if (!text || !metadata) {
        badge?.remove();
        continue;
      }
      if (!badge) {
        badge = document.createElement("span");
        badge.className = statusClass;
      }
      if (badge.textContent !== text) badge.textContent = text;
      if (badge.title !== (task.message ?? "")) badge.title = task.message ?? "";
      if (badge.parentElement !== metadata) metadata.append(badge);
    }
  }

  function scheduleRender() {
    if (frame === undefined) frame = requestAnimationFrame(render);
  }

  function refresh() {
    if (!chrome.runtime?.id) {
      stop();
      return;
    }
    if (document.hidden || request) return;
    const urls = [...new Set(playlistRows().map(row => row.url).filter(Boolean))].slice(0, 200);
    if (!urls.length) return;
    const key = urls.join("\n");
    const pending = chrome.runtime.sendMessage({type: "vcl-youtube-playlist-progress", urls, includeCached: key !== cacheKey});
    request = pending;
    void pending.then(result => {
      if (request !== pending || !watching || !Array.isArray(result?.jobs)) return;
      jobs = new Map(result.jobs.map(task => [task.url, task]));
      if (Array.isArray(result.cached)) {
        cached = new Set(result.cached);
        cacheKey = key;
      }
      scheduleRender();
    }).catch(() => {}).finally(() => {
      if (request === pending) request = undefined;
    });
  }

  const observer = new MutationObserver(scheduleRender);

  function stop() {
    watching = false;
    clearInterval(timer);
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    request = foreground = undefined;
    jobs.clear();
    cached.clear();
    cacheKey = undefined;
    observer.disconnect();
    window.removeEventListener("pointermove", updateDownloader, true);
    document.documentElement.removeEventListener("mouseout", resetDownloader);
    document.documentElement.removeAttribute(marker);
    document.documentElement.removeAttribute(hovering);
    confirmedRemovals.clear();
    feedback.remove();
    for (const element of document.querySelectorAll(`.${statusClass}, .${removeClass}`)) element.remove();
    for (const thumb of document.querySelectorAll(`.${thumbClass}`)) thumb.classList.remove(thumbClass);
    for (const row of document.querySelectorAll(`[${removedRow}]`)) row.removeAttribute(removedRow);
  }

  function navigate() {
    if (location.pathname !== "/watch" || new URLSearchParams(location.search).get("list") !== "WL") {
      if (watching) stop();
      return;
    }
    if (!watching) {
      watching = true;
      document.documentElement.setAttribute(marker, "");
      observer.observe(document.body, {childList: true, subtree: true, attributes: true, attributeFilter: ["href"]});
      window.addEventListener("pointermove", updateDownloader, {capture: true, passive: true});
      document.documentElement.addEventListener("mouseout", resetDownloader);
      void chrome.storage.local.get(libraryKey).then(value => { if (watching) updateLibrary(value[libraryKey]); }).catch(() => {});
      timer = setInterval(refresh, 1200);
    }
    if (foreground?.url !== vclVideoPage(location.href)?.url) foreground = undefined;
    refresh();
    scheduleRender();
  }

  chrome.runtime.onMessage.addListener((message, sender) => {
    if (!watching || message?.type !== "vcl-transcription-state"
      || sender.url !== chrome.runtime.getURL("bilibili.js") || message.url !== vclVideoPage(location.href)?.url) return;
    const status = {ready: "ready", error: "error", canceled: "canceled", queued: "queued", "model-needed": "model-required"}[message.phase]
      ?? "running";
    foreground = {url: message.url, status, message: message.message, progress: message};
    if (status === "ready") {
      cacheKey = undefined;
      cached.add(message.url);
    }
    scheduleRender();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (!watching || area !== "local") return;
    if (changes[libraryKey]) updateLibrary(changes[libraryKey].newValue);
    if (!(changes.watchLaterQueue || changes.subtitleCacheChangedAt || changes.transcriptionLanguage)) return;
    cacheKey = undefined;
    refresh();
  });
  document.addEventListener("yt-navigate-finish", navigate);
  document.addEventListener("visibilitychange", () => { if (watching) refresh(); });
  navigate();
})();
