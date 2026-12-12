const vclEnsureYouTubeControls = (() => {
  const origin = "https://www.youtube.com/*";
  const scripts = chrome.runtime.getManifest().content_scripts.find(entry => entry.matches.includes(origin));
  const installations = new Map();

  function install(tabId) {
    if (installations.has(tabId)) return installations.get(tabId);
    const operation = (async () => {
      const tab = await chrome.tabs.get(tabId);
      if (!tab.url?.startsWith("https://www.youtube.com/") || tab.status !== "complete") return false;
      const target = {tabId};
      const attached = await chrome.tabs.sendMessage(tabId, {type: "vcl-youtube-toolbar-ready"}, {frameId: 0}).catch(() => false);
      if (attached) return true;
      await chrome.scripting.insertCSS({target, files: scripts.css});
      await chrome.scripting.executeScript({target, files: scripts.js});
      return true;
    })().catch(() => false).finally(() => installations.delete(tabId));
    installations.set(tabId, operation);
    return operation;
  }

  chrome.runtime.onInstalled.addListener(async () => {
    const tabs = await chrome.tabs.query({url: [origin, "https://www.bilibili.com/*"], status: "complete"});
    await Promise.allSettled(tabs.map(async tab => {
      await chrome.scripting.executeScript({target: {tabId: tab.id}, func: () => {
        const migrated = document.querySelector('#vcl-later-panel[data-vcl-youtube-later="hover"]');
        if (migrated) return;
        for (const id of ["vcl-later-panel", "vcl-later-button", "vcl-yt-later-panel", "vcl-yt-later-button", "vcl-youtube-later-trigger"]) {
          document.getElementById(id)?.remove();
        }
        const menuButtons = document.querySelectorAll("#vcl-copy-control .vcl-more .vcl-menu > button");
        [...menuButtons].find(button => button.textContent === "稍后再看")?.remove();
      }}).catch(() => {});
      if (tab.url?.startsWith("https://www.youtube.com/")) await install(tab.id);
    }));
  });
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.type !== "vcl-youtube-restore-toolbar" || sender.url !== chrome.runtime.getURL("popup.html")
      || !Number.isInteger(message.tabId)) return false;
    install(message.tabId).then(reply);
    return true;
  });
  return install;
})();
