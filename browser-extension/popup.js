document.getElementById("workbench").onclick = async () => {
  await chrome.tabs.create({url: chrome.runtime.getURL("workbench.html")});
  window.close();
};
document.getElementById("settings").onclick = async () => {
  await chrome.runtime.openOptionsPage();
  window.close();
};
