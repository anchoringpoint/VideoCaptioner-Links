function vclAiHandoffAddress(platform) {
  const target = new URL(chrome.runtime.getURL("ai-handoff.html"));
  for (const [key, value] of vclAiPlatforms) {
    if (value === platform) target.searchParams.set("platform", key);
  }
  return target.href;
}

async function vclAiLaunch({platform, text, autoSend}, browser = chrome) {
  const permitted = await browser.permissions.contains(vclAiPermissions(platform)).catch(() => false);
  if (!permitted) {
    await browser.tabs.create({url: vclAiHandoffAddress(platform)});
    return "clipboard";
  }

  const tab = await browser.tabs.create({url: platform.url});
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    const current = await browser.tabs.get(tab.id).catch(() => null);
    if (!current) return "closed";
    if (vclAiMatches(platform, current.url) && (!current.pendingUrl || vclAiMatches(platform, current.pendingUrl))) {
      try {
        const [result] = await browser.scripting.executeScript({
          target: {tabId: tab.id}, func: vclFillAiComposer, args: [platform, text, autoSend, deadline],
        });
        return result?.result ?? "clipboard";
      } catch {
        // The initial document can disappear during a same-site redirect.
      }
    } else if (current.status === "complete" && /^https:\/\//.test(current.url ?? "") && !current.pendingUrl) {
      return "clipboard";
    }
    await new Promise(resolve => setTimeout(resolve, 120));
  }
  return "clipboard";
}

async function vclFillAiComposer(platform, text, autoSend, deadline) {
  const newChat = new URL(platform.url).pathname.replace(/\/$/, "");
  const route = location.pathname.replace(/\/$/, "");
  if (location.protocol !== "https:" || location.port || !platform.hosts.includes(location.hostname)
    || (route !== newChat && route !== "")) return "clipboard";
  const notice = message => {
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;z-index:2147483647;top:18px;left:50%;transform:translateX(-50%);pointer-events:none";
    const shadow = host.attachShadow({mode: "closed"});
    const toast = document.createElement("div");
    toast.setAttribute("role", "status");
    toast.style.cssText = "background:#173c30;color:white;padding:11px 18px;border-radius:12px;box-shadow:0 5px 20px #0003;font:14px system-ui,sans-serif;white-space:nowrap";
    toast.textContent = message;
    shadow.append(toast);
    (document.body ?? document.documentElement).append(host);
    setTimeout(() => host.remove(), 5500);
  };
  const find = selectors => selectors.flatMap(selector => Array.from(document.querySelectorAll(selector)))
    .find(element => element.getClientRects().length && !element.closest("[inert], [aria-hidden=true]")
      && !element.matches(":disabled, [aria-disabled=true]"));
  const delay = () => new Promise(resolve => setTimeout(resolve, 100));
  const valueOf = input => input instanceof HTMLTextAreaElement
    ? input.value : input.innerText ?? input.textContent ?? "";
  const normalize = value => value.replace(/[\s\u200b]+/g, " ").trim();

  while (Date.now() < deadline) {
    const matched = find(platform.input);
    const editor = matched?.matches('textarea, [contenteditable="true"]')
      ? matched : matched?.querySelector('textarea, [contenteditable="true"]');
    if (!editor || editor.matches(":disabled, [readonly]")) {
      await delay();
      continue;
    }
    if (normalize(valueOf(editor))) break; // Preserve any draft the user already opened.
    editor.focus();
    if (editor instanceof HTMLTextAreaElement) {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(editor, text);
      editor.dispatchEvent(new InputEvent("input", {bubbles: true, inputType: "insertText"}));
    } else {
      const range = document.createRange();
      range.selectNodeContents(editor);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      if (!document.execCommand("insertText", false, text) && !normalize(valueOf(editor))) {
        editor.textContent = text;
        editor.dispatchEvent(new InputEvent("input", {bubbles: true, inputType: "insertText"}));
      }
    }
    await delay();
    if (normalize(valueOf(editor)) !== normalize(text)) break;
    if (!autoSend) return "filled";
    while (Date.now() < deadline) {
      if (!editor.isConnected || normalize(valueOf(editor)) !== normalize(text)) return "filled";
      const send = find(platform.send);
      if (send) {
        send.click();
        return "send-clicked";
      }
      await delay();
    }
    notice("字幕已填入，请手动发送。");
    return "filled";
  }
  notice("字幕已备好，按 Ctrl+V 粘贴即可");
  return "clipboard";
}
