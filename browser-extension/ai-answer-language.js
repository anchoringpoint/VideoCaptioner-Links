const vclDefaultAiAnswerLanguage = "zh-Hans";
const vclAiAnswerLanguages = new Map([
  ["zh-Hans", "简体中文"],
  ["zh-Hant", "繁体中文"],
  ["en", "英语"],
  ["ja", "日语"],
  ["ko", "韩语"],
  ["fr", "法语"],
  ["de", "德语"],
  ["es", "西班牙语"],
  ["pt", "葡萄牙语"],
  ["it", "意大利语"],
  ["ru", "俄语"],
  ["ar", "阿拉伯语"],
  ["hi", "印地语"],
  ["id", "印度尼西亚语"],
  ["th", "泰语"],
  ["vi", "越南语"],
]);

function vclAiAnswerLanguage(value) {
  return vclAiAnswerLanguages.has(value) ? value : vclDefaultAiAnswerLanguage;
}
