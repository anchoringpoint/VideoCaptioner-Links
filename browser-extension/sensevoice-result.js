const LANGUAGES = new Set(["zh", "en", "ja", "ko", "yue"]);

export function cleanSenseVoiceResult(result) {
  let language = result.lang?.replace(/^<\|(.*?)\|>$/, "$1");
  if (!LANGUAGES.has(language)) language = undefined;
  const text = (result.text ?? "").replace(/<\|([^|]+)\|>/g, (_, tag) => {
    if (!language && LANGUAGES.has(tag)) language = tag;
    return "";
  }).trim();
  return {text, language};
}
