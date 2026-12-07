import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";

const extension = new URL("../../browser-extension/", import.meta.url);
const script = name => readFileSync(new URL(name, extension), "utf8");
const chrome = {runtime: {getURL: name => `chrome-extension://test/${name}`}};
const {vclAiPlatforms, vclAiPlatform, vclAiPermissions, vclAiMatches, vclAiSummaryText, vclCopyForAi, vclAiLaunch} =
  runInNewContext(script("ai-platforms.js") + script("ai-launch.js") +
    "\n({vclAiPlatforms,vclAiPlatform,vclAiPermissions,vclAiMatches,vclAiSummaryText,vclCopyForAi,vclAiLaunch})",
    {URL, chrome});

test("AI destinations and redirects are HTTPS allowlisted optional hosts", () => {
  const expected = {
    deepseek: "chat.deepseek.com", gemini: "gemini.google.com", chatgpt: "chatgpt.com",
    claude: "claude.ai", doubao: "www.doubao.com", kimi: "kimi.moonshot.cn",
  };
  const manifest = JSON.parse(script("manifest.json"));
  assert.equal(vclAiPlatforms.size, Object.keys(expected).length);
  for (const [key, host] of Object.entries(expected)) {
    const platform = vclAiPlatform(key);
    assert.equal(new URL(platform.url).hostname, host);
    for (const origin of vclAiPermissions(platform).origins) {
      assert.ok(manifest.optional_host_permissions.includes(origin));
      assert.ok(!manifest.host_permissions.includes(origin));
    }
    assert.ok(vclAiMatches(platform, platform.url));
    assert.ok(!vclAiMatches(platform, `https://${host}.invalid/`));
    assert.ok(!vclAiMatches(platform, `http://${host}/`));
    assert.ok(!vclAiMatches(platform, `https://${host}/conversation/existing`));
  }
  assert.ok(vclAiMatches(vclAiPlatform("kimi"), "https://www.kimi.com/"));
});

test("clipboard content is identical to the payload and written before opening", async () => {
  const calls = [];
  const payload = "标题\n\n简介\n介绍\n\n字幕\n视频原文\n\n用简体中文回答";
  assert.equal(await vclCopyForAi(payload, async text => {
    calls.push(["clipboard", text]);
    return true;
  }, async text => calls.push(["open", text])), true);
  assert.deepEqual(calls, [["clipboard", payload], ["open", payload]]);
  assert.equal(await vclCopyForAi(payload, async () => false, () => assert.fail("opened without fallback")), false);
});

test("AI summaries add only a user-provided nonblank prefix", () => {
  const subtitles = "视频标题\n\n字幕\n正文\n\n用简体中文回答。";
  assert.equal(vclAiSummaryText(subtitles), subtitles);
  assert.equal(vclAiSummaryText(subtitles, " \n "), subtitles);
  assert.equal(vclAiSummaryText(subtitles, "  提炼论点\n列出证据  "), `提炼论点\n列出证据\n\n${subtitles}`);
});

test("permission rejection opens the clipboard handoff without injection or transcript URL parameters", async () => {
  let opened;
  const platform = vclAiPlatform("chatgpt");
  const browser = {
    permissions: {contains: async () => false},
    tabs: {create: async ({url}) => { opened = new URL(url); }},
    scripting: {executeScript: () => assert.fail("injected without permission")},
  };
  assert.equal(await vclAiLaunch({platform, text: "private transcript", autoSend: true}, browser), "clipboard");
  assert.equal(opened.pathname, "/ai-handoff.html");
  assert.equal(opened.searchParams.get("platform"), "chatgpt");
  assert.ok(!opened.href.includes("private"));
});

test("authorized injection is confined to an exact target host and does not send by default", async () => {
  const platform = vclAiPlatform("claude");
  const browser = {
    permissions: {contains: async () => true},
    tabs: {create: async () => ({id: 8}), get: async () => ({url: platform.url, status: "complete"})},
    scripting: {executeScript: async ({target, args}) => {
      assert.equal(target.tabId, 8);
      assert.equal(args[1], "private transcript");
      assert.equal(args[2], false);
      return [{result: "filled"}];
    }},
  };
  assert.equal(await vclAiLaunch({platform, text: "private transcript", autoSend: false}, browser), "filled");
  browser.tabs.get = async () => ({url: "https://not-claude.invalid/", status: "complete"});
  browser.scripting.executeScript = () => assert.fail("injected into a redirected host");
  assert.equal(await vclAiLaunch({platform, text: "private transcript", autoSend: true}, browser), "clipboard");
});
