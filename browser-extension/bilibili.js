const API = "https://api.bilibili.com";
importScripts("video-page.js", "subtitle-cache.js", "transcription.js");

async function readJson(url, credentials = "omit", cache = "default") {
  const response = await fetch(url, {
    credentials,
    cache,
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error("B 站暂时无法提供视频数据。");
  return response.json();
}

async function apiData(path, query, credentials) {
  const url = new URL(path, API);
  url.search = new URLSearchParams(query);
  const result = await readJson(url, credentials);
  if (result.code !== 0 || !result.data) throw new Error("B 站暂时无法提供视频资料。");
  return result.data;
}

function subtitleUrl(value) {
  if (!value) return null;
  try {
    const url = new URL(value, "https://www.bilibili.com");
    if (url.protocol === "https:" && !url.username && !url.password
        && url.hostname.endsWith(".hdslb.com")) {
      return url;
    }
  } catch {
    // Some videos have an empty or malformed subtitle address.
  }
  return null;
}

function pickSubtitle(tracks) {
  const available = (Array.isArray(tracks) ? tracks : []).filter(track => subtitleUrl(track?.subtitle_url));
  return available.find(track => /^zh(?:-|$)/i.test(track.lan) && !track.ai_type)
    ?? available.find(track => /^(?:ai-)?zh(?:-|$)/i.test(track.lan))
    ?? available[0];
}

async function bilibiliPart(pageUrl) {
  const match = /^\/video\/(BV[0-9A-Za-z]+|av[0-9]+)\/?$/.exec(pageUrl.pathname);
  if (!match || pageUrl.origin !== "https://www.bilibili.com") {
    throw new Error("请在 B 站视频播放页使用。");
  }

  const id = match[1];
  const query = id.startsWith("BV") ? {bvid: id} : {aid: id.slice(2)};
  const video = await apiData("/x/web-interface/view", query);
  const pageNumber = Number(pageUrl.searchParams.get("p") || 1);
  const part = video.pages?.find(page => page.page === pageNumber);
  const cid = part?.cid ?? (pageNumber === 1 ? video.cid : undefined);
  if (!cid) throw new Error("未找到当前分 P，请确认视频链接。");

  const partTitle = video.pages?.length > 1 && part?.part;
  const title = partTitle ? `${video.title} · P${pageNumber} ${partTitle}` : video.title;
  const suffix = pageNumber > 1 ? `?p=${pageNumber}` : "";
  const ids = [id, video.bvid, video.aid && `av${video.aid}`];
  const cacheKeys = [...new Set(ids.filter(value => /^(?:BV[0-9A-Za-z]+|av[1-9]\d*)$/.test(value ?? ""))
    .map(value => `https://www.bilibili.com/video/${value}/${suffix}`))];
  return {query, cid, title, description: video.desc, video, pageNumber, cacheKeys};
}

async function bilibiliAudio(part) {
  const {query, cid, title, description} = part;
  const playback = await apiData("/x/player/playurl", {...query, cid, fnval: 16, qn: 16}, "include");
  const tracks = (Array.isArray(playback.dash?.audio) ? playback.dash.audio : [])
    .filter(track => (track.mimeType ?? track.mime_type) === "audio/mp4" || /^mp4a\./.test(track.codecs ?? ""))
    .sort((a, b) => b.bandwidth - a.bandwidth);
  const urls = [];
  for (const track of tracks) {
    const mirrors = track.backupUrl ?? track.backup_url;
    for (const value of [track.baseUrl ?? track.base_url, ...(Array.isArray(mirrors) ? mirrors : [])]) {
      if (typeof value !== "string") continue;
      try {
        const url = new URL(value, API);
        if (url.protocol === "https:" && !url.username && !url.password && (
          url.hostname.endsWith(".bilivideo.com") || url.hostname.endsWith(".bilivideo.cn")
          || url.hostname === "upos-hz-mirrorakam.akamaized.net"
        )) urls.push(url.href);
      } catch {
        // Ignore unusable mirrors.
      }
    }
    if (urls.length) break;
  }
  if (!urls.length) throw new Error("B 站未提供可下载的音轨，请确认视频在站内可播放。");
  return {urls: [...new Set(urls)], title, description, type: "audio/mp4"};
}

async function readBilibiliSubtitles({query, cid, title, description, video, pageNumber}) {
  // The public view data describes the first part. Other parts need their own track list.
  let track = pageNumber === 1 ? pickSubtitle(video.subtitle?.list) : undefined;
  if (!track) {
    const player = await apiData("/x/player/wbi/v2", {...query, cid}, "include");
    track = pickSubtitle(player.subtitle?.subtitles);
    if (!track) {
      throw new Error(player.need_login_subtitle
        ? "B 站要求登录后才能读取部分字幕。请登录后重试。"
        : "当前视频没有可用的站内字幕。");
    }
  }

  const subtitles = await readJson(subtitleUrl(track.subtitle_url));
  const lines = Array.isArray(subtitles.body) ? subtitles.body : [];
  const transcript = lines.map(line => typeof line?.content === "string" ? line.content.trim() : "")
    .filter(Boolean).join("\n");
  if (!transcript) throw new Error("当前字幕轨没有可复制的文本。");
  return {title, description, transcript};
}

async function readWatchLater() {
  const data = await readJson(new URL("/x/v2/history/toview/web?jsonp=jsonp", API), "include", "no-store");
  if (data.code === -101) throw new Error("请先在 B 站登录，再同步「稍后再看」。");
  if (data.code !== 0 || !data.data) throw new Error("暂时无法读取 B 站「稍后再看」，请稍后重试。");
  const {list, count} = data.data;
  if (!Array.isArray(list) && !(list == null && count === 0)) {
    throw new Error("B 站未返回有效的「稍后再看」列表，请稍后重试。");
  }
  const entries = new Map();
  for (const item of list ?? []) {
    const ids = [item.bvid, `av${item.aid}`].filter(id => /^(?:BV[0-9A-Za-z]+|av[1-9]\d*)$/.test(id ?? ""));
    if (!ids.length) continue;
    let pages = Array.isArray(item.pages) ? item.pages : [];
    const partCount = Number(item.videos);
    if (Number.isSafeInteger(partCount) && partCount > pages.length) {
      const known = new Map(pages.map(part => [Number(part.page), part]));
      pages = Array.from({length: partCount}, (_, index) => known.get(index + 1) ?? {page: index + 1});
    }
    if (!pages.length) pages = [{page: 1}];
    for (const part of pages) {
      const number = Number(part.page);
      if (!Number.isSafeInteger(number) || number < 1) continue;
      const urls = ids.map(id => `https://www.bilibili.com/video/${id}/${number > 1 ? `?p=${number}` : ""}`);
      const [url] = urls;
      const title = typeof item.title === "string" && item.title ? item.title : ids[0];
      entries.set(url, {
        url, urls,
        title: pages.length > 1 ? `${title} · P${number} ${part.part || ""}`.trim() : title,
        duration: part.duration || (pages.length === 1 && item.duration) || 0,
      });
    }
  }
  return [...entries.values()];
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.type !== "videocaptioner:read-bilibili") return false;
  // Use Chrome's sender URL, never a fetch URL supplied by page content.
  if (!sender.url || sender.frameId !== 0) return false;
  const page = vclVideoPage(sender.url);
  if (page?.site !== "bilibili") return false;
  bilibiliPart(new URL(page.url)).then(readBilibiliSubtitles).then(
    video => reply({video}),
    error => reply({error: error.name === "Error" ? error.message : "读取 B 站字幕超时或失败。"}),
  );
  return true;
});
