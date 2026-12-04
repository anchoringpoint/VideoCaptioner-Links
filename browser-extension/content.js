(() => {
  const LABEL = "复制字幕给 AI";
  const TRANSCRIBE = "后台下载并转录";
  const root = document.createElement("div");
  root.id = "vcl-copy-control";
  const copy = document.createElement("button");
  copy.type = "button";
  copy.textContent = LABEL;
  const copyLink = document.createElement("button");
  copyLink.type = "button";
  copyLink.textContent = "复制原视频链接";
  copyLink.className = "vcl-link";
  copyLink.hidden = true;
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "vcl-link";
  cancel.textContent = "取消转录";
  cancel.hidden = true;
  const status = document.createElement("span");
  status.setAttribute("role", "status");
  const progress = document.createElement("progress");
  progress.setAttribute("aria-label", "本地转录进度");
  progress.hidden = true;
  const metrics = document.createElement("span");
  metrics.className = "vcl-metrics";
  root.append(copy, copyLink, cancel, progress, status, metrics);

  let displayedKey = "";
  let activeRequest;
  let offerTranscription = false;
  let jobPhase;
  let recordedText;
  let recordedSource;
  let resultWarning;
  let scheduled = false;
  let playerAnchor;
  const playerResize = new ResizeObserver(scheduleRefresh);

  function currentVideo() {
    return vclVideoPage(location.href);
  }

  function setCopyLabel() {
    copy.textContent = recordedText
      ? (recordedSource === "site" ? LABEL : "复制转录字幕给 AI")
      : offerTranscription ? TRANSCRIBE : LABEL;
  }

  function applyLocalStatus(result) {
    if (result?.saved) {
      showJob({phase: "ready", ...result.saved, cached: true});
      return true;
    }
    if (result?.queued) {
      showJob({phase: "queued", running: result.queued === "running"});
      return true;
    }
    if (jobPhase === "queued") {
      showJob({phase: "error", message: "后台任务已结束，可在「提前转录」查看结果或重试。"});
    }
    return false;
  }

  async function loadLocalSubtitle(video, invalidate = false) {
    const result = await chrome.runtime.sendMessage({type: "vcl-subtitle-status", url: video.url}).catch(() => null);
    if (video.key !== displayedKey || video.key !== currentVideo()?.key
      || activeRequest || (copy.disabled && jobPhase !== "queued")) return;
    if (result && !result.error) {
      if (invalidate && !result.saved && recordedText) {
        recordedText = undefined;
        recordedSource = undefined;
        resultWarning = undefined;
        status.textContent = "";
        setCopyLabel();
      }
      applyLocalStatus(result);
    }
  }

  function refresh() {
    scheduled = false;
    const video = currentVideo();
    const key = video?.key ?? "";
    if (key !== displayedKey) {
      displayedKey = key;
      activeRequest?.abort();
      offerTranscription = false;
      copy.disabled = false;
      copy.textContent = LABEL;
      copyLink.hidden = !video?.watchLater;
      cancel.hidden = true;
      jobPhase = undefined;
      recordedText = undefined;
      recordedSource = undefined;
      resultWarning = undefined;
      status.textContent = "";
      metrics.textContent = "";
      progress.hidden = true;
      chrome.runtime.sendMessage({type: "vcl-video-navigated"}).catch(() => {});
      if (video) void loadLocalSubtitle(video);
    }
    const anchor = video && (document.querySelector(video.site === "youtube"
      ? "ytd-watch-flexy #player, ytd-watch-flexy #player-container-outer, ytd-player"
      : "#playerWrap, #bilibili-player, .bpx-player-container") ?? document.querySelector("video"));
    if (anchor !== playerAnchor) {
      playerResize.disconnect();
      if (anchor) playerResize.observe(anchor);
      playerAnchor = anchor;
    }
    if (video) {
      if (video.watchLater && !copy.disabled) copyLink.hidden = false;
      placeControls(anchor);
    } else root.remove();
  }

  function placeControls(anchor) {
    const box = anchor?.getBoundingClientRect();
    const anchored = Boolean(box?.width && box.height);
    const width = anchored ? Math.min(124, Math.floor(box.left) - 16) : 0;
    const beside = width >= 66;
    root.hidden = Boolean(document.fullscreenElement) || (beside && box.bottom <= 72);
    root.classList.toggle("vcl-side", beside);
    root.classList.toggle("vcl-floating", !anchored);
    if (beside) {
      root.style.left = `${Math.round(box.left) - width - 8}px`;
      root.style.top = `${Math.max(72, Math.round(box.top))}px`;
      root.style.width = `${width}px`;
    } else {
      root.style.removeProperty("left");
      root.style.removeProperty("top");
      root.style.removeProperty("width");
    }
    if (anchored && !beside) {
      if (anchor.nextElementSibling !== root) anchor.after(root);
    } else if (root.parentNode !== document.body) {
      document.body.append(root);
    }
  }

  function scheduleRefresh() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(refresh);
  }

  function waitFor(find, milliseconds, signal) {
    return new Promise((resolve, reject) => {
      const finish = (value, error) => {
        clearTimeout(timeout);
        observer.disconnect();
        signal.removeEventListener("abort", abort);
        if (error) reject(error);
        else resolve(value);
      };
      const check = () => {
        const value = find();
        if (value) finish(value);
      };
      const abort = () => finish(null, signal.reason);
      const observer = new MutationObserver(check);
      const timeout = setTimeout(() => finish(null), milliseconds);
      if (signal.aborted) {
        abort();
      } else {
        signal.addEventListener("abort", abort, {once: true});
        observer.observe(document.body, {childList: true, subtree: true, attributes: true});
        check();
      }
    });
  }

  function youtubeTranscript() {
    const segments = [...document.querySelectorAll(
      "ytd-transcript-segment-renderer, transcript-segment-view-model",
    )];
    const lines = segments.filter(segment => segment.getClientRects().length > 0)
      .map(segment => segment.querySelector(
        '.segment-text, #segment-text, span[role="text"]:not(.ytwTranscriptSegmentViewModelTimestampA11yLabel)',
      )?.textContent.trim())
      .filter(Boolean);
    return lines.length ? lines.join("\n") : null;
  }

  async function readYouTube(video, signal) {
    const watch = await waitFor(() => {
      const page = document.querySelector("ytd-watch-flexy");
      const pageId = page?.getAttribute("video-id");
      const title = page?.querySelector("ytd-watch-metadata h1");
      return title?.textContent.trim() && (!pageId || pageId === video.key) ? page : null;
    }, 5000, signal);
    if (!watch) throw new Error("YouTube 播放页还在加载，请重试。");

    const expand = watch.querySelector("#description-inline-expander #expand");
    if (expand?.getClientRects().length) expand.click();
    let transcript = youtubeTranscript();
    if (!transcript) {
      const transcriptButton = await waitFor(() =>
        watch.querySelector("ytd-video-description-transcript-section-renderer button")
        ?? [...watch.querySelectorAll("#description button")].find(button =>
          /^(show transcript|显示文字稿|显示转录稿|顯示轉錄稿|顯示文字稿)$/i.test(button.textContent.trim())),
      2500, signal);
      if (!transcriptButton) throw new Error("YouTube 未显示此视频的文字稿入口。");
      transcriptButton.click();
      transcript = await waitFor(youtubeTranscript, 10000, signal);
      if (!transcript) throw new Error("YouTube 文字稿暂未加载，请重试。");
    }

    const description = watch.querySelector("#description-inline-expander #expanded #description")
      ?? watch.querySelector("#description-inline-expander #expanded");
    return {
      title: watch.querySelector("ytd-watch-metadata h1").textContent,
      description: description?.innerText || document.querySelector('meta[name="description"]')?.content,
      transcript,
    };
  }

  function formatVideo(video) {
    const title = typeof video.title === "string" ? video.title.trim() : "";
    const description = typeof video.description === "string" ? video.description.trim() : "";
    const sections = title ? [title] : [];
    if (description && description !== "-") sections.push(`简介\n${description}`);
    sections.push(`字幕\n${video.transcript}`);
    return sections.join("\n\n");
  }

  function currentMetadata() {
    const youtube = location.hostname === "www.youtube.com";
    const title = document.querySelector(youtube ? "ytd-watch-metadata h1" : "h1.video-title, #viewbox_report h1");
    const description = document.querySelector(youtube
      ? "#description-inline-expander #expanded #description"
      : "#v_desc .desc-info-text, #v_desc");
    return {
      title: title?.textContent || document.querySelector('meta[property="og:title"]')?.content,
      description: description?.innerText || document.querySelector('meta[name="description"]')?.content,
    };
  }

  function updateProgress(message) {
    const processing = message.phase === "processing";
    const downloading = message.phase === "downloading";
    progress.hidden = !processing && !downloading;
    if (message.total && (processing || downloading)) {
      progress.max = message.total;
      progress.value = downloading ? message.received : message.completed;
    } else {
      progress.removeAttribute("value");
    }
    if (downloading) {
      const bytes = (message.received / 1024 ** 2).toFixed(1);
      metrics.textContent = message.total
        ? `已下载 ${Math.floor(100 * message.received / message.total)}% · ${bytes} MB` : `已下载 ${bytes} MB`;
    } else if (processing && message.total) {
      const seconds = message.remainingSeconds;
      const estimate = seconds >= 60 ? `${Math.ceil(seconds / 60)} 分钟` : `${seconds} 秒`;
      metrics.textContent = [
        `已处理 ${message.completed}/${message.total} 段`,
        message.failed ? `${message.failed} 段失败` : "",
        seconds > 0 ? `约剩 ${estimate}` : "",
      ].filter(Boolean).join(" · ");
    } else {
      metrics.textContent = "";
    }
  }

  function showJob(message) {
    jobPhase = message.phase;
    if (jobPhase === "ready") {
      recordedSource = message.source;
      const fallback = currentMetadata();
      recordedText = formatVideo({
        title: message.title || fallback.title, description: message.description || fallback.description,
        transcript: message.transcript,
      });
    }
    const foreground = ["resolving", "downloading", "processing"].includes(jobPhase);
    copy.disabled = foreground || jobPhase === "queued";
    setCopyLabel();
    cancel.hidden = !foreground;
    copyLink.hidden = foreground || (!currentVideo()?.watchLater && !offerTranscription);
    resultWarning = [
      message.failed ? `${message.failed} 段转录失败。` : "",
      message.incomplete ? `${message.incomplete} 段识别出现重复，可能漏句。` : "",
    ].filter(Boolean).join(" ");
    const text = {
      resolving: "正在查找可下载的音轨…",
      downloading: "正在后台下载音轨…",
      queued: message.running ? "正在后台提前转录，完成后可复制全文。" : "已加入后台转录队列。",
      ready: resultWarning ? `${resultWarning} 已识别的字幕仍可复制。`
        : message.storageWarning || (message.cached ? "字幕已保存在本机，可直接复制。" : "本地转录完成，可复制给 AI Chat。"),
      canceled: "已取消本地转录。",
      error: message.message,
    }[jobPhase] ?? "";
    const step = {
      decoding: "正在解码已下载的音轨…", loading: "正在加载本地语音模型…", recognizing: "正在识别语音…",
      retrying: "检测到重复，正在用短段重识别…",
      recovering: "识别超时，正在重试这一段…",
    }[message.step];
    const nextStatus = step || text;
    if (status.textContent !== nextStatus) status.textContent = nextStatus;
    updateProgress(message);
  }

  chrome.runtime.onMessage.addListener((message, sender) => {
    if (sender.id !== chrome.runtime.id) return;
    const video = currentVideo();
    if (!video) return;
    if (message?.type === "vcl-transcription-state" && message.url === video.url) {
      showJob(message);
    } else if (message?.type === "vcl-start-from-toolbar" && !copy.disabled && !recordedText) {
      void startTranscription(video);
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    const video = currentVideo();
    const syncChanged = changes.watchLaterSync
      && changes.watchLaterSync.oldValue?.ok !== changes.watchLaterSync.newValue?.ok;
    if (video && changes.subtitleCacheChangedAt) void loadLocalSubtitle(video, true);
    else if (video?.site === "bilibili" && (changes.watchLaterQueue || changes.watchLaterAuto || syncChanged)) {
      void loadLocalSubtitle(video);
    }
  });

  async function startTranscription(video) {
    offerTranscription = true;
    showJob({phase: "resolving"});
    const result = await chrome.runtime.sendMessage({type: "vcl-transcribe", url: video.url})
      .catch(() => ({error: "无法连接后台转录，请重试。"}));
    if (currentVideo()?.key === video.key && jobPhase !== "canceled" && !result?.ok && !result?.canceled) {
      if (!applyLocalStatus(result)) {
        showJob({phase: "error", message: result?.error ?? "无法启动后台转录，请重试。"});
      }
    }
  }

  cancel.addEventListener("click", async () => {
    const url = currentVideo()?.url;
    await chrome.runtime.sendMessage({type: "vcl-cancel-transcription", url}).catch(() => {});
    if (url === currentVideo()?.url && copy.disabled) showJob({phase: "canceled"});
  });

  copy.addEventListener("click", async () => {
    const video = currentVideo();
    if (!video || copy.disabled) return;
    if (recordedText) {
      try {
        await navigator.clipboard.writeText(recordedText);
        status.textContent = resultWarning
          ? `已复制部分字幕。 ${resultWarning}`
          : "已复制转录字幕，可粘贴到 AI Chat。";
      } catch {
        status.textContent = "请让视频标签页保持在前台，然后重试。";
      }
      return;
    }
    if (offerTranscription) {
      await startTranscription(video);
      return;
    }
    const request = new AbortController();
    activeRequest = request;
    copy.disabled = true;
    copy.textContent = "正在读取字幕…";
    copyLink.hidden = !video.watchLater;
    status.textContent = "";
    try {
      let result;
      if (video.site === "youtube") {
        result = await readYouTube(video, request.signal);
      } else {
        const local = await chrome.runtime.sendMessage({type: "vcl-subtitle-status", url: video.url}).catch(() => null);
        if (request.signal.aborted || currentVideo()?.key !== video.key) return;
        if (local?.queued) {
          activeRequest = undefined;
          applyLocalStatus(local);
          return;
        }
        if (local?.saved) {
          applyLocalStatus(local);
          result = local.saved;
        } else {
          const response = await chrome.runtime.sendMessage({type: "videocaptioner:read-bilibili"});
          if (response?.error) throw new Error(response.error);
          result = response?.video;
        }
      }
      if (request.signal.aborted || currentVideo()?.key !== video.key) return;
      if (!result?.transcript) throw new Error("未读取到可复制的字幕。");
      await navigator.clipboard.writeText(formatVideo(result));
      status.textContent = "已复制，可粘贴到 AI Chat。";
    } catch (error) {
      if (request.signal.aborted || currentVideo()?.key !== video.key) return;
      if (error.name === "NotAllowedError") {
        status.textContent = "请让视频标签页保持在前台，然后重试。";
      } else {
        activeRequest = undefined;
        await startTranscription(video);
        return;
      }
      copyLink.hidden = false;
    } finally {
      if (activeRequest === request) {
        activeRequest = undefined;
        copy.disabled = false;
        setCopyLabel();
      }
    }
  });

  copyLink.addEventListener("click", async () => {
    const video = currentVideo();
    if (!video) return;
    try {
      await navigator.clipboard.writeText(video.url);
      status.textContent = "已复制原视频链接。";
    } catch {
      status.textContent = "请让视频标签页保持在前台，然后重试。";
    }
  });

  const observer = new MutationObserver(scheduleRefresh);
  observer.observe(document.body, {childList: true, subtree: true});
  document.addEventListener("yt-navigate-finish", scheduleRefresh);
  document.addEventListener("fullscreenchange", scheduleRefresh);
  window.addEventListener("popstate", scheduleRefresh);
  window.addEventListener("hashchange", scheduleRefresh);
  window.addEventListener("scroll", scheduleRefresh, {capture: true, passive: true});
  window.addEventListener("resize", scheduleRefresh);
  refresh();
})();
