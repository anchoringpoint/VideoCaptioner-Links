const vclDefaultAiAnswerLanguage = "zh-Hans";
const vclAiAnswerLanguages = new Map([
  ["zh-Hans", {label: "简体中文", promptName: "简体中文"}],
  ["zh-Hant", {label: "繁體中文", promptName: "繁体中文"}],
  ["en", {label: "English", promptName: "英语"}],
  ["ja", {label: "日本語", promptName: "日语"}],
  ["ko", {label: "한국어", promptName: "韩语"}],
  ["fr", {label: "Français", promptName: "法语"}],
  ["de", {label: "Deutsch", promptName: "德语"}],
  ["es", {label: "Español", promptName: "西班牙语"}],
  ["pt", {label: "Português", promptName: "葡萄牙语"}],
  ["it", {label: "Italiano", promptName: "意大利语"}],
  ["ru", {label: "Русский", promptName: "俄语"}],
  ["ar", {label: "العربية", promptName: "阿拉伯语"}],
  ["hi", {label: "हिन्दी", promptName: "印地语"}],
  ["id", {label: "Bahasa Indonesia", promptName: "印度尼西亚语"}],
  ["th", {label: "ภาษาไทย", promptName: "泰语"}],
  ["vi", {label: "Tiếng Việt", promptName: "越南语"}],
]);

function vclAiAnswerLanguage(value) {
  return vclAiAnswerLanguages.has(value) ? value : vclDefaultAiAnswerLanguage;
}
