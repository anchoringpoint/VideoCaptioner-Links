const platform = vclAiPlatform(new URLSearchParams(location.search).get("platform"));
const destination = document.getElementById("handoff-link");
destination.href = platform.url;
destination.textContent = `立即打开 ${platform.label}`;
document.getElementById("handoff-status").textContent = `即将打开 ${platform.label}，按 Ctrl+V 粘贴即可。`;
setTimeout(() => location.replace(platform.url), 1500);
