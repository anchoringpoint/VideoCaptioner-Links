const vclBatchPage = chrome.runtime.getURL("batch.html");
let vclBatchOperations = Promise.resolve();

function vclBatchSerial(operation) {
  const result = vclBatchOperations.then(operation);
  vclBatchOperations = result.catch(() => {});
  return result;
}

async function vclReadBatches() {
  return (await chrome.storage.local.get("batchGroups")).batchGroups ?? [];
}

async function vclBatchPinnedUrls() {
  return (await vclReadBatches()).flatMap(group => group.items.map(item => vclBatchUrl(item.bvid)));
}

async function vclBatchRecord(url) {
  return await readSavedSubtitle(url, "auto") ?? await readSavedSubtitle(url, "ja") ?? await readSavedSubtitle(url, "en");
}

async function vclBatchStates(entries, queue, withCount) {
  const keys = await savedSubtitleKeys();
  const tasks = new Map(queue.flatMap(task => [task.url, ...(task.urls ?? [])].map(url => [url, task])));
  const states = new Map();
  for (const item of entries) {
    if (states.has(item.bvid) || !/^BV[0-9A-Za-z]{2,20}$/.test(item.bvid)) continue;
    const url = vclBatchUrl(item.bvid);
    const task = tasks.get(url);
    const ready = ["site", "manual", "auto", "zh", "ja", "en"].some(source => keys.has(`${source}:${url}`));
    const count = ready && withCount ? item.count ?? (await vclBatchRecord(url))?.transcript?.replace(/\s/g, "").length ?? 0 : 0;
    states.set(item.bvid, {state: ready ? "ready" : ["error", "canceled", "model-required"].includes(task?.status)
      ? "failed" : ["queued", "running"].includes(task?.status) ? "processing" : "missing", count});
  }
  return states;
}

async function vclRefreshBatches() {
  return vclBatchSerial(async () => {
    const groups = await vclReadBatches();
    if (!groups.length) return groups;
    const {watchLaterQueue = []} = await chrome.storage.local.get("watchLaterQueue");
    const items = groups.flatMap(group => group.items.map(item => ({...item, count: item.state === "ready" ? item.count : undefined})));
    const states = await vclBatchStates(items, watchLaterQueue, true);
    const notifications = [];
    const next = groups.map(group => {
      const updated = vclBatchState(group, states);
      if (updated.status === "ready" && !group.notified) {
        updated.notified = true;
        notifications.push(updated);
      }
      return updated;
    });
    if (JSON.stringify(next) !== JSON.stringify(groups)) await chrome.storage.local.set({batchGroups: next});
    await Promise.allSettled(notifications.map(group => chrome.notifications.create(`vcl-batch:${group.groupId}`, {
      type: "basic", iconUrl: chrome.runtime.getURL("icon-v-128.png"), title: "聚合组已全部就绪",
      message: `《${group.title}》已备好字幕，点击打开整组操作。`,
    })));
    return next;
  });
}

async function vclScheduleBatch(group, changeQueue) {
  const items = group.items.filter(item => item.state === "missing" || item.state === "processing");
  if (items.length) await changeQueue({type: "vcl-watch-later-enqueue",
    items: items.map(item => ({url: vclBatchUrl(item.bvid), title: item.title, groupProbe: true, batchProbe: true}))});
}

function vclStartBatchRecovery(changeQueue) {
  async function recover() {
    for (const group of await vclRefreshBatches()) {
      if (group.items.some(item => item.state === "missing")) await vclScheduleBatch(group, changeQueue);
    }
  }
  chrome.runtime.onStartup.addListener(() => void recover().catch(() => {}));
  chrome.runtime.onInstalled.addListener(() => void recover().catch(() => {}));
  chrome.alarms.onAlarm.addListener(alarm => {
    if (alarm.name === "vcl-batch-recovery") void recover().catch(() => {});
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && (changes.watchLaterQueue || changes.subtitleCacheChangedAt)) {
      void vclRefreshBatches().catch(() => {});
    }
  });
}

async function vclHandleBatch(message, sender, changeQueue) {
  const address = sender.url ?? sender.tab?.url;
  const uid = address && vclSpaceUid(address);
  const ownPage = [chrome.runtime.getURL("popup.html"), vclBatchPage].includes(address?.split("#")[0]);
  if (message.type === "vcl-batch-open-space") {
    const video = vclVideoPage(address);
    if (video?.site !== "bilibili" || !sender.tab) return false;
    const {video: metadata} = await bilibiliPart(new URL(video.url));
    const mid = String(metadata.owner?.mid ?? "");
    if (!/^\d+$/.test(mid)) throw new Error("暂时无法取得 UP 主空间。");
    await chrome.tabs.create({url: `https://space.bilibili.com/${mid}/video#vcl-batch`});
    return true;
  }
  if (!uid && !ownPage) return false;
  if (message.type === "vcl-batch-permission") {
    if (!vclAiPlatforms.has(message.platform)) return false;
    return chrome.permissions.request(vclAiPermissions(vclAiPlatform(message.platform))).catch(() => false);
  }
  if (message.type === "vcl-batch-create" && uid && Array.isArray(message.items)) {
    const group = vclCreateBatch(crypto.randomUUID(), uid, message.upName, message.items);
    await chrome.alarms.create("vcl-batch-recovery", {delayInMinutes: 1});
    await vclBatchSerial(async () => chrome.storage.local.set({batchGroups: [group, ...await vclReadBatches()]}));
    const updated = (await vclRefreshBatches()).find(item => item.groupId === group.groupId);
    await vclScheduleBatch(updated, changeQueue);
    return updated;
  }
  if (message.type === "vcl-batch-state") {
    const groups = (await vclReadBatches()).filter(group => !uid || group.uid === uid);
    if (!uid || !Array.isArray(message.bvids)) return {groups};
    const {watchLaterQueue = []} = await chrome.storage.local.get("watchLaterQueue");
    return {groups, states: Object.fromEntries(await vclBatchStates(
      message.bvids.slice(0, VCL_BATCH_LIMIT).map(bvid => ({bvid})), watchLaterQueue, false))};
  }
  const group = (await vclReadBatches()).find(item => item.groupId === message.groupId && (!uid || item.uid === uid));
  if (!group) throw new Error("聚合组已移除。");
  if (["vcl-batch-delete", "vcl-batch-rename"].includes(message.type)) {
    const title = typeof message.title === "string" ? message.title.trim().slice(0, 120) : "";
    return vclBatchSerial(async () => {
      const groups = await vclReadBatches();
      await chrome.storage.local.set({batchGroups: message.type === "vcl-batch-delete"
        ? groups.filter(item => item.groupId !== group.groupId)
        : groups.map(item => item.groupId === group.groupId && title ? {...item, title} : item)});
      return true;
    });
  }
  if (message.type === "vcl-batch-launch") {
    if (!vclAiPlatforms.has(message.platform) || typeof message.text !== "string" || !message.text.trim()) return false;
    const {aiAutoSend} = await chrome.storage.local.get("aiAutoSend");
    return vclAiLaunch({platform: vclAiPlatform(message.platform), text: message.text, autoSend: aiAutoSend === true});
  }
  if (message.type !== "vcl-batch-output") return false;
  const parts = (await Promise.all(group.items.map(async item => {
    const url = vclBatchUrl(item.bvid);
    const subtitle = await vclBatchRecord(url);
    return subtitle?.transcript ? {...subtitle, ...item, url} : null;
  }))).filter(Boolean);
  if (!parts.length) throw new Error("暂无可用字幕。");
  return {group, parts};
}

chrome.notifications.onClicked.addListener(id => {
  if (id.startsWith("vcl-batch:")) void chrome.tabs.create({url: `${vclBatchPage}#${id.slice(10)}`});
});
