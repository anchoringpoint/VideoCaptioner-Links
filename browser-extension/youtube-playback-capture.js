function vclCaptureMessage(type, fields) {
  return chrome.runtime.sendMessage({target: "vcl-playback-capture", type, ...fields}).then(result => {
    if (result !== true) throw new Error(result?.error || "录音连接已断开。");
  });
}

function vclCaptureBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",", 2)[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function vclCaptureYouTubePlayback(player, {url, signal, onReady}) {
  const devices = navigator.mediaDevices;
  if (!devices?.setCaptureHandleConfig || !devices.getDisplayMedia || !window.MediaRecorder) {
    throw new Error("当前浏览器无法采集标签页音频。");
  }
  if (!(player.duration > 0) || !Number.isFinite(player.duration)) throw new Error("请等视频加载完成后再采集。");
  if (player.muted || player.volume === 0) throw new Error("请开启播放器声音后再采集。");
  const playerRoot = player.closest("#movie_player");
  const playingAd = () => playerRoot?.matches(".ad-showing, .ad-interrupting");
  if (playingAd()) throw new Error("请等广告结束后再采集。");
  const handle = crypto.randomUUID();
  devices.setCaptureHandleConfig({handle, permittedOrigins: [location.origin]});
  let display;
  let id;
  let sealed = false;
  const lifetime = new AbortController();
  const active = AbortSignal.any([signal, lifetime.signal]);
  try {
    display = await devices.getDisplayMedia({video: true, audio: {suppressLocalAudioPlayback: false},
      preferCurrentTab: true, systemAudio: "exclude", monitorTypeSurfaces: "exclude", surfaceSwitching: "exclude"});
    active.throwIfAborted();
    const [screen] = display.getVideoTracks();
    const audio = display.getAudioTracks();
    if (screen?.getCaptureHandle()?.handle !== handle || !audio.length) {
      throw new Error("请选择「此标签页」，并勾选共享标签页音频。");
    }

    const rate = player.playbackRate;
    const duration = player.duration;
    const prepared = await chrome.runtime.sendMessage({type: "vcl-youtube-capture-open", url, rate});
    if (!prepared?.id) throw new Error(prepared?.error || "无法启动音频采集。");
    id = prepared.id;
    active.throwIfAborted();
    if (player.currentTime > 0.1) {
      const start = AbortSignal.any([active, AbortSignal.timeout(8000)]);
      await new Promise((resolve, reject) => {
        start.addEventListener("abort", () => reject(new Error("无法回到视频开头。")), {once: true});
        player.addEventListener("seeked", resolve, {once: true, signal: start});
        player.currentTime = 0;
      });
    }
    active.throwIfAborted();

    const recorder = new MediaRecorder(new MediaStream(audio), {mimeType: "audio/webm;codecs=opus", audioBitsPerSecond: 64_000});
    let writing = Promise.resolve();
    let completed = false;
    let failure;
    function stop(error) {
      failure ??= error;
      if (recorder.state !== "inactive") recorder.stop();
    }
    const stopped = new Promise(resolve => recorder.addEventListener("stop", resolve, {once: true}));
    recorder.addEventListener("dataavailable", ({data}) => {
      if (!data.size || failure) return;
      const position = completed ? duration : player.currentTime;
      writing = writing.then(async () => {
        if (failure) return;
        const chunk = await vclCaptureBase64(data);
        await vclCaptureMessage("capture-chunk", {id, chunk, position, duration});
      }).catch(stop);
    });
    recorder.addEventListener("error", event => stop(event.error ?? new Error("采集音频失败。")));
    player.addEventListener("ended", () => {
      if (completed || playingAd()) return;
      completed = true;
      const finishing = vclCaptureMessage("capture-finishing", {id}).catch(stop);
      writing = Promise.all([writing, finishing]);
      stop();
    }, {capture: true, signal: active});
    const pause = () => { if (recorder.state === "recording") recorder.pause(); };
    player.addEventListener("pause", pause, {signal: active});
    player.addEventListener("waiting", pause, {signal: active});
    const resume = () => {
      if (!playingAd() && !player.paused && recorder.state === "paused") recorder.resume();
    };
    player.addEventListener("playing", resume, {signal: active});
    player.addEventListener("seeking", () => {
      if (!completed && !playingAd()) stop(new Error("采集已停止。请从头播放并保持时间连续。"));
    }, {signal: active});
    player.addEventListener("ratechange", () => {
      if (!completed && !playingAd() && player.playbackRate !== rate) {
        stop(new Error("采集已停止。请先选定倍速，再开始采集。"));
      }
    }, {signal: active});
    if (playerRoot) {
      const ads = new MutationObserver(() => playingAd() ? pause() : resume());
      ads.observe(playerRoot, {attributes: true, attributeFilter: ["class"]});
      active.addEventListener("abort", () => ads.disconnect(), {once: true});
    }
    const sharingEnded = () => { if (!completed) stop(new Error("标签页音频共享提前结束。")); };
    audio[0].addEventListener("ended", sharingEnded, {once: true, signal: active});
    screen.addEventListener("ended", sharingEnded, {once: true, signal: active});
    active.addEventListener("abort", () => { if (!completed) stop(active.reason); }, {once: true});
    recorder.start(1500);
    if (player.paused || player.readyState < 3) pause();
    onReady();
    await stopped;
    await writing;
    if (failure) throw failure;
    if (!completed) throw new Error("采集提前结束，尚未生成全片字幕。");
    await vclCaptureMessage("capture-seal", {id});
    sealed = true;
  } finally {
    lifetime.abort();
    for (const track of display?.getTracks() ?? []) track.stop();
    if (id && !sealed) await vclCaptureMessage("capture-abort", {id}).catch(() => {});
    devices.setCaptureHandleConfig({});
  }
}
