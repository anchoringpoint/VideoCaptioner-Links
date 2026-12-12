(() => {
  if (globalThis.vclYouTubeWatchLaterActive) return;
  globalThis.vclYouTubeWatchLaterActive = true;
  const listUrl = "https://www.youtube.com/playlist?list=WL";
  const timeout = 9000;
  const cacheMs = 90_000;
  const pinKey = "vclYouTubeWatchLaterPins";
  const videoId = /^[\w-]{11}$/;
  const valid = id => typeof id === "string" && videoId.test(id);
  const text = item => item?.simpleText ?? item?.runs?.map(run => run.text).join("") ?? "";
  const entryLink = id => `https://www.youtube.com/watch?v=${id}&list=WL`;

  document.getElementById("vcl-yt-later-button")?.remove();
  document.getElementById("vcl-yt-later-panel")?.remove();
  const element = (tag, content) => {
    const node = document.createElement(tag);
    if (content) node.textContent = content;
    return node;
  };
  const button = label => Object.assign(element("button", label), {type: "button"});
  const link = (label, href) => Object.assign(element("a", label), {href});
  const opener = button("稍后再看");
  opener.id = "vcl-yt-later-button";
  opener.setAttribute("aria-controls", "vcl-yt-later-panel");
  opener.setAttribute("aria-expanded", "false");
  opener.setAttribute("aria-haspopup", "dialog");
  const panel = element("section");
  panel.id = "vcl-yt-later-panel";
  panel.setAttribute("popover", "auto");
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "YouTube 稍后再看");
  const search = Object.assign(element("input"), {type: "search", placeholder: "搜索标题或频道，-排除，* 和 ? 通配"});
  search.setAttribute("aria-label", "搜索稍后再看");
  search.maxLength = 160;
  const count = element("span");
  const searchRow = element("div");
  searchRow.className = "vcl-yt-later-search";
  searchRow.append(search, count);
  const notice = element("p");
  notice.setAttribute("role", "status");
  const results = element("ul");
  const sort = element("select");
  sort.setAttribute("aria-label", "视频排序");
  for (const [name, value] of [["原列表顺序", "native"], ["短视频在前", "short"], ["长视频在前", "long"], ["观看进度", "progress"]]) {
    sort.add(new Option(name, value));
  }
  const refresh = button("刷新");
  const official = link("打开原生列表", listUrl);
  const footer = element("footer");
  footer.append(sort, refresh, official);
  panel.append(searchRow, notice, results, footer);
  document.body.append(panel);

  let entries = [];
  let pins = new Set();
  let receivedAt = 0;
  let attemptedAt = -Infinity;
  let hasMore = false;
  let loaded = false;
  let error = "";
  let request;

  function durationSeconds(value) {
    if (!/^\d+(?::\d{2}){1,2}$/.test(value)) return undefined;
    return value.split(":").reduce((seconds, part) => seconds * 60 + Number(part), 0);
  }

  function progressPercent(value) {
    const percent = Number.parseFloat(value);
    return Number.isFinite(percent) ? Math.min(100, Math.max(0, Math.round(percent))) : 0;
  }

  function savedPage(html) {
    const marker = /(?:var\s+ytInitialData|window\["ytInitialData"\])\s*=\s*/.exec(html);
    if (!marker) return null;
    const start = marker.index + marker[0].length;
    const end = html.indexOf("</script>", start);
    if (end < 0) return null;
    const data = JSON.parse(html.slice(start, end).trim().replace(/;$/, ""));
    const pending = [data.contents];
    while (pending.length) {
      const node = pending.pop();
      if (!node || typeof node !== "object") continue;
      const items = node.playlistVideoListRenderer?.contents;
      if (!Array.isArray(items)) {
        pending.push(...Object.values(node));
        continue;
      }
      const videos = items.flatMap(({playlistVideoRenderer: item}) => {
        if (!valid(item?.videoId) || !text(item.title)) return [];
        const duration = text(item.lengthText);
        const progress = item.thumbnailOverlays?.find(overlay => overlay.thumbnailOverlayResumePlaybackRenderer)
          ?.thumbnailOverlayResumePlaybackRenderer.percentDurationWatched;
        return [{id: item.videoId, title: text(item.title), channel: text(item.shortBylineText), duration,
          seconds: durationSeconds(duration), progress: progressPercent(progress)}];
      });
      if (items.length && !videos.length) return null;
      return {videos, more: items.some(item => item.continuationItemRenderer)};
    }
    return null;
  }

  function onNativeList() {
    return location.pathname === "/playlist" && new URLSearchParams(location.search).get("list") === "WL";
  }

  function nativeVideos() {
    if (!onNativeList()) return [];
    return [...document.querySelectorAll("ytd-playlist-video-list-renderer ytd-playlist-video-renderer")].flatMap(row => {
      const title = row.querySelector("a#video-title[href]");
      const id = title ? new URL(title.href).searchParams.get("v") : null;
      if (!valid(id)) return [];
      const duration = row.querySelector("ytd-thumbnail-overlay-time-status-renderer")?.textContent.trim() ?? "";
      const channel = row.querySelector("ytd-channel-name")?.textContent.trim() ?? "";
      const progress = row.querySelector("ytd-thumbnail-overlay-resume-playback-renderer #progress")?.style.width;
      return [{id, title: title.textContent.trim(), channel, duration, seconds: durationSeconds(duration), progress: progressPercent(progress)}];
    });
  }

  function filtered() {
    const terms = search.value.trim().split(/\s+/).filter(Boolean).slice(0, 12).map(word => {
      const exclude = word.startsWith("-") && word.length > 1;
      const term = exclude ? word.slice(1) : word;
      const patterns = term.split("*").filter(Boolean).map(part => new RegExp([...part].map(char => char === "?" ? "."
        : char.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")).join(""), "iu"));
      return {exclude, patterns};
    });
    const matches = (value, patterns) => {
      for (const pattern of patterns) {
        const match = pattern.exec(value);
        if (!match) return false;
        value = value.slice(match.index + match[0].length);
      }
      return true;
    };
    return entries.filter(row => terms.every(term => matches(`${row.title} ${row.channel}`, term.patterns) !== term.exclude))
      .sort((a, b) => Number(pins.has(b.id)) - Number(pins.has(a.id))
        || (sort.value === "short" ? (a.seconds ?? Infinity) - (b.seconds ?? Infinity)
          : sort.value === "long" ? (b.seconds ?? 0) - (a.seconds ?? 0)
            : sort.value === "progress" ? b.progress - a.progress : 0));
  }

  function rowElement(row) {
    const item = element("li");
    const image = link("", entryLink(row.id));
    image.tabIndex = -1;
    image.setAttribute("aria-hidden", "true");
    const thumbnail = Object.assign(element("img"), {alt: "", loading: "lazy",
      src: `https://i.ytimg.com/vi/${row.id}/mqdefault.jpg`});
    image.append(thumbnail);
    if (row.duration) image.append(element("time", row.duration));
    const content = element("div");
    const title = link(row.title, entryLink(row.id));
    title.title = row.title;
    const detail = element("small", [row.channel, row.progress ? `已看 ${row.progress}%` : ""].filter(Boolean).join(" · "));
    content.append(title, detail);
    const pinned = pins.has(row.id);
    const pin = button(pinned ? "取消置顶" : "置顶");
    pin.setAttribute("aria-pressed", String(pinned));
    pin.addEventListener("click", async event => {
      if (!event.isTrusted) return;
      const stored = await chrome.storage.local.get(pinKey);
      const next = new Set(stored[pinKey] ?? []);
      if (!next.delete(row.id)) next.add(row.id);
      await chrome.storage.local.set({[pinKey]: [...next]});
      pins = next;
      render();
      results.querySelector(`button[data-video="${row.id}"]`)?.focus();
    });
    pin.dataset.video = row.id;
    item.append(image, content, pin);
    return item;
  }

  function render() {
    const visible = filtered();
    count.textContent = loaded ? `${visible.length}${search.value.trim() ? ` / ${entries.length}` : ""}` : "";
    notice.textContent = error || (request ? "正在读取稍后再看…" : !loaded ? "" : !visible.length
      ? entries.length ? "没有匹配的视频。" : "稍后再看暂无视频。"
      : hasMore ? "已显示载入的项目。可在原生列表继续加载。" : "");
    notice.hidden = !notice.textContent;
    results.replaceChildren(...visible.map(rowElement));
  }

  function replace(videos, more) {
    entries = [...new Map(videos.map(video => [video.id, video])).values()];
    hasMore = more;
    loaded = true;
    error = "";
  }

  function load(force) {
    const native = nativeVideos();
    if (native.length) {
      replace(native, Boolean(document.querySelector("ytd-playlist-video-list-renderer ytd-continuation-item-renderer")));
      render();
      return;
    }
    const now = Date.now();
    if (request || now - attemptedAt < (force ? 3000 : 15_000) || !force && now - receivedAt < cacheMs) return;
    attemptedAt = now;
    refresh.disabled = true;
    error = "";
    request = (async () => {
      const response = await fetch(listUrl, {credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(timeout)});
      const url = new URL(response.url);
      if (!response.ok || url.origin !== location.origin || url.pathname !== "/playlist" || url.searchParams.get("list") !== "WL") {
        throw new Error();
      }
      const page = savedPage(await response.text());
      if (!page) throw new Error();
      replace(page.videos, page.more);
      receivedAt = Date.now();
    })().catch(() => {
      error = loaded ? "本次读取失败，仍显示上次读取的列表。" : "暂时无法读取。请打开原生列表确认登录状态。";
    }).finally(() => {
      request = undefined;
      refresh.disabled = false;
      render();
    });
    render();
  }

  function open() {
    if (!panel.matches(":popover-open")) panel.showPopover();
    search.focus();
    load(false);
  }

  function mount() {
    if (!chrome.runtime?.id) return;
    const header = document.querySelector("ytd-masthead #end");
    if (header && opener.parentElement !== header) header.prepend(opener);
    if (location.hash === "#vcl-watch-later" && onNativeList()) {
      const url = new URL(location.href);
      url.hash = "";
      history.replaceState(history.state, "", url);
      open();
    }
  }

  opener.addEventListener("click", () => panel.matches(":popover-open") ? panel.hidePopover() : open());
  panel.addEventListener("toggle", () => opener.setAttribute("aria-expanded", String(panel.matches(":popover-open"))));
  search.addEventListener("input", render);
  sort.addEventListener("change", render);
  refresh.addEventListener("click", () => load(true));
  document.addEventListener("yt-navigate-finish", () => {
    if (panel.matches(":popover-open")) panel.hidePopover();
    mount();
  });
  new MutationObserver(() => { if (!opener.isConnected) mount(); }).observe(document.body, {childList: true, subtree: true});
  chrome.storage.local.get(pinKey).then(settings => { pins = new Set(settings[pinKey] ?? []); render(); }).catch(() => {});
  mount();
})();
