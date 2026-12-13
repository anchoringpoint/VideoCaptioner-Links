const vclLaterSites = Object.freeze({
  bilibili: {label: "B 站", url: "https://www.bilibili.com/list/watchlater", autoKey: "watchLaterAuto"},
  youtube: {label: "YouTube", url: "https://www.youtube.com/playlist?list=WL", autoKey: "youtubeWatchLaterAuto"},
});

function vclLaterSite(address) {
  const origin = new URL(address).origin;
  return Object.keys(vclLaterSites).find(site => new URL(vclLaterSites[site].url).origin === origin);
}

function vclYouTubeLaterPage(address) {
  const url = new URL(address);
  return url.origin === "https://www.youtube.com" && url.pathname === "/playlist" && url.searchParams.get("list") === "WL";
}

function vclLaterSeconds(value) {
  if (!/^\d+(?::\d{2}){1,2}$/.test(value)) return 0;
  return value.split(":").reduce((seconds, part) => seconds * 60 + Number(part), 0);
}

function vclLaterTime(value) {
  const time = Math.max(0, Math.floor(value || 0));
  const seconds = String(time % 60).padStart(2, "0");
  const minutes = Math.floor(time / 60) % 60;
  return time >= 3600 ? `${Math.floor(time / 3600)}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
}

function vclReadYouTubeLater(html) {
  const marker = /(?:var\s+ytInitialData|window\["ytInitialData"\])\s*=\s*/.exec(html);
  if (!marker) return null;
  const start = marker.index + marker[0].length;
  const end = html.indexOf("</script>", start);
  if (end < 0) return null;
  const data = JSON.parse(html.slice(start, end).trim().replace(/;$/, ""));
  const text = item => item?.simpleText ?? item?.runs?.map(run => run.text).join("") ?? "";
  const pending = [data.contents];
  while (pending.length) {
    const node = pending.pop();
    if (!node || typeof node !== "object") continue;
    const list = node.playlistVideoListRenderer;
    const items = list?.contents;
    if (!Array.isArray(items)) {
      pending.push(...Object.values(node));
      continue;
    }
    const videos = items.flatMap(({playlistVideoRenderer: item}) => {
      if (!/^[\w-]{11}$/.test(item?.videoId ?? "") || !text(item.title)) return [];
      const duration = vclLaterSeconds(text(item.lengthText));
      const overlay = item.thumbnailOverlays?.find(value => value.thumbnailOverlayResumePlaybackRenderer);
      const percent = Math.min(100, Math.max(0, Number(overlay?.thumbnailOverlayResumePlaybackRenderer.percentDurationWatched) || 0));
      const id = item.videoId;
      const url = `https://www.youtube.com/watch?v=${id}`;
      return [{id, url, title: text(item.title), author: text(item.shortBylineText), duration,
        progress: Math.round(duration * percent / 100), percent, picture: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
        setVideoId: item.setVideoId ?? item.playlistSetVideoId, unavailable: item.isPlayable === false, urls: [url]}];
    });
    if (items.length && !videos.length) return null;
    return {items: videos, more: items.some(item => item.continuationItemRenderer)};
  }
  return null;
}

function vclLaterSearch(items, query) {
  const terms = query.trim().split(/\s+/).filter(Boolean).slice(0, 12).map(word => {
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
  return items.filter(row => terms.every(term => matches(`${row.title} ${row.author ?? ""}`, term.patterns) !== term.exclude));
}
