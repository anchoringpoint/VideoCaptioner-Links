(() => {
  const marker = "data-vcl-youtube-wl-playback";
  const panelSelector = "ytd-playlist-panel-renderer:not([hidden])";
  const statusClass = "vcl-youtube-wl-subtitle";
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
      return {row, url: vclVideoPage(link?.href)?.url};
    });
  }

  function render() {
    frame = undefined;
    for (const {row, url} of playlistRows()) {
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
    document.documentElement.removeAttribute(marker);
    for (const badge of document.querySelectorAll(`.${statusClass}`)) badge.remove();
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
    if (!watching || area !== "local" || !(changes.watchLaterQueue || changes.subtitleCacheChangedAt || changes.transcriptionLanguage)) return;
    cacheKey = undefined;
    refresh();
  });
  document.addEventListener("yt-navigate-finish", navigate);
  document.addEventListener("visibilitychange", () => { if (watching) refresh(); });
  navigate();
})();
