function vclStartLaterLibrary({syncBilibili, reconcileYouTube, queueSnapshot, changeQueue}) {
  const refreshAlarm = "vcl-youtube-watch-later-sync";
  const pending = new Map();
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

  async function sync(site, force, current = undefined) {
    const data = current ?? await read(site);
    if (!force && Date.now() - (data.attemptedAt ?? 0) < 60_000) return data;
    try {
      const result = site === "bilibili" ? {items: groupBilibili((await syncBilibili()).items), more: false}
        : await vclFetchYouTubeLater(true);
      const recentRemovals = new Set((data.removed ?? []).filter(item => Date.now() - item.removedAt < 12_000).map(item => item.id));
      const returnedIds = new Set(result.items.map(item => item.id));
      const recentAdditions = site === "youtube" ? data.items.filter(item => !returnedIds.has(item.id)
        && Date.now() - item.confirmedAddedAt < 60_000) : [];
      const next = {...data, ...result, items: result.items.filter(item => !recentRemovals.has(item.id)),
        error: "", attemptedAt: Date.now(), syncedAt: Date.now()};
      if (recentAdditions.length) next.items.unshift(...recentAdditions);
      if (site === "youtube") await reconcileYouTube(next);
      await chrome.storage.local.set({[name(site)]: next});
      return next;
    } catch (error) {
      const next = {...data, error: error.message || "暂时无法同步列表。", attemptedAt: Date.now()};
      await chrome.storage.local.set({[name(site)]: next});
      if (site === "youtube") {
        await chrome.storage.local.set({youtubeWatchLaterSync: {ok: false, message: next.error}});
      }
      return next;
    }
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
      void serial(site, () => sync(site, true)).catch(() => {});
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
      return snapshot(site, await sync(site, true, data));
    }
    if (message.action === "watched") {
      if (!data.autoRemove) return null;
      const {pins} = await snapshot(site, data);
      const item = data.items.find(row => !pins.includes(row.id) && (row.parts?.at(-1)?.url ?? row.url) === message.url);
      return item ? mutate(site, {action: "remove", ids: [item.id]}) : null;
    }
    const adding = message.action === "restore" || message.action === "import";
    const ids = new Set(Array.isArray(message.ids) ? message.ids.slice(0, 25) : []);
    const selected = message.action === "import"
      ? [...new Map([...ids].map(url => vclVideoPage(url)).filter(video => video?.site === site)
        .map(video => [video.key.split("?")[0], {id: site === "youtube" ? video.key : new URL(video.url).pathname.split("/")[2],
          url: video.url, title: video.url}])).values()]
      : (adding ? data.removed : data.items).filter(item => ids.has(item.id));
    if (!selected.length) throw new Error("列表已更新，未找到要操作的视频。");
    const removeFromPage = site === "youtube" && message.action === "remove" && Number.isInteger(tabId);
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
        for (const url of removedUrls) await reconcileYouTube(data, url);
        await sync(site, true, data);
      }).catch(() => {});
    } else if (updated) data = await sync(site, true, data);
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
    const result = action === "state" ? snapshot(site) : action === "list" || action === "sync"
      ? serial(site, async () => snapshot(site, await sync(site, action === "sync"))) : serial(site, () => mutate(site, message, fromPage ? sender.tab?.id : undefined));
    result.then(reply, error => reply({requestError: error.message}));
    return true;
  });

  async function autoRefresh() {
    const {youtubeWatchLaterAuto} = await chrome.storage.local.get("youtubeWatchLaterAuto");
    if (youtubeWatchLaterAuto !== true) return;
    if ((await chrome.tabs.query({url: "https://www.youtube.com/*"})).some(tab => !tab.incognito)) {
      await serial("youtube", () => sync("youtube", false));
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
