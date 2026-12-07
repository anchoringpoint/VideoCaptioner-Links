(() => {
  const LABEL = "复制字幕给 AI";
  const BACKGROUND_REPLY_TIMEOUT_MS = 28_000;
  const WATCH_LATER_ITEM = ".action-list-item-wrap, .actionlist-item-inner";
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
  const retry = document.createElement("details");
  retry.className = "vcl-retry";
  retry.hidden = true;
  const retrySummary = document.createElement("summary");
  retrySummary.textContent = "重新转录";
  const retryLanguage = document.createElement("select");
  retryLanguage.setAttribute("aria-label", "重新转录的音轨语言");
  for (const [value, label] of [["auto", "自动识别"], ["zh", "中文"], ["ja", "日语"], ["en", "英语"]]) {
    retryLanguage.add(new Option(label, value));
  }
  const retryStart = document.createElement("button");
  retryStart.type = "button";
  retryStart.textContent = "开始转录";
  retry.append(retrySummary, retryLanguage, retryStart);
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "vcl-link";
  cancel.textContent = "取消转录";
  cancel.hidden = true;
  const modelSetup = document.createElement("button");
  modelSetup.type = "button";
  modelSetup.className = "vcl-link";
  modelSetup.textContent = "安装语音模型";
  modelSetup.hidden = true;
  const status = document.createElement("span");
  status.setAttribute("role", "status");
  const progress = document.createElement("progress");
  progress.setAttribute("aria-label", "本地转录进度");
  progress.hidden = true;
  const metrics = document.createElement("span");
  metrics.className = "vcl-metrics";
  root.append(copy, copyLink, retry, cancel, modelSetup, progress, status, metrics);

  let displayedKey = "";
  let watchLaterSelection;
  let activeRequest;
  let offerTranscription = false;
  let jobPhase;
  let recordedSubtitle;
  let scheduled = false;
  let playerAnchor;
  const playerResize = new ResizeObserver(scheduleRefresh);

  function currentVideo() {
    const video = vclVideoPage(location.href);
    if (!watchLaterSelection) return video;
    if (vclWatchLaterPage(new URL(location.href))
      && (!video || (watchLaterSelection.target
        ? !matchesWatchLaterTarget(video, watchLaterSelection.target)
        : video.key === watchLaterSelection.previousKey))) return null;
    watchLaterSelection = undefined;
    return video;
  }

  function matchesWatchLaterTarget(video, target) {
    if (video.url === target.url) return true;
    // Watch Later addresses can include both the BV and AV identifiers.
    const page = new URL(location.href);
    const aid = page.searchParams.get("oid") || page.searchParams.get("aid");
    const alias = aid && `av${aid.replace(/^av/, "")}`;
    const targetUrl = new URL(target.url);
    const id = targetUrl.pathname.split("/")[2];
    return (id === alias || id === page.searchParams.get("bvid"))
      && targetUrl.search === new URL(video.url).search;
  }

  function watchLaterTarget(event, item, part) {
    const link = event.target.closest("a[href]");
    const linked = vclVideoPage(link?.href);
    if (linked?.site === "bilibili" && (!part || new URL(linked.url).search)) return linked;
    const storedId = item?.getAttribute("data-key") || item?.getAttribute("data-bvid");
    if (!/^(?:BV[0-9A-Za-z]+|av[1-9]\d*)$/.test(storedId ?? "")) return null;
    const parts = part?.parentElement.querySelectorAll(":scope > .multip-list-item");
    const number = parts ? Array.from(parts).indexOf(part) + 1 : 1;
    return vclVideoPage(`https://www.bilibili.com/video/${storedId}/?p=${number}`);
  }

  async function sendBackground(message) {
    return chrome.runtime.sendMessage(message);
  }

  function rememberSubtitle(result, video) {
    if (!video) return;
    const fallback = video.watchLater ? {} : currentMetadata();
    recordedSubtitle = {
      key: video.key,
      source: result.source,
      language: result.transcriptionLanguage ?? result.source,
      warning: subtitleWarning(result),
      text: formatVideo({
        title: result.title ?? fallback.title, description: result.description ?? fallback.description,
        transcript: result.transcript,
      }),
    };
  }

  function updateRetry() {
    retry.hidden = copy.disabled || !recordedSubtitle || recordedSubtitle.source === "site";
    if (retry.hidden) retry.open = false;
  }

  async function copyRecorded(video) {
    const record = recordedSubtitle;
    if (record?.key !== video.key) return;
    try {
      if (!await copySubtitleText(record.text, video.key) || currentVideo()?.key !== video.key) return;
      status.textContent = record.warning ? `已复制部分字幕。 ${record.warning}` : "已复制，可粘贴到 AI Chat。";
    } catch {
      if (currentVideo()?.key === video.key) status.textContent = "请让视频标签页保持在前台，然后重试。";
    }
  }

  function subtitleWarning(result) {
    return result.degradedSegments ? `${result.degradedSegments} 段识别异常，已在字幕中标注。` : "";
  }

  async function loadLocalSubtitle(video, invalidate = false) {
    const result = await sendBackground({type: "vcl-subtitle-status", url: video.url}).catch(() => null);
    if (video.key !== displayedKey || video.key !== currentVideo()?.key
      || activeRequest || (copy.disabled && jobPhase !== "queued")) return;
    if (result && !result.error) {
      if (result.saved) {
        if (jobPhase === "queued") showJob({phase: "ready", ...result.saved});
        else rememberSubtitle(result.saved, video);
      } else if (invalidate && recordedSubtitle) {
        recordedSubtitle = undefined;
        status.textContent = "";
      } else if (jobPhase === "queued" && !result.queued) {
        showJob({phase: "error", message: "后台任务未完成，可重试或在扩展选项查看详情。"});
      }
      updateRetry();
    }
  }

  function refresh() {
    scheduled = false;
    const video = currentVideo();
    const page = watchLaterSelection ? {site: "bilibili", watchLater: true} : video;
    const key = watchLaterSelection ? null : video?.key ?? "";
    if (key !== displayedKey) {
      displayedKey = key;
      activeRequest?.abort();
      activeRequest = undefined;
      offerTranscription = false;
      copy.disabled = Boolean(watchLaterSelection);
      copy.textContent = LABEL;
      copyLink.hidden = !page?.watchLater;
      cancel.hidden = true;
      modelSetup.hidden = true;
      jobPhase = undefined;
      recordedSubtitle = undefined;
      updateRetry();
      status.textContent = watchLaterSelection ? "正在切换视频，地址更新后可复制字幕。" : "";
      metrics.textContent = "";
      progress.hidden = true;
      void sendBackground({type: "vcl-video-navigated"}).catch(() => {});
      if (video) void loadLocalSubtitle(video);
    }
    const anchor = page && (document.querySelector(page.site === "youtube"
      ? "ytd-watch-flexy #player, ytd-watch-flexy #player-container-outer, ytd-player"
      : "#playerWrap, #bilibili-player, .bpx-player-container") ?? document.querySelector("video"));
    if (anchor !== playerAnchor) {
      playerResize.disconnect();
      if (anchor) playerResize.observe(anchor);
      playerAnchor = anchor;
    }
    if (page) {
      if (page.watchLater) copyLink.hidden = false;
      placeControls(anchor);
    }
    else root.remove();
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

  async function copySubtitleText(text, videoKey) {
    let language = vclDefaultAiAnswerLanguage;
    try {
      const {aiAnswerLanguage} = await chrome.storage.local.get("aiAnswerLanguage");
      language = vclAiAnswerLanguage(aiAnswerLanguage);
    } catch {
      // Keep cached subtitles copyable if extension storage is temporarily unavailable.
    }
    if (currentVideo()?.key !== videoKey) return false;
    await navigator.clipboard.writeText(`${text}\n\n用${vclAiAnswerLanguages.get(language).promptName}回答`);
    return true;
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
        message.resumed ? `已续接 ${message.resumed} 段` : "",
        message.degraded ? `${message.degraded} 段异常` : "",
        seconds > 0 ? `约剩 ${estimate}` : "",
      ].filter(Boolean).join(" · ");
    } else {
      metrics.textContent = "";
    }
  }

  function showJob(message) {
    jobPhase = message.phase;
    if (jobPhase === "ready") rememberSubtitle(message, currentVideo());
    const foreground = ["resolving", "downloading", "processing"].includes(jobPhase);
    copy.disabled = foreground || ["checking", "priority", "queued"].includes(jobPhase);
    copy.textContent = jobPhase === "checking" ? "正在读取字幕…" : LABEL;
    cancel.hidden = !foreground && !["checking", "priority"].includes(jobPhase);
    modelSetup.hidden = jobPhase !== "model-required";
    copyLink.hidden = !currentVideo()?.watchLater && !offerTranscription && !["error", "canceled"].includes(jobPhase);
    const warning = subtitleWarning(message);
    updateRetry();
    const text = {
      checking: "正在检查本机缓存和站内字幕…",
      priority: "已优先安排，等待转录开始…",
      resolving: "优先处理当前视频，正在查找音轨…",
      downloading: "优先转录 · 正在下载音轨…",
      queued: message.running ? "当前视频正在转录，完成后可复制全文。" : "已加入后台转录队列。",
      ready: warning ? `${warning} 已识别的字幕仍可复制。`
        : message.storageWarning || "字幕已就绪，可点击复制。",
      canceled: message.message || "已取消本次请求。",
      error: message.message,
      "model-required": message.message,
    }[jobPhase] ?? "";
    const step = {
      decoding: "正在解码已下载的音轨…", loading: "正在加载本地语音模型…", recognizing: "正在识别语音…",
      resuming: "正在从已保存的片段继续…", cooling: "低占用等待…",
    }[message.step];
    const nextStatus = step && foreground ? `优先转录 · ${step}` : step || text;
    if (status.textContent !== nextStatus) status.textContent = nextStatus;
    updateProgress(message);
  }

  chrome.runtime.onMessage.addListener((message, sender) => {
    if (sender.id !== chrome.runtime.id) return;
    const video = currentVideo();
    if (!video) return;
    if (message?.type === "vcl-transcription-state" && message.url === video.url) {
      showJob(message);
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    const video = currentVideo();
    const syncChanged = changes.watchLaterSync
      && changes.watchLaterSync.oldValue?.ok !== changes.watchLaterSync.newValue?.ok;
    if (video && (changes.subtitleCacheChangedAt || changes.transcriptionLanguage)) void loadLocalSubtitle(video, true);
    else if (video?.site === "bilibili" && (changes.watchLaterQueue || changes.watchLaterAuto || syncChanged)) {
      void loadLocalSubtitle(video);
    }
  });

  async function startTranscription(video, copySaved = false, language) {
    const request = new AbortController();
    activeRequest = request;
    offerTranscription = true;
    showJob({phase: video.site === "bilibili" ? "checking" : "resolving"});
    let result;
    let timer;
    try {
      result = await Promise.race([
        sendBackground({type: "vcl-transcribe", url: video.url, language}),
        new Promise(resolve => {
          timer = setTimeout(() => resolve({error: "读取字幕超时，可重试。"}), BACKGROUND_REPLY_TIMEOUT_MS);
        }),
      ]);
    } catch (error) {
      result = {error: !chrome.runtime?.id || /extension context invalidated/i.test(error.message)
        ? "扩展已重新加载，请刷新当前视频页。"
        : "无法连接后台转录，请重试。"};
    } finally {
      clearTimeout(timer);
    }
    if (activeRequest !== request) return;
    activeRequest = undefined;
    if (currentVideo()?.key !== video.key || result?.ok) return;
    if (result?.saved) {
      showJob({phase: "ready", ...result.saved});
      if (copySaved) await copyRecorded(video);
    } else if (result?.queued) {
      showJob({phase: "queued", running: result.queued === "running"});
      void loadLocalSubtitle(video);
    } else if (result?.priority) {
      if (["checking", "resolving"].includes(jobPhase)) showJob({phase: "priority"});
    } else if (result?.canceled) {
      showJob({phase: "canceled", message: result.message ?? "本次读取已结束，可以重试。"});
    } else if (["checking", "resolving"].includes(jobPhase)) {
      showJob({phase: "error", message: result?.error ?? "扩展后台没有返回结果，请刷新当前视频页后重试。"});
    }
  }

  retrySummary.addEventListener("click", () => {
    if (!retry.open) retryLanguage.value = "auto";
  });
  modelSetup.addEventListener("click", event => {
    const video = currentVideo();
    if (!event.isTrusted || !video) return;
    void sendBackground({type: "vcl-open-model-settings", url: video.url}).catch(() => {});
  });
  retryStart.addEventListener("click", event => {
    const video = currentVideo();
    if (!event.isTrusted || !video || retry.hidden || recordedSubtitle?.key !== video.key) return;
    void startTranscription(video, false, retryLanguage.value);
  });

  cancel.addEventListener("click", () => {
    const url = currentVideo()?.url;
    if (!url) return;
    activeRequest?.abort();
    activeRequest = undefined;
    showJob({phase: "canceled"});
    void sendBackground({type: "vcl-cancel-transcription", url}).catch(() => {});
  });

  copy.addEventListener("click", async () => {
    // pushState can change the address before the next scheduled refresh.
    if ((currentVideo()?.key ?? (watchLaterSelection ? null : "")) !== displayedKey) refresh();
    const video = currentVideo();
    if (!video || copy.disabled) return;
    if (recordedSubtitle?.key === video.key) {
      await copyRecorded(video);
      return;
    }
    if (video.site === "bilibili") {
      await startTranscription(video, true);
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
      const result = await readYouTube(video, request.signal);
      if (request.signal.aborted || currentVideo()?.key !== video.key) return;
      if (!result?.transcript) throw new Error("未读取到可复制的字幕。");
      if (!await copySubtitleText(formatVideo(result), video.key)) return;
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
        copy.textContent = LABEL;
      }
    }
  });

  copyLink.addEventListener("click", async () => {
    const video = currentVideo() ?? watchLaterSelection?.target;
    if (!video) return;
    try {
      await navigator.clipboard.writeText(video.url);
      status.textContent = "已复制原视频链接。";
    } catch {
      status.textContent = "请让视频标签页保持在前台，然后重试。";
    }
  });

  document.addEventListener("click", event => {
    const video = vclVideoPage(location.href);
    if (!video?.watchLater || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey
      || !(event.target instanceof Element)) return;
    const item = event.target.closest(WATCH_LATER_ITEM);
    const part = event.target.closest(".multip-list-item");
    const entryClick = item && (part || item.contains(event.target.closest(".main")))
      && !event.target.closest(".del-btn, a[target='_blank']");
    const playerSwitch = event.target.closest(".bpx-player-ctrl-prev, .bpx-player-ctrl-next");
    if (!entryClick && (!playerSwitch || playerSwitch.matches(".bpx-state-disabled, [aria-disabled='true'], :disabled"))) return;
    const target = entryClick ? watchLaterTarget(event, item, part) : null;
    if (target && matchesWatchLaterTarget(video, target)) {
      if (watchLaterSelection) {
        watchLaterSelection = undefined;
        refresh();
      }
      return;
    }
    if (!target && part?.classList.contains("multip-list-item-active")) return;
    watchLaterSelection = {previousKey: video.key, target};
    refresh();
    void sendBackground({type: "vcl-cancel-transcription", url: video.url}).catch(() => {});
  }, {capture: true});

  const observer = new MutationObserver(scheduleRefresh);
  observer.observe(document.body, {childList: true, subtree: true});
  document.addEventListener("yt-navigate-finish", scheduleRefresh);
  document.addEventListener("fullscreenchange", scheduleRefresh);
  window.addEventListener("popstate", scheduleRefresh);
  window.addEventListener("hashchange", scheduleRefresh);
  window.navigation?.addEventListener("currententrychange", scheduleRefresh);
  window.addEventListener("scroll", scheduleRefresh, {capture: true, passive: true});
  window.addEventListener("resize", scheduleRefresh);
  refresh();
})();
