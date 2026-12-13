function playbackUrl(value) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password
    || !url.hostname.endsWith(".googlevideo.com") || url.pathname !== "/videoplayback") {
    throw new Error("YouTube 返回了无效的 SABR 媒体地址。");
  }
  return url.href;
}

export async function* youtubeSabrAudio(track, {videoId, signal, maxBytes, onProgress}) {
  const {SabrStream, buildSabrFormat, EnabledTrackTypes} = await import("./vendor/youtube-sabr.js");
  const formats = track.formats.map(buildSabrFormat);
  const sorted = [...formats].sort((a, b) => Number(b.isOriginal) - Number(a.isOriginal) || a.bitrate - b.bitrate);
  const candidates = [...new Set([formats.find(format => format.itag === 140 && !format.isDubbed) ?? sorted[0], sorted[0]])].filter(Boolean);
  let failure;
  for (const audioFormat of candidates) {
    signal.throwIfAborted();
    let downloadError;
    const stream = new SabrStream({videoId, serverAbrStreamingUrl: playbackUrl(track.url),
      videoPlaybackUstreamerConfig: track.config, clientInfo: track.clientInfo, formats,
      fetchFunction: async (url, init) => {
        const reply = await fetch(playbackUrl(url), {...init, credentials: "omit", redirect: "error", cache: "no-store",
          signal: AbortSignal.any([signal, init.signal])});
        if (reply.status === 403) downloadError = new Error("SABR 请求失败（HTTP 403）。", {cause: "youtube-media-forbidden"});
        return reply;
      }});
    const parts = [];
    let bytes = 0;
    const abort = () => { void stream.abort().catch(() => {}); };
    signal.addEventListener("abort", abort, {once: true});
    try {
      const {audioStream} = stream.start({audioFormat, enabledTrackTypes: EnabledTrackTypes.AUDIO_ONLY,
        maxRetries: 0, stallDetectionMs: 12000, isPostLiveDvr: false});
      const reader = audioStream.getReader();
      while (true) {
        const {value, done} = await reader.read();
        signal.throwIfAborted();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > maxBytes) throw new Error("YouTube 音轨超出下载上限。");
        parts.push(value);
        onProgress(bytes);
      }
      if (!bytes) throw new Error("SABR 未返回音频。");
    } catch (error) {
      signal.throwIfAborted();
      if (!failure || downloadError) failure = downloadError ?? error;
      continue;
    } finally {
      signal.removeEventListener("abort", abort);
      await stream.abort().catch(() => {});
    }
    yield new Blob(parts, {type: "audio/mp4"});
  }
  if (failure) throw failure;
}
