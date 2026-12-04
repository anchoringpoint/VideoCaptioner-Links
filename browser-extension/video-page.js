function vclWatchLaterPage(url) {
  return url.origin === "https://www.bilibili.com"
    && /^\/(?:list\/watchlater|medialist\/play\/watchlater|watchlater(?:\/list)?)\/?$/.test(url.pathname);
}

function vclVideoPage(value) {
  if (!value) return null;
  let page;
  try {
    page = new URL(value);
  } catch {
    return null;
  }
  const {origin, pathname, searchParams, hash} = page;
  if (origin === "https://www.youtube.com" && pathname === "/watch") {
    const id = searchParams.get("v");
    if (/^[\w-]{11}$/.test(id ?? "")) {
      return {site: "youtube", key: id, url: `${origin}/watch?v=${id}`};
    }
  }
  if (origin !== "https://www.bilibili.com") return null;

  const ordinary = /^\/video\/(BV[0-9A-Za-z]+|av[0-9]+)\/?$/.exec(pathname);
  const watchLater = vclWatchLaterPage(page);
  if (!ordinary && !watchLater) return null;
  const legacy = /^#\/?(BV[0-9A-Za-z]+|av[0-9]+)(?:\/p([1-9]\d*))?\/?(?:\?|$)/.exec(hash);
  const bvid = searchParams.get("bvid");
  const aid = searchParams.get("oid") || searchParams.get("aid");
  const id = ordinary?.[1] || (/^BV[0-9A-Za-z]+$/.test(bvid ?? "") ? bvid : undefined)
    || (/^(?:av)?[1-9]\d*$/.test(aid ?? "") ? `av${aid.replace(/^av/, "")}` : undefined)
    || legacy?.[1];
  if (!id) return null;
  const part = searchParams.get("p") || legacy?.[2];
  const suffix = /^[1-9]\d*$/.test(part ?? "") && part !== "1" ? `?p=${part}` : "";
  const url = `${origin}/video/${id}/${suffix}`;
  return {site: "bilibili", key: url, url, watchLater};
}
