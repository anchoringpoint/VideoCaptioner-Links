async function vclWithLaterTab(address, matches, operation, leaveOpen = false) {
  const origin = new URL(address).origin;
  const tabs = (await chrome.tabs.query({url: `${origin}/*`})).filter(tab => !tab.incognito);
  const existing = !leaveOpen && tabs.find(tab => tab.url && matches(tab.url));
  const tab = existing || await chrome.tabs.create({url: "about:blank", active: leaveOpen, ...(tabs[0] && {windowId: tabs[0].windowId})});
  try {
    if (!existing) await chrome.tabs.update(tab.id, {url: address});
    if (!existing || tab.status !== "complete") {
      for (let attempt = 0; attempt < 48; attempt += 1) {
        const current = await chrome.tabs.get(tab.id);
        if (current.status === "complete" && current.url && matches(current.url)) break;
        if (attempt === 47) throw new Error("平台页面没有加载完成，请打开原生列表后重试。");
        await new Promise(resolve => setTimeout(resolve, 250));
      }
    }
    return await operation(tab.id);
  } finally {
    if (!existing && !leaveOpen) {
      const current = await chrome.tabs.get(tab.id).catch(() => null);
      if (current && !current.active) await chrome.tabs.remove(tab.id).catch(() => {});
    }
  }
}

async function vclFetchYouTubeLater(useTab) {
  const address = vclLaterSites.youtube.url;
  const fetchPage = async url => {
    const response = await fetch(url, {credentials: "include", cache: "no-store", signal: AbortSignal.timeout(9000)});
    return response.ok ? {url: response.url, html: await response.text()} : null;
  };
  const parsed = result => result?.url && vclYouTubeLaterPage(result.url) ? vclReadYouTubeLater(result.html) : null;
  const direct = parsed(await fetchPage(address).catch(() => null));
  const tabs = await chrome.tabs.query({url: "https://www.youtube.com/*", status: "complete"});
  const native = tabs.find(item => !item.incognito && item.url && vclYouTubeLaterPage(item.url));
  if (useTab && native && (!direct || direct.more)) {
    const [page] = await chrome.scripting.executeScript({target: {tabId: native.id}, func: () => {
      const list = document.querySelector("ytd-playlist-video-list-renderer");
      if (!list) return null;
      const rows = Array.from(list.querySelectorAll("ytd-playlist-video-renderer")).flatMap(row => {
        const link = row.querySelector("a#video-title[href]");
        const id = link && new URL(link.href).searchParams.get("v");
        const title = link?.textContent.trim();
        if (!/^[\w-]{11}$/.test(id ?? "") || !title) return [];
        return [{id, title, author: row.querySelector("ytd-channel-name")?.textContent.trim(),
          time: row.querySelector("ytd-thumbnail-overlay-time-status-renderer")?.textContent.trim() ?? "",
          percent: Number.parseFloat(row.querySelector("ytd-thumbnail-overlay-resume-playback-renderer #progress")?.style.width) || 0}];
      });
      return {rows, more: Boolean(list.querySelector("ytd-continuation-item-renderer"))};
    }}).catch(() => []);
    if (page?.result?.rows.length && page.result.rows.length > (direct?.items.length ?? 0)) {
      const current = new Map(direct?.items.map(item => [item.id, item]));
      return {items: page.result.rows.map(row => {
        if (current.has(row.id)) return current.get(row.id);
        const url = `https://www.youtube.com/watch?v=${row.id}`;
        const duration = vclLaterSeconds(row.time);
        return {...row, url, urls: [url], duration, progress: Math.round(duration * row.percent / 100),
          picture: `https://i.ytimg.com/vi/${row.id}/mqdefault.jpg`};
      }), more: page.result.more};
    }
  }
  if (direct) return direct;
  const tab = tabs.find(item => !item.incognito && item.id !== undefined);
  if (useTab && tab) {
    const [page] = await chrome.scripting.executeScript({target: {tabId: tab.id}, func: fetchPage, args: [address]});
    const result = parsed(page?.result);
    if (result) return result;
  }
  throw new Error("暂时无法读取 YouTube 稍后再看，请打开原生列表确认登录状态。");
}

async function vclBilibiliLaterChange(action, item) {
  const address = vclLaterSites.bilibili.url;
  await vclWithLaterTab(address, url => new URL(url).origin === "https://www.bilibili.com", async tabId => {
    const [reply] = await chrome.scripting.executeScript({target: {tabId}, args: [action, item.id, item.aid],
      func: async (operation, id, aid) => {
        const csrf = /(?:^|;\s*)bili_jct=([a-f\d]{32})(?:;|$)/i.exec(document.cookie)?.[1];
        if (!csrf) return {error: "请先登录 B 站，再修改稍后再看。"};
        const body = new URLSearchParams({csrf});
        if (/^[1-9]\d*$/.test(aid ?? "")) body.set("aid", aid);
        else if (/^BV[0-9A-Za-z]+$/.test(id)) body.set("bvid", id);
        else if (/^av[1-9]\d*$/.test(id)) body.set("aid", id.slice(2));
        else return {error: "无法确认稿件编号。"};
        const path = operation === "add" ? "add" : "del";
        const response = await fetch(`https://api.bilibili.com/x/v2/history/toview/${path}`, {
          method: "POST", credentials: "include", redirect: "error", body, signal: AbortSignal.timeout(8000),
        });
        const data = await response.json();
        return data.code === 0 ? {ok: true} : {error: `B 站未接受操作（${data.code}）。`};
      }});
    if (!reply?.result?.ok) throw new Error(reply?.result?.error || "无法确认 B 站已更新列表。");
  });
}

async function vclYouTubeLaterRemove(item) {
  await vclWithLaterTab(vclLaterSites.youtube.url, vclYouTubeLaterPage, async tabId => {
    const [reply] = await chrome.scripting.executeScript({target: {tabId}, world: "MAIN", args: [item.id],
      func: async id => {
        if (location.pathname !== "/playlist" || new URLSearchParams(location.search).get("list") !== "WL") return "页面已离开稍后再看。";
        const wait = async (find, attempts = 32) => {
          for (let index = 0; index < attempts; index += 1) {
            const value = find();
            if (value) return value;
            await new Promise(resolve => setTimeout(resolve, 250));
          }
          return null;
        };
        const rows = "ytd-playlist-video-list-renderer ytd-playlist-video-renderer";
        const findRow = () => [...document.querySelectorAll(rows)].find(node => {
          const anchor = node.querySelector("a#video-title[href]");
          return anchor && new URL(anchor.href).searchParams.get("v") === id;
        });
        const row = await wait(findRow);
        if (!row) return "原生列表未加载该视频。请打开列表并滚到该视频，再重试。";
        const opener = row.querySelector("ytd-menu-renderer button");
        if (!opener) return "原生列表没有提供该视频的操作菜单。";
        const menuItems = () => [...document.querySelectorAll("ytd-menu-popup-renderer ytd-menu-service-item-renderer")]
          .filter(node => node.getClientRects().length);
        const rowData = row.data ?? row.__data?.data;
        const rowAction = rowData?.menu?.menuRenderer?.items?.flatMap(item =>
          item.menuServiceItemRenderer?.serviceEndpoint?.playlistEditEndpoint?.actions ?? [])
          .find(entry => entry.action === "ACTION_REMOVE_VIDEO");
        const rowSetId = rowData?.setVideoId ?? rowData?.playlistSetVideoId ?? rowAction?.setVideoId;
        opener.click();
        const action = await wait(() => menuItems().find(node => {
          const data = node.data ?? node.__data?.data;
          const edit = data?.serviceEndpoint?.playlistEditEndpoint ?? data?.navigationEndpoint?.playlistEditEndpoint;
          if (edit?.playlistId !== "WL") return false;
          return edit.actions?.some(entry => entry.action === "ACTION_REMOVE_VIDEO_BY_VIDEO_ID" && entry.removedVideoId === id
            || entry.action === "ACTION_REMOVE_VIDEO" && rowSetId && entry.setVideoId === rowSetId);
        }), 20);
        if (!action) return "无法核对原生菜单里的移除操作，请在原生列表中移除。";
        (action.querySelector("tp-yt-paper-item, button") ?? action).click();
        return await wait(() => !findRow()) ? null : "YouTube 未确认移除，请刷新列表后检查。";
      }});
    if (!reply || reply.result) throw new Error(reply?.result ?? "未收到 YouTube 的移除结果。");
  });
}

async function vclYouTubeLaterEditFromTab(tabId, item, operation) {
  const {id, setVideoId} = item;
  const edit = operation === "add" ? {action: "ACTION_ADD_VIDEO", addedVideoId: id}
    : typeof setVideoId === "string" && /^[\w-]{1,128}$/.test(setVideoId) ? {action: "ACTION_REMOVE_VIDEO", setVideoId}
      : {action: "ACTION_REMOVE_VIDEO_BY_VIDEO_ID", removedVideoId: id};
  const [reply] = await chrome.scripting.executeScript({
    target: {tabId}, world: "MAIN", args: [id, edit, operation === "add" ? "添加" : "移除"],
    func: async (id, action, label) => {
      const origin = "https://www.youtube.com";
      if (location.origin !== origin || !/^[\w-]{11}$/.test(id)) return "无法确认当前 YouTube 页面或视频地址。";
      const config = window.ytcfg;
      const context = config?.get("INNERTUBE_CONTEXT");
      const login = label === "添加" ? "请先登录 YouTube，再添加到稍后再看。" : "请先登录 YouTube，再从稍后再看移除。";
      if (config?.get("LOGGED_IN") === false) return login;
      const cookies = new Map(document.cookie.split(/;\s*/).map(value => {
        const equals = value.indexOf("=");
        return [value.slice(0, equals), value.slice(equals + 1)];
      }));
      const primary = cookies.get("SAPISID") || cookies.get("__Secure-3PAPISID");
      if (!primary) return login;
      if (!context?.client) return "YouTube 页面仍在加载，请稍后重试。";
      const now = Math.floor(Date.now() / 1000);
      const sign = async (type, value) => {
        const hash = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(`${now} ${value} ${origin}`));
        const hex = [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, "0")).join("");
        return `${type} ${now}_${hex}`;
      };
      const candidates = [["SAPISIDHASH", primary], ["SAPISID1PHASH", cookies.get("__Secure-1PAPISID")],
        ["SAPISID3PHASH", cookies.get("__Secure-3PAPISID")]];
      const headers = {
        authorization: (await Promise.all(candidates.filter(([, value]) => value).map(([type, value]) => sign(type, value)))).join(" "),
        "content-type": "application/json",
        "x-origin": origin,
        "x-goog-authuser": String(config.get("SESSION_INDEX") ?? 0),
        "x-youtube-client-name": String(config.get("INNERTUBE_CONTEXT_CLIENT_NAME") ?? 1),
        "x-youtube-client-version": context.client.clientVersion,
      };
      const delegatedSession = config.get("DELEGATED_SESSION_ID");
      if (delegatedSession) headers["x-goog-pageid"] = delegatedSession;
      const url = new URL("/youtubei/v1/browse/edit_playlist?prettyPrint=false", origin);
      const apiKey = config.get("INNERTUBE_API_KEY");
      if (apiKey) url.searchParams.set("key", apiKey);
      try {
        const response = await fetch(url, {
          method: "POST", headers, credentials: "same-origin", redirect: "error", signal: AbortSignal.timeout(8000),
          body: JSON.stringify({context, playlistId: "WL", actions: [action]}),
        });
        if (response.status === 401 || response.status === 403) return `YouTube 拒绝了当前登录状态（HTTP ${response.status}）。请在 YouTube 确认登录后重试。`;
        if (!response.ok) return `YouTube ${label}失败（HTTP ${response.status}）。`;
        const result = await response.json();
        return result.status === "STATUS_SUCCEEDED" ? null : `YouTube 未确认${label}，请刷新列表后查看。`;
      } catch {
        return "未收到 YouTube 的确认，请刷新列表后查看。";
      }
    },
  });
  if (!reply || reply.result !== null) throw new Error(reply?.result || "未收到 YouTube 的列表更新结果。");
}

async function vclYouTubeLaterAdd(item, choose = false) {
  const video = vclVideoPage(item.url);
  await vclWithLaterTab(item.url, url => vclVideoPage(url)?.key === video.key, async tabId => {
    const [reply] = await chrome.scripting.executeScript({target: {tabId}, world: "MAIN", args: [video.key, choose],
      func: async (id, choose) => {
        if (location.pathname !== "/watch" || new URLSearchParams(location.search).get("v") !== id) return "播放页已切换。";
        const wait = async find => {
          for (let index = 0; index < 24; index += 1) {
            const value = find();
            if (value) return value;
            await new Promise(resolve => setTimeout(resolve, 250));
          }
          return null;
        };
        const visible = node => node.getClientRects().length;
        const saveLabel = /^(save|保存|儲存|储存|收藏)$/i;
        const controls = await wait(() => {
          const metadata = document.querySelector("ytd-watch-metadata");
          const direct = [...metadata?.querySelectorAll("button") ?? []].find(node => visible(node) && saveLabel.test(node.textContent.trim()));
          const menu = metadata?.querySelector("#actions ytd-menu-renderer #button-shape button, #actions ytd-menu-renderer yt-icon-button button");
          return direct || menu ? {direct, menu} : null;
        });
        if (!controls) return "YouTube 未提供原生保存菜单，请确认已登录后重试。";
        if (controls.direct) controls.direct.click();
        else {
          controls.menu.click();
          const save = await wait(() => [...document.querySelectorAll("ytd-menu-service-item-renderer")]
            .find(node => visible(node) && saveLabel.test(node.textContent.trim())));
          if (!save) return "未找到原生保存操作。";
          (save.querySelector("tp-yt-paper-item, button") ?? save).click();
        }
        const entry = await wait(() => [...document.querySelectorAll("ytd-playlist-add-to-option-renderer")].find(node => {
          const data = node.data ?? node.__data?.data;
          return visible(node) && (data?.playlistId === "WL" || /^(watch later|稍后再看|稍後觀看|待播清單)$/i.test(node.textContent.trim()));
        }));
        const checkbox = entry?.querySelector("tp-yt-paper-checkbox, [role=checkbox]");
        if (!checkbox) return "未找到原生稍后再看选项。";
        if (choose) return null;
        const checked = () => checkbox.hasAttribute("checked") || checkbox.getAttribute("aria-checked") === "true";
        if (!checked()) checkbox.click();
        return await wait(checked) ? null : "YouTube 未确认添加。";
      }});
    if (!reply || reply.result) throw new Error(reply?.result ?? "未收到 YouTube 的添加结果。");
  }, choose);
}

async function vclOpenLaterSave(site, item) {
  if (site === "youtube") return vclYouTubeLaterAdd(item, true);
  await vclWithLaterTab(item.url, address => vclVideoPage(address)?.url === item.url, async tabId => {
    const [reply] = await chrome.scripting.executeScript({target: {tabId}, func: async () => {
      for (let attempt = 0; attempt < 30; attempt += 1) {
        const button = document.querySelector("#arc_toolbar_report .video-fav, .video-toolbar-container .video-fav");
        if (button?.getClientRects().length) {
          button.click();
          return true;
        }
        await new Promise(resolve => setTimeout(resolve, 250));
      }
      return false;
    }});
    if (!reply?.result) throw new Error("已打开视频，可在播放页点击原生收藏按钮。");
  }, true);
}
