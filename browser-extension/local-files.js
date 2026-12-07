const VCL_LOCAL_FILE = /\.(mp3|wav|m4a|mp4|webm)$/i;
const VCL_LOCAL_ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const VCL_LOCAL_LANGUAGES = ["auto", "zh", "ja", "en"];

async function vclLocalFolder() {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle("local-media", {create: true});
}

async function vclLocalMedia(id) {
  if (!VCL_LOCAL_ID.test(id)) throw new Error("本地任务 ID 无效。");
  return (await (await vclLocalFolder()).getFileHandle(id)).getFile();
}

async function vclRemoveLocalMedia(id) {
  if (!VCL_LOCAL_ID.test(id)) return;
  await (await vclLocalFolder()).removeEntry(id).catch(error => {
    if (error.name !== "NotFoundError") throw error;
  });
}

async function vclStageLocalMedia(id, file) {
  if (!VCL_LOCAL_ID.test(id) || !file.size || !VCL_LOCAL_FILE.test(file.name)) {
    throw new Error("请选择非空的 MP3、WAV、M4A、MP4 或 WebM 文件。");
  }
  const handle = await (await vclLocalFolder()).getFileHandle(id, {create: true});
  try {
    await file.stream().pipeTo(await handle.createWritable());
  } catch (error) {
    await vclRemoveLocalMedia(id).catch(() => {});
    throw error;
  }
}

function vclLocalPending(task) {
  return task.status === "queued" || task.status === "running";
}

function vclLocalProgress(measuredMs, measuredSamples, remainingSamples, sampleRate = 16000) {
  if (!(measuredMs > 0 && measuredSamples > 0)) return {};
  const rtf = measuredMs * sampleRate / (1000 * measuredSamples);
  return {rtf, speed: 1 / rtf, remainingSeconds: Math.ceil(rtf * Math.max(0, remainingSamples) / sampleRate)};
}

function vclSrtText(segments) {
  function timestamp(seconds) {
    const ms = Math.max(0, Math.round(seconds * 1000));
    return [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60]
      .map(part => String(part).padStart(2, "0")).join(":") + "," + String(ms % 1000).padStart(3, "0");
  }
  return vclNoteSegments(segments).map(({startSec, endSec, text}, index) =>
    `${index + 1}\n${timestamp(startSec)} --> ${timestamp(Math.max(startSec + .001, endSec ?? startSec))}\n${text.trim()}`).join("\n\n") + "\n";
}
