let subtitleDatabase;
const SUBTITLE_RETENTION_DAYS = 30;
const SUBTITLE_DAY_MS = 86400_000;

function subtitleStore(mode, operation) {
  subtitleDatabase ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("video-captioner", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("subtitles");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch(error => {
    subtitleDatabase = undefined;
    throw error;
  });
  return subtitleDatabase.then(database => new Promise((resolve, reject) => {
    const transaction = database.transaction("subtitles", mode);
    const result = operation(transaction.objectStore("subtitles"));
    transaction.oncomplete = () => resolve(result?.result);
    transaction.onabort = () => reject(transaction.error);
  }));
}

async function readSavedSubtitle(url, language) {
  const siteSubtitle = await subtitleStore("readonly", store => store.get(`site:${url}`));
  return siteSubtitle ?? subtitleStore("readonly", store => store.get(`${language}:${url}`));
}

function saveSubtitle(urls, source, result) {
  const {title, description, transcript} = result;
  const savedAt = Date.now();
  return subtitleStore("readwrite", store => {
    for (const url of urls) store.put({title, description, transcript, source, savedAt, urls}, `${source}:${url}`);
  });
}

async function savedSubtitleKeys() {
  return new Set(await subtitleStore("readonly", store => store.getAllKeys()));
}

async function manageSubtitleCache(memberUrls, action = "inspect") {
  const now = Date.now();
  const expiry = now - SUBTITLE_RETENTION_DAYS * SUBTITLE_DAY_MS;
  const stats = {totalBytes: 0, outsideBytes: 0};
  const encoder = new TextEncoder();
  await subtitleStore(action === "inspect" ? "readonly" : "readwrite", store => {
    const request = store.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const record = cursor.value;
      const url = cursor.key.slice(cursor.key.indexOf(":") + 1);
      const bilibili = url.startsWith("https://www.bilibili.com/");
      const unknown = bilibili && memberUrls === null;
      const pinned = (record.urls ?? [url]).some(link => memberUrls?.has(link));
      const outsideSince = pinned ? undefined : record.outsideSince ?? (bilibili ? undefined : record.savedAt) ?? now;
      if (!pinned && !unknown && (action === "clear" || (action === "expire" && outsideSince <= expiry))) {
        cursor.delete();
      } else {
        if (action === "expire" && !unknown && record.outsideSince !== outsideSince) {
          if (pinned) delete record.outsideSince;
          else record.outsideSince = outsideSince;
          cursor.update(record);
        }
        if (action !== "expire") {
          const bytes = encoder.encode(JSON.stringify(record)).byteLength;
          stats.totalBytes += bytes;
          if (!pinned && !unknown) stats.outsideBytes += bytes;
        }
      }
      cursor.continue();
    };
  });
  return stats;
}
