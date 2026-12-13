async function vclReadYouTubeBackground(videoId, language, audioOnly) {
  const origin = "https://www.youtube.com";
  if (location.origin !== origin || !/^[\w-]{11}$/.test(videoId)) return null;
  const signal = AbortSignal.timeout(12_000);
  const response = await fetch(`/watch?v=${videoId}`, {credentials: "same-origin", signal});
  if (!response.ok) return {error: `读取 YouTube 视频资料失败（HTTP ${response.status}）。`};
  const address = new URL(response.url);
  if (address.origin !== origin || address.pathname !== "/watch" || address.searchParams.get("v") !== videoId) return null;
  const html = await response.text();
  const marker = /(?:\bytInitialPlayerResponse|\["ytInitialPlayerResponse"\])\s*=\s*(?=\{)/.exec(html);
  if (!marker) return null;
  const begin = marker.index + marker[0].length;
  const end = html.indexOf("</script>", begin);
  if (end < 0) return null;
  let depth = 0;
  let quoted = false;
  let index = begin;
  for (; index < end; index += 1) {
    const character = html[index];
    if (quoted && character === "\\") index += 1;
    else if (character === '"') quoted = !quoted;
    else if (!quoted && character === "{") depth += 1;
    else if (!quoted && character === "}" && --depth === 0) break;
  }
  if (index >= end) return null;
  const player = JSON.parse(html.slice(begin, index + 1));
  if (player?.videoDetails?.videoId !== videoId || player.playabilityStatus?.status !== "OK" || player.videoDetails.isLive) return null;
  const {title, author, shortDescription: description} = player.videoDetails;
  const tracks = player.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
  const preferred = language === "auto" ? document.documentElement.lang : language;
  const track = tracks.find(item => preferred && item.languageCode?.split("-")[0] === preferred.split("-")[0] && item.kind !== "asr")
    ?? tracks.find(item => preferred && item.languageCode?.split("-")[0] === preferred.split("-")[0])
    ?? tracks.find(item => item.kind !== "asr") ?? tracks[0];
  if (!audioOnly && track?.baseUrl) {
    const url = new URL(track.baseUrl, origin);
    if (url.origin === origin && url.pathname === "/api/timedtext") {
      url.searchParams.set("fmt", "json3");
      const captions = await fetch(url, {credentials: "same-origin", signal}).then(async reply => reply.ok ? reply.json() : null).catch(() => null);
      const segments = (captions?.events ?? []).flatMap(event => {
        const text = event.segs?.map(piece => piece.utf8).join("").trim();
        if (!text || !Number.isFinite(event.tStartMs)) return [];
        const startSec = event.tStartMs / 1000;
        return [{startSec, endSec: startSec + (event.dDurationMs ?? 0) / 1000, text}];
      });
      if (segments.length) return {title, author, description, segments, transcript: segments.map(segment => segment.text).join("\n")};
    }
  }
  return {videoDetails: {title, author, shortDescription: description}, streamingData: player.streamingData};
}
