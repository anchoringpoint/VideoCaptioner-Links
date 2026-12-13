(() => {
  if (globalThis.vclContentActive) return;
  globalThis.vclContentActive = true;
  const previousControl = document.getElementById("vcl-copy-control");
  if (previousControl) {
    previousControl.removeAttribute("id");
    previousControl.setAttribute("data-vcl-retired", "");
    previousControl.remove();
  }
  const LABEL = "复制视频字幕";
  const BACKGROUND_REPLY_TIMEOUT_MS = 28_000;
  const WATCH_LATER_ITEM = ".action-list-item-wrap, .actionlist-item-inner";
  const countFormat = new Intl.NumberFormat("zh-CN");
  const root = document.createElement("div");
  root.id = "vcl-copy-control";
  const toolbar = document.createElement("div");
  toolbar.className = "vcl-toolbar";
  toolbar.setAttribute("role", "group");
  toolbar.setAttribute("aria-label", "视频字幕工具");
  const copy = document.createElement("button");
  copy.type = "button";
  copy.textContent = LABEL;
  copy.className = "vcl-secondary";
  const summarize = document.createElement("button");
  summarize.type = "button";
  summarize.textContent = "用 AI 总结";
  summarize.className = "vcl-primary";
  const transcribe = document.createElement("button");
  transcribe.type = "button";
  transcribe.className = "vcl-secondary";
  transcribe.textContent = "本地转录";
  transcribe.hidden = true;
  const more = document.createElement("details");
  more.className = "vcl-more";
  const moreSummary = document.createElement("summary");
  moreSummary.textContent = "▾";
  moreSummary.setAttribute("aria-label", "更多字幕操作");
  const menu = document.createElement("div");
  menu.className = "vcl-panel vcl-menu";
  more.append(moreSummary, menu);
  toolbar.append(summarize, copy, transcribe, more);
  const copyLink = document.createElement("button");
  copyLink.type = "button";
  copyLink.textContent = "复制原视频链接";
  const retry = document.createElement("details");
  retry.className = "vcl-retry";
  retry.hidden = true;
  const retrySummary = document.createElement("summary");
  retrySummary.textContent = "重新转录";
  const languages = document.createElement("div");
  languages.className = "vcl-panel vcl-menu";
  const recovery = document.createElement("div");
  recovery.className = "vcl-recovery";
  recovery.hidden = true;
  const retryRead = document.createElement("button");
  retryRead.type = "button";
  retryRead.textContent = "重读站内字幕";
  retryRead.addEventListener("click", event => {
    if (event.isTrusted) retrySubtitles();
  });
  const retryAudio = document.createElement("button");
  retryAudio.type = "button";
  retryAudio.textContent = "用语音生成字幕";
  retryAudio.addEventListener("click", event => {
    if (event.isTrusted) retrySubtitles("auto");
  });
  recovery.append(retryRead, retryAudio);
  for (const [language, label] of [["auto", "自动识别"], ["zh", "中文"], ["ja", "日语"], ["en", "英语"]]) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", event => {
      if (event.isTrusted) retrySubtitles(language);
    });
    languages.append(button);
  }
  retry.append(retrySummary, languages);
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "vcl-text-button";
  cancel.textContent = "取消转录";
  cancel.hidden = true;
  const status = document.createElement("span");
  status.setAttribute("role", "status");
  const statusLine = document.createElement("div");
  statusLine.className = "vcl-status-line";
  const statusText = document.createElement("div");
  statusText.className = "vcl-status-text";
  const progress = document.createElement("progress");
  progress.setAttribute("aria-label", "本地转录进度");
  progress.hidden = true;
  const metrics = document.createElement("span");
  metrics.className = "vcl-metrics";
  const modelCard = document.createElement("section");
  modelCard.className = "vcl-model-card";
  modelCard.hidden = true;
  const modelHeading = document.createElement("strong");
  modelHeading.textContent = "首次转录需下载语音模型";
  const modelHint = document.createElement("p");
  modelHint.textContent = "约 240 MB，纯本地运行。下载校验后自动转录当前视频。";
  const modelSource = document.createElement("select");
  modelSource.setAttribute("aria-label", "模型下载源");
  modelSource.add(new Option("HF-Mirror", "mirror"));
  modelSource.add(new Option("Hugging Face", "huggingface"));
  const modelStart = document.createElement("button");
  modelStart.type = "button";
  modelStart.textContent = "立即后台下载";
  modelCard.append(modelHeading, modelHint, modelSource, modelStart);
  const notes = document.createElement("details");
  notes.className = "vcl-notes";
  const noteSummary = document.createElement("summary");
  noteSummary.textContent = "导出 Markdown 笔记";
  notes.append(noteSummary);
  for (const [kind, label] of [["copy", "复制 Markdown"], ["file", "下载 .md 文件"], ["obsidian", "打开 Obsidian"]]) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", event => {
      if (!event.isTrusted || copy.disabled) return;
      dismiss(more);
      void useSubtitles(`note-${kind}`);
    });
    notes.append(button);
  }
  const collection = document.createElement("button");
  collection.type = "button";
  collection.textContent = "批量处理多 P / 合集";
  const episodeLinks = "#multi_page a[href], .video-pod a[href], .multip-list-item a[href], .collection-list a[href]";
  collection.addEventListener("click", async event => {
    if (!event.isTrusted) return;
    dismiss(more);
    const selector = vclCollectionPage(location.href) ? `${episodeLinks}, .action-list-item-wrap a[href], .video-list a[href], .items a[href]` : episodeLinks;
    const links = document.querySelectorAll(selector);
    const visible = Array.from(links, link => ({url: link.href, title: link.title || link.textContent}));
    try {
      const response = await sendBackground({type: "vcl-open-collection", visible});
      if (response !== true) status.textContent = response?.error || "暂时无法打开合集面板。";
    } catch {
      status.textContent = "无法连接扩展后台，请刷新播放页。";
    }
  });
  const batchSpace = document.createElement("button");
  batchSpace.type = "button";
  batchSpace.textContent = "去该 UP 主空间批量成组";
  batchSpace.addEventListener("click", async event => {
    if (!event.isTrusted || currentVideo()?.site !== "bilibili") return;
    dismiss(more);
    try {
      const result = await sendBackground({type: "vcl-batch-open-space"});
      if (result !== true) throw new Error(result?.error || "无法打开 UP 主空间。");
    } catch (error) { status.textContent = error.message; }
  });
  menu.append(notes, batchSpace, copyLink);
  statusText.append(status, metrics);
  statusLine.append(statusText, retry, cancel);
  root.append(toolbar, statusLine, recovery, progress, modelCard);

  let displayedKey = "";
  let watchLaterSelection;
  let activeRequest;
  let offerTranscription = false;
  let youtubeAudioUnavailable = false;
  let youtubePlaybackBlocked = false;
  let playbackCapture;
  let jobPhase;
  let recordedSubtitle;
  let pendingAction;
  let failedAction;
  let modelLanguage;
  let aiPlatform = "deepseek";
  let scheduled = false;
  let needsRefresh = false;
  let playerAnchor;
  let activeSite;
  let copyFeedback;
  const playerResize = new ResizeObserver(schedulePlacement);
  const biliHeaderSelector = ".video-info-container, #viewbox_report";
  const biliAnchorSelector = `${biliHeaderSelector}, #playerWrap`;
  const youtubeHostSelector = "ytd-watch-metadata, #above-the-fold, #below";
  const collectionSelector = "#multi_page, .video-pod, .action-list-item-wrap";
  summarize.title = summarize.textContent;
  copy.title = LABEL;
  void chrome.storage.local.get("aiSummaryPlatform").then(settings => {
    if (vclAiPlatforms.has(settings.aiSummaryPlatform)) aiPlatform = settings.aiSummaryPlatform;
  }).catch(() => {});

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
      stats: subtitleStats(result),
      note: {...result, url: video.url, platform: video.site === "youtube" ? "YouTube" : "Bilibili",
        title: result.title ?? fallback.title, author: result.author ?? fallback.author,
        description: result.description ?? fallback.description},
      text: formatVideo({
        title: result.title ?? fallback.title, description: result.description ?? fallback.description,
        transcript: result.transcript,
      }),
    };
  }

  function subtitleStats(result) {
    const count = result.transcript?.replace(/\s/g, "").length;
    const site = result.source === "site";
    const countText = count ? `${countFormat.format(count)} 字` : "";
    const detail = !site && Number.isFinite(result.elapsedMs)
      ? `${(result.elapsedMs / 1000).toFixed(1)} 秒` : countText;
    return {source: site ? "站内字幕" : "本地字幕", detail};
  }

  function showSubtitleStats({source, detail}) {
    const label = document.createElement("span");
    label.className = "vcl-subtitle-source";
    label.textContent = source;
    metrics.replaceChildren(label);
    if (detail) {
      const value = document.createElement("span");
      value.textContent = detail;
      metrics.append(value);
    }
  }

  function updateRetry() {
    const video = currentVideo();
    const failed = Boolean(failedAction && failedAction.key === video?.key);
    recovery.hidden = copy.disabled || !failed || youtubePlaybackBlocked;
    retryRead.hidden = video?.site !== "bilibili";
    retry.hidden = copy.disabled || failed || !recordedSubtitle?.warning;
    if (retry.hidden) retry.open = false;
    transcribe.hidden = video?.site !== "youtube" || Boolean(recordedSubtitle);
    transcribe.disabled = copy.disabled;
    transcribe.textContent = youtubePlaybackBlocked ? "从头采集字幕"
      : youtubeAudioUnavailable ? "导入文件转录" : "本地转录";
    for (const button of notes.querySelectorAll("button")) button.disabled = copy.disabled;
  }

  function retrySubtitles(language) {
    const video = currentVideo();
    if (copy.disabled || !video) return;
    if (!recovery.hidden && failedAction?.key === video.key) pendingAction = failedAction;
    else if (retry.hidden || recordedSubtitle?.key !== video.key) return;
    dismiss(retry);
    void startTranscription(video, language);
  }

  function resetCopyFeedback() {
    clearTimeout(copyFeedback);
    copy.textContent = LABEL;
    delete copy.dataset.copied;
  }

  async function copyRecorded(video) {
    const record = recordedSubtitle;
    if (record?.key !== video.key) return;
    try {
      if (!await copySubtitleText(record.text, video.key) || currentVideo()?.key !== video.key) return;
      resetCopyFeedback();
      copy.dataset.copied = "true";
      copy.textContent = "✓ 已复制";
      copyFeedback = setTimeout(resetCopyFeedback, 1700);
      status.textContent = record.warning || "";
      showSubtitleStats(record.stats);
    } catch {
      if (currentVideo()?.key === video.key) status.textContent = "请让视频标签页保持在前台，然后重试。";
    }
  }

  async function completeAction(video) {
    const action = pendingAction;
    const record = recordedSubtitle;
    if (!video || action?.key !== video.key || record?.key !== video.key) return;
    pendingAction = undefined;
    if (action.kind === "note" || action.kind.startsWith("note-")) {
      try {
        const kind = action.kind === "note" ? "file" : action.kind.slice(5);
        await vclExportNote(kind, {record: record.note}, status);
      } catch {
        status.textContent = "无法导出笔记，请在播放器旁重试。";
      }
      return;
    }
    if (!action.platform) return copyRecorded(video);
    try {
      await action.permission;
      const text = await subtitlePayload(record.text, true);
      const copied = await vclCopyForAi(text, value => writeSubtitlePayload(value, video.key), async value => {
        if (currentVideo()?.key !== video.key) return;
        status.textContent = `已复制到剪贴板，正在打开 ${vclAiPlatform(action.platform).label}…`;
        const result = await sendBackground({
          type: "vcl-launch-ai", url: video.url, platform: action.platform, text: value,
        });
        if (currentVideo()?.key !== video.key) return;
        status.textContent = result?.ai === "filled" ? "已填入 AI 对话框，可检查后发送。"
          : result?.ai === "send-clicked" ? "已尝试发送，请在 AI 网页查看。"
          : result?.error ? "AI 网页未能打开。字幕已复制，可以手动粘贴。"
          : "字幕已复制到剪贴板，按 Ctrl+V 粘贴即可。";
      });
      if (copied && currentVideo()?.key === video.key) showSubtitleStats(record.stats);
    } catch {
      if (currentVideo()?.key === video.key) status.textContent = "无法打开 AI 网页或写入剪贴板，请在当前播放页重试。";
    }
  }

  function subtitleWarning(result) {
    return result.source !== "site" && result.degradedSegments
      ? `${result.degradedSegments} 段识别异常，已在字幕中标注。` : "";
  }

  async function loadLocalSubtitle(video, invalidate = false) {
    const result = await sendBackground({type: "vcl-subtitle-status", url: video.url}).catch(() => null);
    if (video.key !== displayedKey || video.key !== currentVideo()?.key
      || activeRequest || (copy.disabled && jobPhase !== "queued")) return;
    if (result && !result.error) {
      if (result.saved) {
        if (jobPhase === "queued") showJob({phase: "ready", ...result.saved});
        else {
          const previousWarning = recordedSubtitle?.warning;
          rememberSubtitle(result.saved, video);
          if (!status.textContent || status.textContent === previousWarning) status.textContent = recordedSubtitle.warning;
          showSubtitleStats(recordedSubtitle.stats);
        }
      } else if (result.captureFailure && !playbackCapture) {
        showJob({phase: "error", ...result.captureFailure});
      } else if (invalidate && recordedSubtitle) {
        recordedSubtitle = undefined;
        status.textContent = "";
        metrics.textContent = "";
      } else if (jobPhase === "queued" && !result.queued) {
        showJob({phase: "error", message: "后台任务未完成，可重试或在扩展选项查看详情。"});
      }
      updateRetry();
    }
  }

  function refreshCollection(video, listPage) {
    const watchLater = vclWatchLaterPage(new URL(location.href));
    const multiple = video?.site === "bilibili" && (
      new URL(video.url).searchParams.has("p")
      || document.querySelectorAll("#multi_page .list-box li").length > 1
      || document.querySelectorAll(".video-pod .simple-base-item").length > 1
      || document.querySelectorAll(".action-list-item-wrap:has(.multip-list-item-active) .multip-list-item").length > 1
      || new Set([...document.querySelectorAll(episodeLinks)].map(link => vclVideoPage(link.href)?.url).filter(Boolean)).size > 1
    );
    if ((listPage && !watchLater) || multiple) {
      if (collection.parentElement !== menu) menu.insertBefore(collection, copyLink);
    } else if (collection.parentElement === menu) collection.remove();
  }

  function refresh() {
    const video = currentVideo();
    const page = watchLaterSelection ? {site: "bilibili", watchLater: true} : video;
    const listPage = vclCollectionPage(location.href);
    refreshCollection(video, listPage);
    copy.hidden = summarize.hidden = !page;
    copyLink.hidden = !video && !watchLaterSelection?.target;
    batchSpace.hidden = video?.site !== "bilibili";
    notes.hidden = !page;
    more.hidden = copyLink.hidden && notes.hidden && collection.parentElement !== menu;
    const key = watchLaterSelection ? null : video?.key ?? "";
    if (key !== displayedKey) {
      displayedKey = key;
      activeRequest?.abort();
      activeRequest = undefined;
      playbackCapture?.abort();
      playbackCapture = undefined;
      offerTranscription = false;
      youtubeAudioUnavailable = false;
      youtubePlaybackBlocked = false;
      copy.disabled = Boolean(watchLaterSelection);
      summarize.disabled = copy.disabled;
      resetCopyFeedback();
      cancel.hidden = true;
      jobPhase = undefined;
      recordedSubtitle = undefined;
      pendingAction = undefined;
      failedAction = undefined;
      modelCard.hidden = true;
      root.insertBefore(progress, modelCard);
      modelLanguage = undefined;
      updateRetry();
      dismiss(more, false);
      status.textContent = watchLaterSelection ? "正在切换视频，地址更新后可复制字幕。" : "";
      metrics.textContent = "";
      progress.hidden = true;
      void sendBackground({type: "vcl-video-navigated"}).catch(() => {});
      if (video) void loadLocalSubtitle(video);
    }
    activeSite = page?.site;
    const anchor = activeSite === "bilibili"
      ? document.querySelector(biliHeaderSelector) ?? document.querySelector("#playerWrap") : null;
    if (anchor !== playerAnchor) {
      playerResize.disconnect();
      if (anchor) playerResize.observe(anchor);
      playerAnchor = anchor;
    }
    if (activeSite === "youtube") mountYouTubeControls();
    else if (page || (listPage && !more.hidden)) placeControls(anchor, activeSite);
    else root.remove();
  }

  function mountYouTubeControls() {
    const watch = document.querySelector("ytd-watch-flexy:not([hidden])");
    const metadata = watch?.querySelector("ytd-watch-metadata");
    const below = watch?.querySelector("#primary-inner > #below");
    const host = [metadata?.querySelector("#above-the-fold"), metadata, below]
      .find(node => node?.offsetWidth > 0);
    if (!host) {
      root.remove();
      return;
    }
    root.classList.add("vcl-youtube-inline");
    if (root.parentElement !== host) host.prepend(root);
    placeYouTubeControls();
  }

  function placeYouTubeControls() {
    root.hidden = Boolean(document.fullscreenElement);
    fitOpenPanels();
  }

  function placeControls(anchor, site) {
    // Keep Bilibili's server-rendered layout intact during startup.
    const box = anchor?.getBoundingClientRect();
    const anchored = Boolean(box?.width && box.height && box.left < innerWidth - 8 && box.right > 8);
    const width = anchored ? Math.min(280, Math.floor(box.left) - 16) : 0;
    let placement;
    if (anchored && site === "bilibili") {
      if (width >= 44) {
        const columnWidth = Math.min(112, width);
        const playerTop = anchor.matches(biliHeaderSelector) ? box.bottom : box.top;
        placement = {left: Math.floor(box.left) - columnWidth - 8,
          top: Math.round(playerTop), width: columnWidth};
      }
    }
    if (root.parentNode !== document.body) document.body.append(root);
    // Video controls scroll with their page anchor, including when the site docks the player.
    root.hidden = Boolean(document.fullscreenElement) || Boolean(site && !placement)
      || Boolean(placement && (placement.top + 32 <= 0 || placement.top >= innerHeight));
    root.classList.toggle("vcl-floating", !site && !placement);
    root.classList.toggle("vcl-vertical", site === "bilibili");
    if (placement) {
      root.style.left = `${placement.left}px`;
      root.style.top = `${placement.top}px`;
      root.style.width = `${placement.width}px`;
    } else {
      root.style.removeProperty("left");
      root.style.removeProperty("top");
      root.style.removeProperty("width");
    }
    fitOpenPanels();
  }

  function fitOpenPanels() {
    if (root.hidden) return;
    if (more.open) fitPanel(menu);
    if (retry.open) fitPanel(languages);
    if (!modelCard.hidden) fitPanel(modelCard);
  }

  function fitPanel(panel) {
    panel.style.removeProperty("--vcl-panel-x");
    panel.style.removeProperty("--vcl-panel-height");
    panel.classList.remove("vcl-above");
    const box = panel.getBoundingClientRect();
    const shift = Math.max(8 - box.left, 0) - Math.max(box.right - innerWidth + 8, 0);
    if (shift) panel.style.setProperty("--vcl-panel-x", `${shift}px`);
    const below = innerHeight - box.top - 8;
    const above = panel.parentElement.getBoundingClientRect().top - 14;
    if (box.height <= below) return;
    const flip = above > below;
    if (flip) panel.classList.add("vcl-above");
    const available = flip ? above : below;
    if (box.height > available) panel.style.setProperty("--vcl-panel-height", `${Math.max(32, available)}px`);
  }

  function dismiss(details, returnFocus = true) {
    const focused = details.contains(document.activeElement);
    details.open = false;
    if (returnFocus && focused) details.firstElementChild.focus();
  }

  for (const [details, panel, other] of [[more, menu, retry], [retry, languages, more]]) {
    details.addEventListener("toggle", () => {
      if (!details.open) {
        if (details === more) notes.open = false;
        return;
      }
      dismiss(other, false);
      fitPanel(panel);
    });
  }
  notes.addEventListener("toggle", () => { if (more.open) fitPanel(menu); });
  document.addEventListener("pointerdown", event => {
    for (const details of [more, retry]) {
      if (details.open && !details.contains(event.target)) dismiss(details, false);
    }
  }, true);
  root.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    const details = more.open ? more : retry.open ? retry : null;
    if (!details) return;
    event.stopPropagation();
    dismiss(details);
    details.firstElementChild.focus();
  });
  function scheduleRefresh() {
    if (!chrome.runtime?.id) return;
    needsRefresh = true;
    schedulePlacement();
  }

  function schedulePlacement() {
    if (scheduled || !chrome.runtime?.id) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      if (needsRefresh) {
        needsRefresh = false;
        refresh();
      } else if (root.isConnected) {
        if (activeSite === "youtube") placeYouTubeControls();
        else placeControls(playerAnchor, activeSite);
      }
    });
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
    const lines = segments.filter(youtubeShown).map(segment => {
      const text = segment.querySelector(
        '.segment-text, #segment-text, span[role="text"]:not(.ytwTranscriptSegmentViewModelTimestampA11yLabel)',
      )?.textContent.trim();
      const timestamp = segment.querySelector(".segment-timestamp, [class*='Timestamp']")?.textContent.trim() ?? "";
      const digits = /\d+(?::\d{1,2}){1,2}/.exec(timestamp)?.[0];
      const startSec = digits?.split(":").reduce((total, part) => total * 60 + Number(part), 0);
      return {text, startSec};
    }).filter(line => line.text);
    return lines.length ? {transcript: lines.map(line => line.text).join("\n"), segments: vclNoteSegments(lines)} : null;
  }

  function youtubeShown(node) {
    if (!node || node.closest('[hidden], [aria-hidden="true"]')) return false;
    return document.hidden ? getComputedStyle(node).display !== "none" : node.getClientRects().length > 0;
  }

  async function readYouTube(video, signal) {
    const watch = await waitFor(() => {
      const page = document.querySelector("ytd-watch-flexy");
      const pageId = page?.getAttribute("video-id");
      const title = page?.querySelector("ytd-watch-metadata h1");
      return title?.textContent.trim() && (!pageId || pageId === video.key) ? page : null;
    }, 5000, signal);
    if (!watch) throw new Error("YouTube 播放页还在加载，请重试。", {cause: "not-ready"});

    const expand = watch.querySelector("#description-inline-expander #expand");
    if (youtubeShown(expand)) expand.click();
    let captions = youtubeTranscript();
    if (!captions) {
      const transcriptButton = await waitFor(() =>
        watch.querySelector("ytd-video-description-transcript-section-renderer button")
        ?? [...watch.querySelectorAll("#description button")].find(button =>
          /^(show transcript|显示文字稿|显示转录稿|顯示轉錄稿|顯示文字稿)$/i.test(button.textContent.trim())),
      2500, signal);
      if (!transcriptButton) throw new Error("YouTube 未显示此视频的文字稿入口。", {cause: "no-transcript"});
      transcriptButton.click();
      captions = await waitFor(youtubeTranscript, 10000, signal);
      if (!captions) throw new Error("YouTube 文字稿暂未加载，请重试。");
    }

    const description = watch.querySelector("#description-inline-expander #expanded #description")
      ?? watch.querySelector("#description-inline-expander #expanded");
    return {
      title: watch.querySelector("ytd-watch-metadata h1").textContent,
      author: currentMetadata().author,
      description: description?.innerText || document.querySelector('meta[name="description"]')?.content,
      ...captions,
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

  async function subtitlePayload(text, summarize = false) {
    let language = vclDefaultAiAnswerLanguage;
    let prompt;
    try {
      const settings = await chrome.storage.local.get(summarize
        ? ["aiAnswerLanguage", "aiSummaryPrompt"] : "aiAnswerLanguage");
      language = vclAiAnswerLanguage(settings.aiAnswerLanguage);
      prompt = settings.aiSummaryPrompt;
    } catch {
      // Keep cached subtitles copyable if extension storage is temporarily unavailable.
    }
    const answer = `用${vclAiAnswerLanguages.get(language).promptName}回答。`;
    if (summarize) return vclAiSummaryText(`${text}\n\n${answer}`, prompt);
    return `${text}\n\n${answer}`;
  }

  async function writeSubtitlePayload(payload, videoKey) {
    if (currentVideo()?.key !== videoKey) return false;
    try {
      await navigator.clipboard.writeText(payload);
    } catch (error) {
      const previous = document.activeElement;
      const staging = document.createElement("textarea");
      staging.style.cssText = "position:fixed;top:0;left:-10000px";
      staging.value = payload;
      document.body.append(staging);
      let copied = false;
      try {
        staging.select();
        copied = document.execCommand("copy");
      } finally {
        staging.remove();
        previous?.focus?.();
      }
      const video = currentVideo();
      if (video?.key !== videoKey) return false;
      if (!copied && await sendBackground({type: "vcl-copy-ai-fallback", url: video.url, text: payload}) !== true) throw error;
    }
    return true;
  }

  async function copySubtitleText(text, videoKey) {
    return writeSubtitlePayload(await subtitlePayload(text), videoKey);
  }

  function currentMetadata() {
    const youtube = location.hostname === "www.youtube.com";
    const title = document.querySelector(youtube ? "ytd-watch-metadata h1" : "h1.video-title, #viewbox_report h1");
    const description = document.querySelector(youtube
      ? "#description-inline-expander #expanded #description"
      : "#v_desc .desc-info-text, #v_desc");
    return {
      title: title?.textContent || document.querySelector('meta[property="og:title"]')?.content,
      author: document.querySelector(youtube ? "ytd-video-owner-renderer #channel-name a, ytd-channel-name a"
        : ".up-name, .up-info-container .up-name")?.textContent.trim(),
      description: description?.innerText || document.querySelector('meta[name="description"]')?.content,
    };
  }

  function updateProgress(message) {
    const processing = message.phase === "processing";
    const downloading = message.phase === "downloading";
    const capturing = message.phase === "capturing";
    progress.hidden = !processing && !downloading && !capturing;
    if (message.total && (processing || downloading || capturing)) {
      progress.max = message.total;
      progress.value = downloading ? message.received : message.completed;
    } else {
      progress.removeAttribute("value");
    }
    if (downloading) {
      const bytes = (message.received / 1024 ** 2).toFixed(1);
      metrics.textContent = message.total
        ? `已下载 ${Math.floor(100 * message.received / message.total)}% · ${bytes} MB` : `已下载 ${bytes} MB`;
    } else if (capturing && message.total > 0) {
      metrics.textContent = `已采集 ${Math.min(100, Math.floor(100 * message.completed / message.total))}%`;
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
    if (jobPhase === "ready") youtubePlaybackBlocked = false;
    if (jobPhase === "error" && ["youtube-audio-unavailable", "youtube-media-forbidden"].includes(message.code)) {
      youtubePlaybackBlocked = true;
    }
    youtubeAudioUnavailable = jobPhase === "error" && message.code === "youtube-audio-unavailable";
    if (jobPhase === "error" && pendingAction) failedAction = pendingAction;
    else if (jobPhase !== "error") failedAction = undefined;
    if (jobPhase === "ready") rememberSubtitle(message, currentVideo());
    const foreground = ["resolving", "downloading", "processing", "capturing"].includes(jobPhase);
    copy.disabled = foreground || ["checking", "priority", "queued", "model-needed"].includes(jobPhase);
    summarize.disabled = copy.disabled;
    const modelDownloading = jobPhase === "downloading" && message.step === "model";
    const modelNeeded = jobPhase === "model-needed";
    modelCard.hidden = !modelNeeded && !modelDownloading;
    if (modelNeeded) modelLanguage = message.language;
    modelSource.hidden = modelStart.hidden = !modelNeeded;
    if (modelDownloading && progress.parentNode !== modelCard) modelCard.append(progress);
    if (!modelDownloading && progress.parentNode !== root) root.insertBefore(progress, modelCard);
    if (modelDownloading) {
      modelHeading.textContent = "正在后台下载语音模型";
      const percent = message.total ? Math.floor(message.received * 100 / message.total) : 0;
      modelHint.textContent = `${percent}% · 下载并校验后自动转录当前视频。`;
    } else if (modelNeeded) {
      modelHeading.textContent = "首次转录需下载语音模型";
      modelHint.textContent = "约 240 MB，纯本地运行。下载校验后自动转录当前视频。";
    }
    resetCopyFeedback();
    cancel.hidden = !foreground && !["checking", "priority", "model-needed"].includes(jobPhase);
    cancel.textContent = jobPhase === "capturing" ? "取消采集" : "取消转录";
    const warning = subtitleWarning(message);
    updateRetry();
    const text = {
      checking: "正在检查本机缓存和站内字幕…",
      priority: message.subtitleTimedOut ? "站内字幕读取超时，已安排本地转录…" : "已优先安排，等待转录开始…",
      resolving: "优先处理当前视频，正在查找音轨…",
      downloading: message.step === "model" ? "首次转录 · 正在下载语音模型…" : "优先转录 · 正在下载音轨…",
      capturing: "正在采集播放音频，请保持视频有声播放。",
      queued: message.running ? "当前视频正在转录，完成后可复制全文。" : "已加入后台转录队列。",
      ready: warning || message.storageWarning || "",
      canceled: message.message || "已取消本次请求。",
      error: message.message,
    }[jobPhase] ?? "";
    const step = {
      "video-info": "正在获取当前视频信息…",
      hls: "正在下载 HLS 音频分片…",
      dash: "正在下载 DASH 音频分片…",
      sabr: "正在读取 YouTube 分段音轨…",
      decoding: "正在解码已下载的音轨…", loading: "正在加载本地语音模型…", recognizing: "正在识别语音…",
      resuming: "正在从已保存的片段继续…", cooling: "低占用等待…",
    }[message.step];
    const nextStatus = step && foreground ? `优先转录 · ${step}` : step || text;
    if (status.textContent !== nextStatus) status.textContent = nextStatus;
    updateProgress(message);
    if (!modelCard.hidden) fitPanel(modelCard);
    if (jobPhase === "ready" && recordedSubtitle) {
      showSubtitleStats(recordedSubtitle.stats);
      void completeAction(currentVideo());
    } else if (jobPhase === "error" || jobPhase === "canceled") {
      pendingAction = undefined;
    }
  }

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message?.type === "vcl-youtube-toolbar-ready" && location.hostname === "www.youtube.com") {
      reply(true);
      return;
    }
    const video = currentVideo();
    if (!video) return;
    if (message?.type === "vcl-youtube-read-transcript" && video.site === "youtube" && message.url === video.url
      && !sender.tab && (!sender.url || sender.url === chrome.runtime.getURL("bilibili.js"))) {
      readYouTube(video, AbortSignal.timeout(17_000)).then(reply, error => reply({error: error.message, reason: error.cause}));
      return true;
    }
    if (sender.url === chrome.runtime.getURL("popup.html") && message?.url === video.url) {
      if (message.type === "vcl-popup-context") {
        const record = recordedSubtitle?.key === video.key ? recordedSubtitle : null;
        reply({title: record?.note.title || currentMetadata().title, cached: Boolean(record), busy: copy.disabled,
          phase: jobPhase, youtubeAudioUnavailable});
      } else if (message.type === "vcl-popup-action"
        && ["copy", "summarize", "note", "transcribe"].includes(message.action) && !copy.disabled
        && (message.action !== "summarize" || vclAiPlatforms.has(message.platform))) {
        reply({accepted: true});
        if (message.action === "transcribe") void transcribeYouTube();
        else void useSubtitles(message.action, message.platform, true);
      }
      return;
    }
    if (message?.type === "vcl-transcription-state" && message.url === video.url) {
      showJob(message);
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.aiSummaryPlatform) {
      const value = changes.aiSummaryPlatform.newValue;
      aiPlatform = vclAiPlatforms.has(value) ? value : "deepseek";
    }
    const video = currentVideo();
    const syncChanged = changes.watchLaterSync
      && changes.watchLaterSync.oldValue?.ok !== changes.watchLaterSync.newValue?.ok;
    if (video && (changes.subtitleCacheChangedAt || changes.transcriptionLanguage)) void loadLocalSubtitle(video, true);
    else if (video && (changes.watchLaterQueue || (video.site === "bilibili" && (changes.watchLaterAuto || syncChanged))
      || (video.site === "youtube" && changes.youtubeWatchLaterSync))) {
      void loadLocalSubtitle(video);
    }
  });

  async function startTranscription(video, language, selectedSource) {
    const request = new AbortController();
    activeRequest = request;
    offerTranscription = true;
    const bili = video.site === "bilibili";
    showJob({phase: bili && !language ? "checking" : "resolving",
      step: bili && language ? "video-info" : undefined});
    let result;
    let timer;
    try {
      result = await Promise.race([
        sendBackground({type: "vcl-transcribe", url: video.url, language, modelSource: selectedSource}),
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
    } else if (result?.queued) {
      showJob({phase: "queued", running: result.queued === "running"});
      void loadLocalSubtitle(video);
    } else if (result?.priority) {
      if (["checking", "resolving"].includes(jobPhase)) showJob({phase: "priority", subtitleTimedOut: result.subtitleTimedOut});
    } else if (result?.canceled) {
      showJob({phase: "canceled", message: result.message ?? "本次读取已结束，可以重试。"});
    } else if (["checking", "resolving"].includes(jobPhase)) {
      showJob({phase: "error", message: result?.error ?? "扩展后台没有返回结果，请刷新当前视频页后重试。"});
    }
  }

  modelStart.addEventListener("click", event => {
    const video = currentVideo();
    if (!event.isTrusted || !video || modelCard.hidden) return;
    void startTranscription(video, modelLanguage, modelSource.value);
  });

  cancel.addEventListener("click", () => {
    const url = currentVideo()?.url;
    if (!url) return;
    activeRequest?.abort();
    activeRequest = undefined;
    playbackCapture?.abort();
    showJob({phase: "canceled"});
    void sendBackground({type: "vcl-cancel-transcription", url}).catch(() => {});
  });

  async function useSubtitles(kind, selectedPlatform = aiPlatform, fromPopup = false) {
    // pushState can change the address before the next scheduled refresh.
    if ((currentVideo()?.key ?? (watchLaterSelection ? null : "")) !== displayedKey) refresh();
    const video = currentVideo();
    if (!video || copy.disabled) return;
    const platform = kind === "summarize" ? selectedPlatform : undefined;
    pendingAction = {key: video.key, kind, platform, permission: platform && !fromPopup
      ? sendBackground({type: "vcl-ai-permission", url: video.url, platform}).catch(() => false) : undefined};
    if (recordedSubtitle?.key === video.key) {
      await completeAction(video);
      return;
    }
    if (youtubePlaybackBlocked) {
      status.textContent = "音轨暂不可下载。请点击「从头采集字幕」。";
      return;
    }
    if (video.site === "bilibili") {
      await startTranscription(video);
      return;
    }
    if (offerTranscription) {
      await startTranscription(video);
      return;
    }
    const request = new AbortController();
    activeRequest = request;
    copy.disabled = true;
    summarize.disabled = true;
    resetCopyFeedback();
    updateRetry();
    status.textContent = "正在读取站内字幕…";
    try {
      const result = await readYouTube(video, request.signal);
      if (request.signal.aborted || currentVideo()?.key !== video.key) return;
      if (!result?.transcript) throw new Error("未读取到可复制的字幕。");
      void sendBackground({type: "vcl-save-youtube", url: video.url, result}).catch(() => {});
      showJob({phase: "ready", source: "site", ...result});
    } catch (error) {
      if (request.signal.aborted || currentVideo()?.key !== video.key) return;
      if (error.name === "NotAllowedError") {
        status.textContent = "请让视频标签页保持在前台，然后重试。";
      } else {
        activeRequest = undefined;
        await startTranscription(video);
        return;
      }
    } finally {
      if (activeRequest === request) {
        activeRequest = undefined;
        copy.disabled = false;
        summarize.disabled = false;
        updateRetry();
      }
    }
  }

  async function transcribeYouTube() {
    const video = currentVideo();
    if (video?.site !== "youtube" || recordedSubtitle || copy.disabled) return;
    if (youtubePlaybackBlocked) {
      const player = document.querySelector("#movie_player video, ytd-watch-flexy video");
      if (!player) {
        status.textContent = "请等待播放器加载后再采集。";
        return;
      }
      const capture = new AbortController();
      playbackCapture = capture;
      showJob({phase: "capturing"});
      status.textContent = "请在浏览器窗口中选择「此标签页」并共享标签页音频。";
      try {
        await vclCaptureYouTubePlayback(player, {url: video.url, signal: capture.signal, onReady: () => {
          if (player.paused) status.textContent = "已共享标签页，请点击播放。";
        }});
        if (playbackCapture === capture && currentVideo()?.key === video.key) showJob({phase: "queued"});
      } catch (error) {
        if (!capture.signal.aborted && currentVideo()?.key === video.key) showJob({phase: "error",
          message: error.name === "NotAllowedError" ? "音频共享未开始。可重新点击「从头采集字幕」。" : error.message});
      } finally {
        if (playbackCapture === capture) playbackCapture = undefined;
      }
      return;
    }
    if (!youtubeAudioUnavailable) {
      await startTranscription(video);
      return;
    }
    try {
      if (await sendBackground({type: "vcl-open-workbench", url: video.url}) !== true) throw new Error();
    } catch {
      status.textContent = "请通过扩展弹窗打开本地音视频转录。";
    }
  }

  transcribe.addEventListener("click", event => {
    if (event.isTrusted) void transcribeYouTube();
  });
  copy.addEventListener("click", event => {
    if (event.isTrusted) void useSubtitles("copy");
  });
  summarize.addEventListener("click", event => {
    if (event.isTrusted) void useSubtitles("summarize");
  });

  copyLink.addEventListener("click", async event => {
    if (!event.isTrusted) return;
    const video = currentVideo() ?? watchLaterSelection?.target;
    if (!video) return;
    dismiss(more);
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

  const laterSite = location.hostname === "www.bilibili.com" ? "bilibili"
    : location.hostname === "www.youtube.com" ? "youtube" : null;
  if (laterSite) {
    let removeOnEnd = false;
    const key = `vclLaterLibrary:${laterSite}`;
    chrome.storage.local.get(key).then(settings => { removeOnEnd = settings[key]?.autoRemove === true; }).catch(() => {});
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes[key]) removeOnEnd = changes[key].newValue?.autoRemove === true;
    });
    document.addEventListener("ended", event => {
      if (!removeOnEnd || !event.isTrusted || !chrome.runtime?.id) return;
      const video = vclVideoPage(location.href);
      const player = document.querySelector(laterSite === "bilibili" ? "#playerWrap video" : "#movie_player video.html5-main-video");
      if (video?.site === laterSite && player && event.target === player && player.duration > 0) {
        void sendBackground({type: "vcl-later", action: "watched", site: laterSite, url: video.url}).catch(() => {});
      }
    }, true);
  }

  const observer = new MutationObserver(records => {
    // Ignore the extension's own changes and unrelated recommendations, comments and animated controls.
    for (const {target, addedNodes} of records) {
      if (target === root || root.contains(target)) continue;
      if (activeSite === "youtube") {
        if (target.matches?.(youtubeHostSelector) || [...addedNodes].some(node =>
          node.matches?.(youtubeHostSelector) || node.querySelector?.(youtubeHostSelector))) {
          scheduleRefresh();
          break;
        }
        continue;
      }
      if (!playerAnchor?.isConnected && currentVideo()
        || playerAnchor?.contains(target)
        || activeSite === "bilibili" && (target.closest?.(collectionSelector)
          || [...addedNodes].some(node => node.matches?.(`${collectionSelector}, ${biliAnchorSelector}`)
            || node.querySelector?.(`${collectionSelector}, ${biliAnchorSelector}`)))) {
        scheduleRefresh();
        break;
      }
    }
  });
  observer.observe(document.body, {childList: true, subtree: true});
  document.addEventListener("yt-navigate-finish", scheduleRefresh);
  document.addEventListener("yt-page-data-updated", scheduleRefresh);
  document.addEventListener("fullscreenchange", schedulePlacement);
  window.addEventListener("popstate", scheduleRefresh);
  window.addEventListener("hashchange", scheduleRefresh);
  window.navigation?.addEventListener("currententrychange", scheduleRefresh);
  window.addEventListener("scroll", schedulePlacement, {capture: true, passive: true});
  window.addEventListener("resize", scheduleRefresh);
  refresh();
})();
