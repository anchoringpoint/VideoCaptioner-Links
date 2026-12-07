async function vclListArchives(address) {
  const url = new URL(address);
  if (vclWatchLaterPage(url)) return {title: "B 站稍后再看", entries: await readWatchLater()};
  const mid = /^\/(\d+)(?:\/|$)/.exec(url.pathname)?.[1]
    ?? /^\/list\/(\d+)\/?$/.exec(url.pathname)?.[1];
  const season = url.searchParams.get("sid") ?? /^\/\d+\/lists\/(\d+)/.exec(url.pathname)?.[1];
  const series = url.searchParams.get("series_id") ?? (url.searchParams.get("type") === "series" ? season : null);
  const favorite = /^\/(?:list|medialist\/(?:play|detail))\/ml(\d+)/.exec(url.pathname)?.[1] ?? url.searchParams.get("fid");
  const digits = value => /^\d+$/.test(value ?? "");
  let query;
  if (digits(favorite)) {
    query = page => apiData("/x/v3/fav/resource/list", {media_id: favorite, pn: page, ps: 20, platform: "web"}, "include");
  } else if (digits(mid) && digits(series)) {
    query = page => apiData("/x/series/archives", {mid, series_id: series, pn: page, ps: 30});
  } else if (digits(mid) && digits(season)) {
    query = page => apiData("/x/polymer/web-space/seasons_archives_list", {mid, season_id: season, page_num: page, page_size: 30});
  } else return {entries: []};
  const entries = [];
  let title;
  for (let page = 1; page <= 50; page++) {
    const data = await query(page);
    title ??= data.meta?.name ?? data.info?.title;
    const rows = data.archives ?? data.medias ?? [];
    for (const row of rows) {
      const id = row.bvid ?? (row.aid && `av${row.aid}`);
      if (id) entries.push({url: `https://www.bilibili.com/video/${id}/`, title: row.title});
    }
    const total = data.page?.total ?? data.page?.count;
    if (!rows.length || data.has_more === false || (Number.isFinite(total) && entries.length >= total)
      || (total == null && data.has_more !== true && rows.length < 30)) break;
  }
  return {title, entries};
}

async function vclGetCollection(address, visible) {
  const video = vclVideoPage(address);
  let record = {title: "B 站合集 / 分 P", platform: "Bilibili", url: address};
  let entries = [];
  if (vclCollectionPage(address)) {
    const list = await vclListArchives(address).catch(() => null);
    if (list?.entries?.length) {
      record.title = list.title || record.title;
      entries = list.entries;
    }
  }
  if (!entries.length && video?.site === "bilibili") {
    const {video: info, author} = await bilibiliPart(new URL(video.url));
    record = {...record, title: info.ugc_season?.title || info.title, author,
      description: info.ugc_season?.intro || info.desc, url: video.url};
    entries = vclCollectionEpisodes(info, video.url);
  }
  if (entries.length < 2 && Array.isArray(visible) && visible.length) entries = [...entries, ...visible];
  return {record, entries: vclUniqueEpisodes(entries)};
}

async function vclProbeCollection(entries) {
  const uncached = [];
  // Fetch at most three official subtitle tracks at once before enqueuing ASR.
  for (let offset = 0; offset < entries.length; offset += 3) {
    const pending = await Promise.all(entries.slice(offset, offset + 3).map(async entry => {
      if (await readSavedSubtitle(entry.url, "auto")) return null;
      try {
        const part = await bilibiliPart(new URL(entry.url));
        const subtitle = await readBilibiliSubtitles(part);
        if (!subtitle) return {...entry, siteCheckedAt: Date.now()};
        await saveSubtitle(part.cacheKeys, "site", subtitle);
        return null;
      } catch {
        // Let the regular queue retry and present the specific per-episode error.
        return entry;
      }
    }));
    uncached.push(...pending.filter(Boolean));
  }
  return uncached;
}
