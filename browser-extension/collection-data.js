function vclCollectionPage(address) {
  try {
    const url = new URL(address);
    const publicList = url.origin === "https://www.bilibili.com" && /^\/(?:list|medialist\/(?:play|detail))\/[^/]+/.test(url.pathname);
    const spaceList = url.origin === "https://space.bilibili.com" && /^\/\d+\/(?:lists|channel|favlist)(?:\/|$)/.test(url.pathname);
    return publicList || spaceList;
  } catch {
    return false;
  }
}

function vclCollectionEpisodes(video, currentUrl) {
  const pages = Array.isArray(video.pages) ? video.pages : [];
  const readPages = (base, items) => items.map(page => ({
    url: Number(page.page) > 1 ? `${base}?p=${Number(page.page)}` : base,
    title: page.part || video.title,
  }));
  const episodes = (video.ugc_season?.sections ?? []).flatMap(section => section.episodes ?? []);
  if (episodes.length < 2) return readPages(currentUrl.split("?")[0], pages);
  return episodes.flatMap(episode => {
    const id = episode.bvid || (episode.aid && `av${episode.aid}`);
    const page = vclVideoPage(`https://www.bilibili.com/video/${id}/`);
    if (!page) return [];
    const items = episode.pages ?? (id === video.bvid ? pages : []);
    if (items.length > 1) return readPages(page.url, items);
    const url = episode.page?.page > 1 ? `${page.url}?p=${Number(episode.page.page)}` : page.url;
    return [{url, title: episode.title || episode.arc?.title}];
  });
}

function vclUniqueEpisodes(entries) {
  const episodes = new Map();
  for (const entry of entries) {
    const video = vclVideoPage(entry?.url);
    if (video?.site !== "bilibili" || episodes.has(video.url)) continue;
    episodes.set(video.url, {url: video.url, title: String(entry.title || video.url).trim().slice(0, 400),
      number: episodes.size + 1});
  }
  return [...episodes.values()];
}

function vclCollectionAiText(parts, language) {
  const content = parts.map(part => `## P${part.number}：${vclMarkdownText(part.title)}\n\n${part.transcript}`).join("\n\n");
  const instruction = `请按内容体裁选择最合适的总结框架，串联概括各集内容。用${language}回答。`;
  return `${instruction}\n\n${content}`;
}

function vclCollectionNeedsAttachment(text) {
  return text.length > 24_000;
}
