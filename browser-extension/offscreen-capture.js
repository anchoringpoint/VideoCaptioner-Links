const vclPlaybackCaptures = new Map();
const VCL_CAPTURE_LIMIT = 192 * 1024 * 1024;
const vclCaptureWorker = chrome.runtime.getURL("bilibili.js");

async function vclOpenPlaybackCapture(message) {
  if (vclPlaybackCaptures.size) throw new Error("已有标签页正在采集音频。");
  const {id, tabId, url, title, rate} = message;
  const capture = {id, tabId, url, title, rate, size: 0};
  vclPlaybackCaptures.set(id, capture);
  try {
    const handle = await (await vclLocalFolder()).getFileHandle(id, {create: true});
    const writer = await handle.createWritable();
    if (vclPlaybackCaptures.get(id) !== capture) {
      await writer.abort();
      throw new Error("音频采集已取消。");
    }
    capture.writer = writer;
  } catch (error) {
    vclPlaybackCaptures.delete(id);
    await vclRemoveLocalMedia(id).catch(() => {});
    throw error;
  }
  return true;
}

async function vclClosePlaybackCapture(capture) {
  if (vclPlaybackCaptures.get(capture.id) !== capture) return;
  vclPlaybackCaptures.delete(capture.id);
  clearTimeout(capture.finishTimer);
  await capture.writer?.abort().catch(() => {});
  await vclRemoveLocalMedia(capture.id).catch(() => {});
}

async function vclWritePlaybackCapture(message, sender) {
  const capture = vclPlaybackCaptures.get(message.id);
  if (!capture || capture.tabId !== sender.tab?.id
    || (!capture.finishing && vclVideoPage(sender.url)?.url !== capture.url)) {
    throw new Error("播放页已切换，音频采集已结束。");
  }
  if (message.type === "capture-finishing") {
    capture.finishing = true;
    capture.finishTimer ??= setTimeout(() => { void vclClosePlaybackCapture(capture); }, 30_000);
    return true;
  }
  if (message.type === "capture-abort") {
    await vclClosePlaybackCapture(capture);
    await chrome.runtime.sendMessage({type: "vcl-offscreen-state", tabId: capture.tabId, url: capture.url,
      state: {phase: "canceled"}}).catch(() => {});
    return true;
  }
  if (message.type === "capture-seal") {
    if (!capture.size) throw new Error("没有采集到音频。");
    try {
      await capture.writer.close();
      const {id, url, title, rate, tabId} = capture;
      const accepted = await chrome.runtime.sendMessage({type: "vcl-offscreen-captured", id, url, title, rate, tabId});
      if (accepted !== true) throw new Error(accepted?.error || "录音未能加入转录队列。");
    } catch (error) {
      await vclClosePlaybackCapture(capture);
      throw error;
    }
    clearTimeout(capture.finishTimer);
    vclPlaybackCaptures.delete(capture.id);
    return true;
  }
  if (message.type !== "capture-chunk" || typeof message.chunk !== "string" || message.chunk.length > 1024 * 1024) {
    throw new Error("采集音频片段无效。");
  }
  const bytes = Uint8Array.from(atob(message.chunk), value => value.charCodeAt(0));
  capture.size += bytes.byteLength;
  if (capture.size > VCL_CAPTURE_LIMIT) {
    await vclClosePlaybackCapture(capture);
    throw new Error("采集音频超过 192 MB 上限。");
  }
  await capture.writer.write(bytes);
  await chrome.runtime.sendMessage({type: "vcl-offscreen-state", tabId: capture.tabId, url: capture.url,
    state: {phase: "capturing", completed: message.position, total: message.duration}}).catch(() => {});
  return true;
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.target !== "vcl-playback-capture" || sender.id !== chrome.runtime.id) return false;
  let action;
  if (sender.url === vclCaptureWorker && message.type === "capture-open") action = vclOpenPlaybackCapture(message);
  else if (sender.url === vclCaptureWorker && message.type === "capture-cleanup") {
    const capture = [...vclPlaybackCaptures.values()].find(record =>
      record.tabId === message.tabId && (!message.navigating || record.url !== message.url));
    if (capture && !capture.finishing && message.navigating) {
      setTimeout(() => { if (!capture.finishing) void vclClosePlaybackCapture(capture); }, 1500);
    } else if (capture && !capture.finishing) {
      action = vclClosePlaybackCapture(capture).then(() => true);
    }
    action ??= Promise.resolve(true);
  } else if (sender.frameId === 0) action = vclWritePlaybackCapture(message, sender);
  if (!action) return false;
  action.then(reply, error => reply({error: error.message}));
  return true;
});
