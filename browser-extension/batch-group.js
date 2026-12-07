const VCL_BATCH_LIMIT = 200;
const vclBatchUrl = bvid => `https://www.bilibili.com/video/${bvid}/`;

function vclSpaceUid(address) {
  const url = new URL(address);
  return url.origin === "https://space.bilibili.com" ? /^\/(\d+)(?:\/|$)/.exec(url.pathname)?.[1] : undefined;
}

function vclCreateBatch(groupId, uid, upName, entries, createdAt = Date.now()) {
  const seen = new Set();
  const items = [];
  for (const entry of entries) {
    if (!/^BV[0-9A-Za-z]{2,20}$/.test(entry?.bvid ?? "") || seen.has(entry.bvid)) continue;
    if (items.length === VCL_BATCH_LIMIT) throw new Error("一组最多选择 200 个视频。");
    seen.add(entry.bvid);
    items.push({bvid: entry.bvid, title: String(entry.title || entry.bvid).trim().slice(0, 400),
      duration: String(entry.duration ?? "").trim().slice(0, 20), order: items.length + 1});
  }
  if (!items.length) throw new Error("请先勾选要处理的视频。");
  const name = String(upName || `UP 主 ${uid}`).trim().slice(0, 80);
  return {groupId, title: `${name} · ${items.length}个视频`, upName: name, uid, createdAt, items, status: "running"};
}

function vclBatchState(group, states) {
  const items = group.items.map(item => {
    const snapshot = states.get(item.bvid) ?? {state: "missing", count: 0};
    const expired = snapshot.state === "missing" && ["ready", "expired"].includes(item.state);
    return {...item, ...snapshot, ...(expired ? {state: "expired"} : {})};
  });
  const readyCount = items.filter(item => item.state === "ready").length;
  const failedCount = items.filter(item => item.state === "failed").length;
  const expiredCount = items.filter(item => item.state === "expired").length;
  return {...group, items, readyCount, failedCount, expiredCount, count: items.reduce((count, item) => count + item.count, 0),
    status: readyCount === items.length ? "ready" : readyCount + failedCount + expiredCount === items.length ? "partial" : "running"};
}

function vclBatchText(group, parts, language) {
  const sections = parts.map(part => [
    `## [${part.order}/${group.items.length}] ${part.title} (${[part.bvid, part.duration].filter(Boolean).join(" · ")})`,
    part.description && `简介\n${part.description}`,
    `字幕\n${part.transcript}`,
  ].filter(Boolean).join("\n\n"));
  return [group.title, ...sections, `用${language}回答。`].join("\n\n");
}
