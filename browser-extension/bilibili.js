const API = "https://api.bilibili.com";
importScripts("video-page.js", "watch-later-data.js", "watch-later-platforms.js", "watch-later-library.js", "local-files.js", "subtitle-cache.js", "local-update.js", "model-queue.js",
  "ai-platforms.js", "ai-launch.js", "collection-data.js", "collection-source.js", "batch-group.js", "batch-background.js", "youtube-background-media.js", "transcription.js", "youtube-controls.js");

const localUpdateAlarm = "vcl-local-update";

async function watchForLocalUpdates() {
  if (!await chrome.alarms.get(localUpdateAlarm)) {
    await chrome.alarms.create(localUpdateAlarm, {periodInMinutes: 1});
  }
  await vclCheckInstalledUpdate();
}

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === localUpdateAlarm) void vclCheckInstalledUpdate();
});
chrome.runtime.onStartup.addListener(() => { void watchForLocalUpdates(); });
chrome.runtime.onInstalled.addListener(() => { void watchForLocalUpdates(); });

async function readJson(url, credentials = "omit", cache = "default", signal) {
  const timeout = AbortSignal.timeout(8000);
  const response = await fetch(url, {
    credentials,
    cache,
    redirect: "error",
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!response.ok) throw new Error(`B 站接口返回 HTTP ${response.status}。`);
  return response.json();
}

async function apiData(path, query, credentials, signal) {
  const url = new URL(path, API);
  url.search = new URLSearchParams(query);
  const result = await readBilibiliApi(url, credentials ?? "omit", "default", signal);
  if (result.code !== 0 || !result.data) {
    const code = Number.isInteger(result.code) ? `（代码 ${result.code}）` : "";
    throw new Error(`B 站未返回所需数据${code}。`);
  }
  return result.data;
}

function subtitleUrl(value) {
  if (!value) return null;
  try {
    const url = new URL(value, "https://www.bilibili.com");
    if (url.protocol === "http:") url.protocol = "https:";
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

function bilibiliRequestProblem(error) {
  if (error.name === "TimeoutError") return "请求超时。";
  if (isBilibiliConnectionFailure(error)) return "连接失败，请检查网络后重试。";
  return error.message || "请求失败。";
}

function isBilibiliConnectionFailure(error) {
  return error.name === "TimeoutError"
    || (error.name === "TypeError" && /failed to fetch|networkerror|load failed/i.test(error.message));
}

async function bilibiliPart(pageUrl, signal, listEntry) {
  const match = /^\/video\/(BV[0-9A-Za-z]+|av[0-9]+)\/?$/.exec(pageUrl.pathname);
  if (!match || pageUrl.origin !== "https://www.bilibili.com") {
    throw new Error("请在 B 站视频播放页使用。");
  }

  const id = match[1];
  const query = id.startsWith("BV") ? {bvid: id} : {aid: id.slice(2)};
  const pageNumber = Number(pageUrl.searchParams.get("p") || 1);
  signal?.throwIfAborted();
  if (listEntry?.url === pageUrl.href && Number.isSafeInteger(listEntry.cid) && listEntry.cid > 0) {
    return {query, cid: listEntry.cid, title: listEntry.title, author: listEntry.author,
      description: listEntry.description, video: {}, pageNumber, cacheKeys: listEntry.urls ?? [pageUrl.href]};
  }
  const video = await apiData("/x/web-interface/view", query, undefined, signal).catch(async () => {
    signal?.throwIfAborted();
    const pages = await apiData("/x/player/pagelist", query, undefined, signal);
    return {pages, title: pages[0]?.part};
  });
  const part = video.pages?.find(page => page.page === pageNumber);
  const cid = part?.cid ?? (pageNumber === 1 ? video.cid : undefined);
  if (!cid) throw new Error("未找到当前分 P，请确认视频链接。");

  const partTitle = video.pages?.length > 1 && part?.part;
  const title = partTitle ? `${video.title} · P${pageNumber} ${partTitle}` : video.title;
  const suffix = pageNumber > 1 ? `?p=${pageNumber}` : "";
  const ids = [id, video.bvid, video.aid && `av${video.aid}`];
  const cacheKeys = [...new Set(ids.filter(value => /^(?:BV[0-9A-Za-z]+|av[1-9]\d*)$/.test(value ?? ""))
    .map(value => `https://www.bilibili.com/video/${value}/${suffix}`))];
  return {query, cid, title, author: video.owner?.name, description: video.desc, video, pageNumber, cacheKeys};
}

async function bilibiliAudio(part, lowUsage = false) {
  const {query, cid, title, author, description} = part;
  const playback = await apiData("/x/player/playurl", {...query, cid, fnval: 16, qn: 16}, "include");
  const tracks = (Array.isArray(playback.dash?.audio) ? playback.dash.audio : [])
    .filter(track => (track?.mimeType ?? track?.mime_type) === "audio/mp4" || /^mp4a\./.test(track?.codecs ?? ""))
    .sort((a, b) => lowUsage
      ? (Number(a.bandwidth) || Infinity) - (Number(b.bandwidth) || Infinity)
      : b.bandwidth - a.bandwidth);
  const urls = [];
  for (const track of tracks.slice(0, 4)) {
    const mirrors = track.backupUrl ?? track.backup_url;
    for (const value of [track.baseUrl ?? track.base_url, ...(Array.isArray(mirrors) ? mirrors.slice(0, 4) : [])]) {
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
  }
  if (!urls.length) throw new Error("B 站未提供可下载的音轨，请确认视频在站内可播放。");
  return {urls: [...new Set(urls)], title, author, description, type: "audio/mp4"};
}

async function readBilibiliSubtitles({query, cid, title, author, description, video, pageNumber}, signal) {
  // The public view data describes the first part. Other parts need their own track list.
  const publicTracks = pageNumber === 1 ? video.subtitle?.list : undefined;
  let track = pickSubtitle(publicTracks);
  if (!track) {
    const player = await apiData("/x/player/wbi/v2", {...query, cid}, "include", signal);
    const tracks = player.subtitle?.subtitles;
    track = pickSubtitle(tracks);
    if (!track) {
      if (player.need_login_subtitle) throw new Error("请先登录 B 站，再读取站内字幕。");
      if (!Array.isArray(tracks)) throw new Error("暂时无法确认当前分 P 是否有站内字幕，请重试。");
      if (tracks.length || publicTracks?.length) throw new Error("B 站提供了字幕轨，但字幕暂时无法读取，请重试。");
      return null;
    }
  }

  const subtitles = await readJson(subtitleUrl(track.subtitle_url), undefined, undefined, signal);
  const lines = Array.isArray(subtitles.body) ? subtitles.body : [];
  const transcript = lines.map(line => typeof line?.content === "string" ? line.content.trim() : "")
    .filter(Boolean).join("\n");
  if (!transcript) throw new Error("当前字幕轨没有可复制的文本。");
  const segments = lines.filter(line => typeof line?.content === "string" && line.content.trim()
    && line.from != null && Number.isFinite(Number(line.from)))
    .map(line => ({startSec: Number(line.from), endSec: line.to != null && Number.isFinite(Number(line.to)) ? Number(line.to) : Number(line.from),
      text: line.content.trim()}));
  return {title, author, description, transcript, segments, language: track.lan || undefined};
}

async function readBilibiliApiInTab(url, credentials) {
  const endpoints = ["/x/v2/history/toview/web", "/x/web-interface/view",
    "/x/player/pagelist", "/x/player/wbi/v2", "/x/player/playurl"];
  if (url.origin !== API || !endpoints.includes(url.pathname)) return null;
  const tabs = (await chrome.tabs.query({url: "https://www.bilibili.com/*", discarded: false}))
    .filter(tab => !tab.incognito);
  const tab = tabs.find(item => item.active) ?? tabs[0];
  if (!tab) return null;
  const [{result} = {}] = await chrome.scripting.executeScript({
    target: {tabId: tab.id},
    args: [url.href, credentials],
    func: async (address, credentials) => {
      if (location.origin !== "https://www.bilibili.com") return null;
      const response = await fetch(address, {
        credentials, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8_000),
      });
      return {status: response.status, data: response.ok ? await response.json() : null};
    },
  });
  return result;
}

async function readBilibiliApi(url, credentials, cache, signal) {
  try {
    return await readJson(url, credentials, cache, signal);
  } catch (error) {
    signal?.throwIfAborted();
    if (!isBilibiliConnectionFailure(error)) throw error;
    const result = await readBilibiliApiInTab(url, credentials).catch(() => null);
    signal?.throwIfAborted();
    if (!result) throw error;
    if (result.data == null) throw new Error(`B 站接口返回 HTTP ${result.status}。`);
    return result.data;
  }
}

async function readWatchLater() {
  const url = new URL("/x/v2/history/toview/web?jsonp=jsonp", API);
  let data = await readBilibiliApi(url, "include", "no-store");
  if (data.code === -101) {
    const currentTab = await readBilibiliApiInTab(url, "include").catch(() => null);
    if (currentTab?.data) data = currentTab.data;
  }
  if (data.code === -101) throw new Error("请先在 B 站登录，再同步「稍后再看」。");
  if (data.code !== 0 || !data.data) throw new Error("暂时无法读取 B 站「稍后再看」，请稍后重试。");
  const {list, count} = data.data;
  if (!Array.isArray(list) && !(list == null && count === 0)) {
    throw new Error("B 站未返回有效的「稍后再看」列表，请稍后重试。");
  }
  const entries = new Map();
  const ordered = [...(list ?? [])].sort((left, right) => (Number(right.add_at) || 0) - (Number(left.add_at) || 0));
  for (const item of ordered) {
    const ids = [item.bvid, `av${item.aid}`].filter(id => /^(?:BV[0-9A-Za-z]+|av[1-9]\d*)$/.test(id ?? ""));
    if (!ids.length) continue;
    let pages = Array.isArray(item.pages) ? item.pages : [];
    const partCount = Number(item.videos ?? item.count);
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
      const cid = Number(part.cid ?? (number === 1 && partCount === 1 ? item.cid : undefined));
      entries.set(url, {
        url, urls, id: ids[0], aid: item.aid,
        listTitle: title, picture: typeof item.pic === "string" && /^(?:https:)?\/\//.test(item.pic) ? new URL(item.pic, "https://www.bilibili.com").href : "",
        addedAt: Number(item.add_at) || 0, publishedAt: Number(item.pubdate) || 0,
        progress: item.progress === -1 ? (Number(item.duration) || 0) : Math.max(0, Number(item.progress) || 0),
        finished: item.progress === -1, unavailable: Number(item.state) < 0,
        title: pages.length > 1 ? `${title} · P${number} ${part.part || ""}`.trim() : title,
        duration: Number(part.duration || (pages.length === 1 && item.duration)) || 0,
        cid: Number.isSafeInteger(cid) && cid > 0 ? cid : undefined,
        author: typeof item.owner?.name === "string" ? item.owner.name.slice(0, 200) : undefined,
        description: typeof item.desc === "string" ? item.desc.slice(0, 7000) : undefined,
      });
    }
  }
  return [...entries.values()];
}
