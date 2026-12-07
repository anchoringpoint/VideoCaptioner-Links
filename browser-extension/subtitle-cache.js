let subtitleDatabase;
const SUBTITLE_RETENTION_DAYS = 30;
const SUBTITLE_DAY_MS = 86400_000;

function subtitleTransaction(stores, mode, operation) {
  subtitleDatabase ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("video-captioner", 3);
    request.onupgradeneeded = event => {
      if (event.oldVersion < 1) request.result.createObjectStore("subtitles");
      if (event.oldVersion < 2) request.result.createObjectStore("drafts");
      if (event.oldVersion < 3) {
        request.result.createObjectStore("localJobs", {keyPath: "id"});
        request.result.createObjectStore("localResults");
      }
    };
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => {
        database.close();
        subtitleDatabase = undefined;
      };
      resolve(database);
    };
    request.onerror = () => reject(request.error);
  }).catch(error => {
    subtitleDatabase = undefined;
    throw error;
  });
  return subtitleDatabase.then(database => new Promise((resolve, reject) => {
    const transaction = database.transaction(stores, mode);
    const result = operation(transaction);
    transaction.oncomplete = () => resolve(result?.result);
    transaction.onabort = () => reject(transaction.error);
  }));
}

function subtitleStore(mode, operation) {
  return subtitleTransaction(["subtitles"], mode, transaction => operation(transaction.objectStore("subtitles")));
}

function readSubtitleDraft(key) {
  return subtitleTransaction(["drafts"], "readonly", transaction => transaction.objectStore("drafts").get(key));
}

function saveSubtitleDraft(key, draft, oldKey) {
  const savedAt = Date.now();
  return subtitleTransaction(["drafts"], "readwrite", transaction => {
    const store = transaction.objectStore("drafts");
    store.put({...draft, savedAt}, key);
    if (oldKey) store.delete(oldKey);
  });
}

function readSavedSubtitle(url, language) {
  return subtitleStore("readonly", store => {
    const legacy = url.startsWith("https://www.bilibili.com/") ? "zh" : "en";
    const sources = language === "auto" ? ["site", "manual", "auto", legacy] : ["site", "manual", language];
    const requests = sources.map(source => store.get(`${source}:${url}`));
    return {get result() { return requests.find(request => request.result)?.result; }};
  });
}

function saveSubtitle(urls, source, result, draftKey) {
  const {title, author, description, transcript, segments, language, degradedSegments, transcriptionLanguage, elapsedMs} = result;
  const savedAt = Date.now();
  return subtitleTransaction(draftKey ? ["subtitles", "drafts"] : ["subtitles"], "readwrite", transaction => {
    const store = transaction.objectStore("subtitles");
    for (const url of urls) {
      store.put({title, author, description, transcript, segments, language, degradedSegments, transcriptionLanguage, elapsedMs, source, savedAt, urls},
        `${source}:${url}`);
    }
    if (draftKey) transaction.objectStore("drafts").delete(draftKey);
  });
}

function readLocalJobs() {
  return subtitleTransaction(["localJobs"], "readonly", transaction => transaction.objectStore("localJobs").getAll());
}

function addLocalJob(job) {
  return subtitleTransaction(["localJobs"], "readwrite", transaction => transaction.objectStore("localJobs").add(job));
}

function changeLocalJob(id, change, result) {
  return subtitleTransaction(["localJobs", "localResults", "drafts"], "readwrite", transaction => {
    const jobs = transaction.objectStore("localJobs");
    const request = jobs.get(id);
    let next;
    request.onsuccess = () => {
      const job = request.result;
      if (!job || !vclLocalPending(job)) return;
      next = {...job, ...change};
      jobs.put(next);
      if (change.status && !vclLocalPending(next)) {
        transaction.objectStore("drafts").delete(`local:${id}`);
        if (result) transaction.objectStore("localResults").put(result, id);
      }
    };
    return {get result() { return next; }};
  });
}

function readLocalResult(id) {
  return subtitleTransaction(["localResults"], "readonly", transaction => transaction.objectStore("localResults").get(id));
}

function removeLocalResult(id) {
  return subtitleTransaction(["localJobs", "localResults"], "readwrite", transaction => {
    const store = transaction.objectStore("localJobs");
    const request = store.get(id);
    request.onsuccess = () => {
      if (request.result && !vclLocalPending(request.result)) {
        store.delete(id);
        transaction.objectStore("localResults").delete(id);
      }
    };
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
  if (action === "expire") {
    await subtitleTransaction(["drafts"], "readwrite", transaction => {
      const request = transaction.objectStore("drafts").openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        const {savedAt, urls} = cursor.value;
        const inList = urls.some(url => memberUrls?.has(url));
        const listUnavailable = memberUrls === null && urls.some(url => url.startsWith("https://www.bilibili.com/"));
        if (!inList && !listUnavailable && savedAt <= expiry) cursor.delete();
        cursor.continue();
      };
    });
  }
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
