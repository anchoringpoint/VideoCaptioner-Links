function mediaAddress(value, base) {
  const url = new URL(value, base);
  if (url.protocol !== "https:" || !url.hostname.endsWith(".googlevideo.com") || url.username || url.password) {
    throw new Error("YouTube 返回了无效的媒体地址。");
  }
  return url.href;
}

async function readMedia(value, base, signal, maxBytes, range, reserve) {
  const url = mediaAddress(value, base);
  const headers = {};
  if (range) {
    const {offset, length} = range;
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 1 || length > maxBytes) {
      throw new Error("YouTube 分片的字节范围无效。");
    }
    headers.Range = `bytes=${offset}-${offset + length - 1}`;
  }
  const request = new AbortController();
  const response = await fetch(url, {headers, credentials: "omit", redirect: "follow", cache: "no-store",
    signal: AbortSignal.any([signal, request.signal, AbortSignal.timeout(45_000)])});
  try {
    mediaAddress(response.url);
    if (!response.ok || !response.body) {
      const cause = response.status === 403 ? "youtube-media-forbidden" : undefined;
      throw new Error(`分片请求失败（HTTP ${response.status}）。`, {cause});
    }
    if (range && (response.status !== 206 || !response.headers.get("content-range")?.startsWith(headers.Range.replace("=", " ") + "/"))) {
      throw new Error("YouTube 返回了不完整的分片。");
    }
    const parts = [];
    const reader = response.body.getReader();
    let bytes = 0;
    while (true) {
      const {value, done} = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) throw new Error("YouTube 音轨超出下载上限。");
      reserve?.(value.byteLength);
      parts.push(value);
    }
    if (!bytes || (range && bytes !== range.length)) throw new Error("YouTube 分片下载未完成。");
    return {url: response.url, blob: new Blob(parts)};
  } finally {
    request.abort();
  }
}

function hlsManifest(text) {
  if (!text.startsWith("#EXTM3U")) throw new Error("YouTube 返回了无效的 HLS 清单。");
  const parser = new globalThis.m3u8Parser.Parser();
  parser.push(text);
  parser.end();
  return parser.manifest;
}

function audioEntries(groups) {
  return Object.values(groups ?? {}).flatMap(group => Object.values(group));
}

async function* hlsTracks(manifest, readManifest) {
  let list = hlsManifest(await manifest.blob.text());
  if (list.segments?.length) {
    yield {list, url: manifest.url};
    return;
  }
  const audio = audioEntries(list.mediaGroups?.AUDIO).sort((a, b) => Number(b.default) - Number(a.default));
  const variants = [...(list.playlists ?? [])].sort((a, b) => (a.attributes?.BANDWIDTH ?? 0) - (b.attributes?.BANDWIDTH ?? 0));
  const urls = [...new Set([...audio, ...variants].map(item => item.uri).filter(Boolean))].slice(0, 4);
  let failure;
  for (const uri of urls) {
    try {
      const child = await readManifest(uri, manifest.url);
      list = hlsManifest(await child.blob.text());
      if (list.segments?.length) yield {list, url: child.url};
    } catch (error) {
      failure = error;
    }
  }
  if (failure) throw failure;
}

async function* dashTracks(manifest) {
  const text = await manifest.blob.text();
  const xml = new DOMParser().parseFromString(text, "application/xml");
  if (xml.documentElement.localName !== "MPD" || xml.getElementsByTagNameNS("*", "ContentProtection").length) {
    throw new Error("DASH 清单无效或包含受保护的媒体。");
  }
  const parsed = globalThis.mpdParser.parse(text, {manifestUri: manifest.url});
  const audio = audioEntries(parsed.mediaGroups?.AUDIO).flatMap(group => group.playlists ?? [])
    .sort((a, b) => (a.attributes?.BANDWIDTH ?? 0) - (b.attributes?.BANDWIDTH ?? 0));
  for (const list of audio.slice(0, 4)) yield {list, url: manifest.url};
}

function createSegmentBuffer() {
  const output = [];
  let muxer;
  let hasAudio = false;
  return {
    async append(blob, fmp4) {
      if (fmp4) {
        output.push(blob);
        return;
      }
      if (!muxer) {
        muxer = new globalThis.muxjs.Transmuxer({remux: false, keepOriginalTimestamps: true});
        muxer.on("data", ({type, initSegment, data}) => {
          if (type !== "audio") return;
          if (!hasAudio) output.push(initSegment);
          hasAudio = true;
          output.push(data);
        });
      }
      muxer.push(new Uint8Array(await blob.arrayBuffer()));
      muxer.flush();
    },
    finish() {
      if (muxer && !hasAudio) throw new Error("分片中没有可解码的音轨。");
      return new Blob(output, {type: "audio/mp4"});
    },
  };
}

async function downloadSegments(list, url, kind, signal, maxBytes, onProgress) {
  if (!list.endList) throw new Error("YouTube 只提供了仍在更新的分片清单。");
  const segments = list.segments ?? [];
  if (segments.some(segment => segment.key && segment.key.method !== "NONE")) {
    throw new Error("YouTube 分片需要加密密钥。");
  }
  if (!segments.length && list.sidx?.resolvedUri) {
    const {blob} = await readMedia(list.sidx.resolvedUri, url, signal, maxBytes);
    return blob;
  }
  if (!segments.length) throw new Error("清单没有提供音频分片。");
  const output = createSegmentBuffer();
  let received = 0;
  const reserve = bytes => {
    received += bytes;
    if (received > maxBytes) throw new Error("YouTube 音轨超出下载上限。");
    onProgress(received);
  };
  const downloads = new AbortController();
  const active = AbortSignal.any([signal, downloads.signal]);
  const readSegment = entry => readMedia(entry.resolvedUri ?? entry.uri, url, active, maxBytes, entry.byterange, reserve);
  let previousInit = "";
  try {
    for (let index = 0; index < segments.length; index += 3) {
      const batch = segments.slice(index, index + 3);
      const parts = await Promise.all(batch.map(readSegment));
      for (const [offset, {blob}] of parts.entries()) {
        const init = batch[offset].map;
        const descriptor = init ? JSON.stringify([init.resolvedUri ?? init.uri, init.byterange]) : "";
        if (init && descriptor !== previousInit) {
          const resource = await readSegment(init);
          await output.append(resource.blob, true);
        }
        previousInit = descriptor;
        await output.append(blob, kind === "dash" || Boolean(init));
      }
    }
  } finally {
    downloads.abort();
  }
  return output.finish();
}

export async function* youtubeSegmentAudio(track, {signal, maxBytes, onProgress}) {
  const readManifest = (url, base) => readMedia(url, base, signal, 2 * 1024 * 1024);
  const manifest = await readManifest(track.url);
  const candidates = track.kind === "hls" ? hlsTracks(manifest, readManifest) : dashTracks(manifest);
  let failure;
  for await (const {list, url} of candidates) {
    try {
      yield await downloadSegments(list, url, track.kind, signal, maxBytes, onProgress);
    } catch (error) {
      signal.throwIfAborted();
      if (!failure || error.cause === "youtube-media-forbidden") failure = error;
    }
  }
  if (failure) throw failure;
}
