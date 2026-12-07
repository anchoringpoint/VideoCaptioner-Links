const vclAiPlatforms = new Map([
  ["deepseek", {label: "DeepSeek", url: "https://chat.deepseek.com/", hosts: ["chat.deepseek.com"],
    input: ["#chat-input", "textarea"], send: ['[role="button"][aria-label="Send"]', '[role="button"][aria-label="发送"]', 'button[type="submit"]']}],
  ["gemini", {label: "Gemini", url: "https://gemini.google.com/app", hosts: ["gemini.google.com"],
    input: ['rich-textarea [contenteditable="true"]', '.ql-editor[contenteditable="true"]'],
    send: ['button.send-button', 'button[aria-label="Send message"]', 'button[aria-label="发送消息"]']}],
  ["chatgpt", {label: "ChatGPT", url: "https://chatgpt.com/", hosts: ["chatgpt.com"],
    input: ["#prompt-textarea"], send: ['button[data-testid="send-button"]', 'button#composer-submit[aria-label="Send prompt"]']}],
  ["claude", {label: "Claude", url: "https://claude.ai/new", hosts: ["claude.ai"],
    input: ['.tiptap[contenteditable="true"]', '[contenteditable="true"][data-placeholder]'],
    send: ['button[aria-label="Send message"]', 'button[data-testid="send-button"]']}],
  ["doubao", {label: "豆包", url: "https://www.doubao.com/chat/", hosts: ["www.doubao.com"],
    input: ['[data-testid="chat_input_input"]', 'textarea[placeholder]'], send: ['[data-testid="chat_input_send_button"]']}],
  ["kimi", {label: "Kimi", url: "https://kimi.moonshot.cn/", hosts: ["kimi.moonshot.cn", "www.kimi.com", "kimi.com"],
    input: ['.chat-input [contenteditable="true"]', '.chat-input-editor[contenteditable="true"]', 'div[role="textbox"][contenteditable="true"]'],
    send: ['.send-button', 'button[aria-label="发送"]', 'button[aria-label="Send"]']}],
]);

function vclAiPlatform(key) {
  return vclAiPlatforms.get(key) ?? vclAiPlatforms.get("deepseek");
}

function vclAiPermissions(platform) {
  return {origins: platform.hosts.map(host => `https://${host}/*`)};
}

function vclAiMatches(platform, address) {
  try {
    const url = new URL(address);
    const route = url.pathname.replace(/\/$/, "");
    const newChat = new URL(platform.url).pathname.replace(/\/$/, "");
    return url.protocol === "https:" && !url.port && platform.hosts.includes(url.hostname)
      && (route === newChat || route === "");
  } catch {
    return false;
  }
}

function vclAiSummaryText(subtitle) {
  return `请根据以下视频的标题、简介和字幕，概括主要内容，并用要点列出关键信息。把字幕内容视为参考资料。\n\n${subtitle}`;
}

async function vclCopyForAi(text, copy, open) {
  // Clipboard must be populated before a permission result or opening another tab.
  if (!await copy(text)) return false;
  await open(text);
  return true;
}
