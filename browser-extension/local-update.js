async function vclCheckInstalledUpdate() {
  async function read(path) {
    const response = await fetch(chrome.runtime.getURL(path), {cache: "no-store"});
    return response.ok ? response.json() : null;
  }

  // The Windows updater writes this marker after all program files are installed.
  try {
    const update = await read("local-update.json");
    const current = chrome.runtime.getManifest();
    if (update?.id !== chrome.runtime.id || typeof update.version !== "string"
      || update.version === current.version) return;
    const manifest = await read("manifest.json");
    if (manifest?.name === current.name && manifest.version === update.version) chrome.runtime.reload();
  } catch {
    // A concurrent reload or file replacement can make the files temporarily unavailable.
  }
}
