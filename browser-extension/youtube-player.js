const VCL_YOUTUBE_ORIGIN = "https://www.youtube.com";
const VCL_YOUTUBE_PLAYER_URL = VCL_YOUTUBE_ORIGIN + "/youtubei/v1/player?prettyPrint=false";
const VCL_YOUTUBE_PLAYER_RULE = 2494;
const VCL_YOUTUBE_CLIENTS = [
  {
    id: "5",
    agent: "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)",
    client: {clientName: "IOS", clientVersion: "20.10.4", deviceMake: "Apple", deviceModel: "iPhone16,2",
      osName: "iPhone", osVersion: "18.3.2.22D82"},
  },
  {
    id: "92",
    agent: "com.google.ios.youtubeproducer/0.147.945 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)",
    client: {clientName: "IOS_PRODUCER", clientVersion: "0.147.945", deviceMake: "Apple", deviceModel: "iPhone16,2",
      osName: "iPhone", osVersion: "18.3.2.22D82"},
  },
  {
    id: "101",
    agent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15",
    client: {clientName: "VISIONOS", clientVersion: "1.02", deviceMake: "Apple", deviceModel: "RealityDevice17,1",
      osName: "visionOS", osVersion: "26.5.23O471"},
  },
  {
    id: "28",
    agent: "com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip",
    client: {clientName: "ANDROID_VR", clientVersion: "1.60.19", deviceMake: "Oculus", deviceModel: "Quest 3",
      androidSdkVersion: 32, osName: "Android", osVersion: "12L"},
  },
];

let vclYouTubePlayerRequests = Promise.resolve();

function vclYouTubePlayerRequest(videoId, {client, id, agent}) {
  const request = vclYouTubePlayerRequests.then(async () => {
    const mediaRule = 2500 + Number(id);
    const requestHeaders = [
      {header: "Origin", operation: "remove"}, {header: "Cookie", operation: "remove"},
      {header: "User-Agent", operation: "set", value: agent},
    ];
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [VCL_YOUTUBE_PLAYER_RULE, mediaRule],
      addRules: [{
        id: VCL_YOUTUBE_PLAYER_RULE,
        priority: 1,
        condition: {urlFilter: `|${VCL_YOUTUBE_PLAYER_URL}|`, initiatorDomains: [chrome.runtime.id],
          requestMethods: ["post"], resourceTypes: ["xmlhttprequest"]},
        action: {type: "modifyHeaders", requestHeaders},
      }, {
        id: mediaRule,
        priority: 1,
        condition: {
          regexFilter: `^https://[a-z0-9.-]+\\.googlevideo\\.com/videoplayback\\?(.*&)?c=${client.clientName}(&|$)`,
          initiatorDomains: [chrome.runtime.id],
          requestMethods: ["get"],
          resourceTypes: ["xmlhttprequest"],
        },
        action: {type: "modifyHeaders", requestHeaders},
      }],
    });
    try {
      const response = await fetch(VCL_YOUTUBE_PLAYER_URL, {
        method: "POST", credentials: "omit", redirect: "error", cache: "no-store",
        signal: AbortSignal.timeout(8_000),
        headers: {"Content-Type": "application/json", "X-YouTube-Client-Name": id,
          "X-YouTube-Client-Version": client.clientVersion},
        body: JSON.stringify({videoId, context: {client: {...client, hl: "en", gl: "US"}}}),
      });
      if (!response.ok) throw new Error(`读取 YouTube 播放信息失败（HTTP ${response.status}）。`);
      return await response.json();
    } finally {
      await chrome.declarativeNetRequest.updateSessionRules({removeRuleIds: [VCL_YOUTUBE_PLAYER_RULE]});
    }
  });
  vclYouTubePlayerRequests = request.catch(() => {});
  return request;
}

async function vclReadYouTubeCaption(player, language) {
  const tracks = player.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
  const preferred = (language === "auto" ? chrome.i18n.getUILanguage() : language).split("-")[0];
  const matches = track => track.languageCode?.split("-")[0] === preferred;
  const ordered = [...tracks].sort((a, b) => Number(matches(b)) - Number(matches(a))
    || Number(b.kind !== "asr") - Number(a.kind !== "asr"));
  for (const track of ordered.slice(0, 2)) {
    const segments = await vclReadYouTubeTimedText(track.baseUrl);
    if (!segments.length) continue;
    const {title, author, shortDescription: description} = player.videoDetails;
    return {title, author, description, segments, transcript: segments.map(segment => segment.text).join("\n")};
  }
  return null;
}

async function vclReadYouTubeTimedText(baseUrl) {
  try {
    const url = new URL(baseUrl, VCL_YOUTUBE_ORIGIN);
    if (url.origin !== VCL_YOUTUBE_ORIGIN || url.pathname !== "/api/timedtext") return [];
    url.searchParams.set("fmt", "json3");
    const response = await fetch(url, {credentials: "omit", redirect: "error", signal: AbortSignal.timeout(4_000)});
    if (!response.ok) return [];
    const {events = []} = await response.json();
    return events.flatMap(event => {
      const text = event.segs?.map(piece => piece.utf8).join("").trim();
      if (!text || !Number.isFinite(event.tStartMs)) return [];
      const startSec = event.tStartMs / 1000;
      return [{startSec, endSec: startSec + (event.dDurationMs ?? 0) / 1000, text}];
    });
  } catch {
    return [];
  }
}
