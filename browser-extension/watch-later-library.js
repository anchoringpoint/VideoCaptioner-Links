function vclStartLaterLibrary({syncBilibili, reconcileYouTube, queueSnapshot, changeQueue}) {
  const refreshAlarm = "vcl-youtube-watch-later-sync";
  const pending = new Map();
  let youtubeRefresh;
  const allowedPages = ["watch-later.html", "options.html"].map(file => chrome.runtime.getURL(file));
  const name = site => `vclLaterLibrary:${site}`;
  const read = async site => (await chrome.storage.local.get(name(site)))[name(site)] ?? {items: [], removed: []};

  function serial(site, fn) {
    const complete = (pending.get(site) ?? Promise.resolve()).then(fn);
    const settled = complete.catch(() => {});
    pending.set(site, settled);
    void settled.then(() => { if (pending.get(site) === settled) pending.delete(site); });
    return complete;
  }

  function groupBilibili(parts) {
    const items = new Map();
    for (const part of parts) {
      if (!items.has(part.id)) items.set(part.id, {...part, title: part.listTitle, duration: 0, parts: [], urls: []});
      const item = items.get(part.id);
      item.parts.push({url: part.url, title: part.title});
      item.urls.push(...part.urls);
      item.duration += part.duration;
    }
    return [...items.values()].map(item => ({...item, percent: item.finished ? 100 : item.duration
      ? Math.min(100, Math.round(item.progress * 100 / item.duration)) : 0}));
  }

  async function snapshot(site, library) {
    const data = library ?? await read(site);
    const {queue} = await queueSnapshot();
    const state = await chrome.storage.local.get([vclLaterSites[site].autoKey, "vclYouTubeWatchLaterPins"]);
    const pins = data.pins ?? (site === "youtube" ? state.vclYouTubeWatchLaterPins ?? [] : []);
    return {...data, pins, automatic: site === "bilibili" ? state.watchLaterAuto !== false : state.youtubeWatchLaterAuto === true,
      queue: queue.filter(task => vclVideoPage(task.url)?.site === site)};
  }

  async function sync(site, force, current, queueWrite) {
    const startedAt = Date.now();
    const data = current ?? await read(site);
    if (!force && startedAt - (data.attemptedAt ?? 0) < 60_000) return data;
    let result;
    let error;
    try {
      result = site === "bilibili" ? {items: groupBilibili((await syncBilibili()).items), more: false}
        : await vclFetchYouTubeLater(true);
    } catch (failure) {
      error = failure.message || "暂时无法同步列表。";
    }
    const commit = async () => {
      const latest = queueWrite ? await read(site) : data;
      if (queueWrite && latest.syncedAt > startedAt) return latest;
      const attemptedAt = Date.now();
      if (error) {
        const next = {...latest, error, attemptedAt};
        const changes = {[name(site)]: next};
        if (site === "youtube") changes.youtubeWatchLaterSync = {ok: false, message: error};
        await chrome.storage.local.set(changes);
        return next;
      }
      const recentRemovals = new Set((latest.removed ?? [])
        .filter(item => item.removedAt >= startedAt || attemptedAt - item.removedAt < 12_000).map(item => item.id));
      const returnedIds = new Set(result.items.map(item => item.id));
      const recentAdditions = site === "youtube" ? latest.items.filter(item => !returnedIds.has(item.id)
        && (item.confirmedAddedAt >= startedAt || attemptedAt - item.confirmedAddedAt < 60_000)) : [];
      const next = {...latest, ...result, items: result.items.filter(item => !recentRemovals.has(item.id)),
        error: "", attemptedAt, syncedAt: attemptedAt};
      if (recentAdditions.length) next.items.unshift(...recentAdditions);
      if (site === "youtube") await reconcileYouTube(next);
      await chrome.storage.local.set({[name(site)]: next});
      return next;
    };
    return queueWrite ? serial(site, commit) : commit();
  }

  function refreshYouTube(force) {
    if (!force) return read("youtube").then(data => Date.now() - (data.attemptedAt ?? 0) < 60_000 ? data : refreshYouTube(true));
    youtubeRefresh ??= sync("youtube", true, null, true).finally(() => { youtubeRefresh = undefined; });
    return youtubeRefresh;
  }

  async function mutate(site, message, tabId) {
    let data = await read(site);
    if (message.action === "add-card") {
      const video = vclVideoPage(message.url);
      if (video?.site !== "youtube" || video.url !== message.url) throw new Error("无法确认视频地址。");
      const title = typeof message.title === "string" ? message.title.trim().slice(0, 400) : "";
      const item = {id: video.key, url: video.url, urls: [video.url], title: title || video.url, duration: 0,
        progress: 0, percent: 0, picture: `https://i.ytimg.com/vi/${video.key}/mqdefault.jpg`};
      await vclYouTubeLaterEditFromTab(tabId, item, "add");
      const confirmed = {...(data.items.find(row => row.id === item.id) ?? item), confirmedAddedAt: Date.now()};
      data = {...data, items: [confirmed, ...data.items.filter(row => row.id !== item.id)],
        removed: data.removed.filter(row => row.id !== item.id), error: ""};
      await chrome.storage.local.set({[name(site)]: data});
      void refreshYouTube(true).catch(() => {});
      return {added: true};
    }
    if (message.action === "pin") {
      if (!data.items.some(item => item.id === message.id)) throw new Error("列表已更新，请刷新后重试。");
      const {pins} = await snapshot(site, data);
      data = {...data, pins: pins.includes(message.id) ? pins.filter(id => id !== message.id) : [...pins, message.id]};
      await chrome.storage.local.set({[name(site)]: data});
      return snapshot(site, data);
    }
    if (message.action === "enqueue") {
      const chosen = new Set(Array.isArray(message.ids) ? message.ids : []);
      const items = data.items.filter(item => chosen.has(item.id) && !item.unavailable)
        .flatMap(item => item.parts ?? [item]);
      await changeQueue({type: "vcl-watch-later-enqueue", items});
      return snapshot(site, data);
    }
    if (message.action === "save") {
      const item = data.items.find(row => row.id === message.id && !row.unavailable);
      if (!item) throw new Error("列表已更新，请刷新后重试。");
      await vclOpenLaterSave(site, item);
      return snapshot(site, data);
    }
    if (message.action === "settings") {
      if (typeof message.autoRemove === "boolean") {
        data = {...data, autoRemove: message.autoRemove};
        await chrome.storage.local.set({[name(site)]: data});
        return snapshot(site, data);
      }
      await chrome.storage.local.set({[vclLaterSites[site].autoKey]: message.enabled === true});
      return snapshot(site, await sync(site, true, data, false));
    }
    if (message.action === "watched") {
      if (!data.autoRemove) return null;
      const {pins} = await snapshot(site, data);
      const item = data.items.find(row => !pins.includes(row.id) && (row.parts?.at(-1)?.url ?? row.url) === message.url);
      return item ? mutate(site, {action: "remove", ids: [item.id]}, tabId) : null;
    }
    const adding = message.action === "restore" || message.action === "import";
    const ids = new Set(Array.isArray(message.ids) ? message.ids.slice(0, 25) : []);
    const removeFromPage = site === "youtube" && message.action === "remove" && Number.isInteger(tabId);
    const selected = message.action === "import"
      ? [...new Map([...ids].map(url => vclVideoPage(url)).filter(video => video?.site === site)
        .map(video => [video.key.split("?")[0], {id: site === "youtube" ? video.key : new URL(video.url).pathname.split("/")[2],
          url: video.url, title: video.url}])).values()]
      : (adding ? data.removed : data.items).filter(item => ids.has(item.id));
    if (!selected.length && removeFromPage && typeof message.playlistTitle === "string" && ids.size === 1) {
      const [id] = ids;
      if (typeof id === "string" && /^[\w-]{11}$/.test(id)) {
        const url = `https://www.youtube.com/watch?v=${id}`;
        selected.push({id, url, urls: [url], title: message.playlistTitle.trim().slice(0, 400) || url,
          picture: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`});
      }
    }
    if (!selected.length) throw new Error("列表已更新，未找到要操作的视频。");
    const removedUrls = [];
    const failures = [];
    let updated = 0;
    for (const item of selected) {
      try {
        if (site === "bilibili") await vclBilibiliLaterChange(adding ? "add" : "remove", item);
        else if (adding) await vclYouTubeLaterAdd(item);
        else if (removeFromPage) await vclYouTubeLaterEditFromTab(tabId, item, "remove");
        else await vclYouTubeLaterRemove(item);
        if (adding) data = {...data, removed: data.removed.filter(row => row.id !== item.id)};
        else data = {...data, items: data.items.filter(row => row.id !== item.id),
          removed: [{...item, removedAt: Date.now()}, ...data.removed.filter(row => row.id !== item.id)].slice(0, 150)};
        await chrome.storage.local.set({[name(site)]: data});
        if (removeFromPage) removedUrls.push(item.url);
        else if (site === "youtube" && !adding) await reconcileYouTube(data, item.url);
        updated += 1;
      } catch (error) {
        failures.push(error.message || "操作未获平台确认。");
      }
    }
    if (removedUrls.length) {
      void serial(site, async () => {
        const latest = await read(site);
        for (const url of removedUrls) await reconcileYouTube(latest, url);
      }).then(() => refreshYouTube(true)).catch(() => {});
    } else if (updated) data = await sync(site, true, data, false);
    return {...await snapshot(site, data), updated, failures};
  }

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.type !== "vcl-later" || !Object.hasOwn(vclLaterSites, message.site) || sender.id !== chrome.runtime.id) return false;
    const fromExtension = allowedPages.includes(sender.url?.split(/[?#]/)[0]);
    const fromPage = sender.frameId === 0 && sender.url && vclLaterSite(sender.url) === message.site;
    if (!fromExtension && !fromPage || sender.tab?.incognito) return false;
    const {site, action} = message;
    if (!["list", "state", "sync", "pin", "enqueue", "save", "settings", "restore", "import", "remove", "watched", "add-card"].includes(action)) return false;
    if (action === "add-card" && (!fromPage || site !== "youtube" || !Number.isInteger(sender.tab?.id))) return false;
    if (action === "watched" && (!fromPage || vclVideoPage(sender.url)?.url !== message.url)) return false;
    if (action === "remove" && message.playlistTitle !== undefined) {
      if (!fromPage || site !== "youtube" || !vclVideoPage(sender.url)
        || new URL(sender.url).searchParams.get("list") !== "WL") return false;
    }
    let result;
    if (action === "state") result = snapshot(site);
    else if (action === "list" || action === "sync") {
      const force = action === "sync";
      result = site === "youtube" ? refreshYouTube(force).then(data => snapshot(site, data))
        : serial(site, async () => snapshot(site, await sync(site, force, null, false)));
    } else result = serial(site, () => mutate(site, message, fromPage ? sender.tab?.id : undefined));
    result.then(reply, error => reply({requestError: error.message}));
    return true;
  });

  async function autoRefresh() {
    const {youtubeWatchLaterAuto} = await chrome.storage.local.get("youtubeWatchLaterAuto");
    if (youtubeWatchLaterAuto !== true) return;
    if ((await chrome.tabs.query({url: "https://www.youtube.com/*"})).some(tab => !tab.incognito)) {
      await refreshYouTube(false);
    }
  }

  chrome.alarms.onAlarm.addListener(alarm => {
    if (alarm.name === refreshAlarm) void autoRefresh().catch(() => {});
  });
  const initialize = async () => {
    if (!await chrome.alarms.get(refreshAlarm)) await chrome.alarms.create(refreshAlarm, {periodInMinutes: 5});
    await autoRefresh();
  };
  chrome.runtime.onStartup.addListener(() => void initialize().catch(() => {}));
  chrome.runtime.onInstalled.addListener(() => void initialize().catch(() => {}));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.youtubeWatchLaterAuto) void autoRefresh().catch(() => {});
  });
}
