function nativeYouTubeAudio(videoId, signal) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const host = chrome.runtime.connect({name: "vcl-youtube-native-audio"});
    const parts = [];
    let size = 0;
    const timeout = setTimeout(() => finish(new Error("本机 yt-dlp 下载超时。")), 240_000);
    const abort = () => finish(signal.reason);
    function finish(error, result) {
      clearTimeout(timeout);
      signal.removeEventListener("abort", abort);
      host.disconnect();
      if (error) reject(error);
      else resolve(result);
    }
    signal.addEventListener("abort", abort, {once: true});
    host.onDisconnect.addListener(() => finish(new Error("本机 yt-dlp 连接已中断。")));
    host.onMessage.addListener(message => {
      if (typeof message.chunk === "string") {
        const bytes = Uint8Array.from(atob(message.chunk), character => character.charCodeAt(0));
        size += bytes.byteLength;
        if (size > 192 * 1024 * 1024) finish(new Error("音轨超过扩展的 192 MB 下载上限。"));
        else parts.push(bytes);
      } else if (message.error) {
        finish(new Error(message.error));
      } else if (message.done === true && parts.length) {
        finish(null, new Blob(parts, {type: message.mime}));
      } else finish(new Error("本机 yt-dlp 返回了不完整的音轨。"));
    });
    host.postMessage({videoId});
  });
}
