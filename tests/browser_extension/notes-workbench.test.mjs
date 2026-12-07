import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";

const directory = new URL("../../browser-extension/", import.meta.url);
const scripts = ["video-page.js", "note-exporter.js", "collection-data.js", "local-files.js"]
  .map(name => readFileSync(new URL(name, directory), "utf8")).join("\n");
const api = runInNewContext(scripts + "\n({vclNoteText,vclNoteUrl,vclObsidianUri,vclCollectionEpisodes,"
  + "vclUniqueEpisodes,vclCollectionAiText,vclCollectionNeedsAttachment,vclLocalPending,vclLocalProgress,vclSrtText})", {URL});

test("a Markdown note quotes frontmatter and keeps original video and part identifiers", () => {
  const note = api.vclNoteText({title: '标题: "引号"', author: "作者", url: "https://www.bilibili.com/video/BV1a/?p=2",
    language: "zh", segments: [{startSec: 195, text: "有效 <正文>"}]}, [], new Date("2026-01-01T00:00:00Z"));
  assert.ok(note.startsWith('---\ntitle: "标题: \\"引号\\""\nauthor: "作者"\nchannel: "作者"\nsource: "Bilibili"'));
  assert.match(note, /created_at: "2026-01-01T00:00:00.000Z"/);
  assert.ok(note.includes("[03:15](https://www.bilibili.com/video/BV1a/?p=2&t=195) 有效 &lt;正文&gt;"));
  assert.equal(api.vclNoteUrl("https://www.youtube.com/watch?v=abcdefghijk", 30), "https://www.youtube.com/watch?v=abcdefghijk&t=30");
  assert.equal(api.vclNoteUrl("javascript:alert(1)", 1), "");
  assert.equal(api.vclNoteUrl("https://www.youtube.com.example/watch?v=x", 1), "");
});

test("local note sections have timestamps and large Obsidian URLs fall back to clipboard", () => {
  const text = api.vclNoteText({title: "课堂", platform: "本地文件",
    segments: [{startSec: 3603, text: "下半场"}]});
  assert.ok(text.includes("**01:00:03** 下半场"));
  assert.equal(api.vclObsidianUri("标题", "短笔记").startsWith("obsidian://new?name="), true);
  assert.equal(api.vclObsidianUri("标题", "长".repeat(2000)), "");
  assert.match(api.vclNoteText({url: "https://www.bilibili.com/video/BV1a/", transcript: "无时间轴缓存"}), /当前字幕缓存没有时间轴/);
});

test("collection order, split routes and the selected P numbers survive merging", () => {
  const entries = api.vclUniqueEpisodes(api.vclCollectionEpisodes({
    title: "合集", bvid: "BV1a", pages: [{page: 1, part: "开头"}, {page: 2, part: "结尾"}],
    ugc_season: {sections: [{episodes: [{bvid: "BV1a"}, {bvid: "BV1b", title: "附集"}]}]},
  }, "https://www.bilibili.com/video/BV1a/?p=2"));
  assert.deepEqual(Array.from(entries, item => item.url), [
    "https://www.bilibili.com/video/BV1a/", "https://www.bilibili.com/video/BV1a/?p=2", "https://www.bilibili.com/video/BV1b/",
  ]);
  const parts = [entries[0], entries[2]].map(part => ({...part, transcript: part.title}));
  const text = api.vclCollectionAiText(parts, "简体中文");
  assert.ok(text.indexOf("## P1：开头") < text.indexOf("## P3：附集"));
  assert.ok(api.vclNoteText({title: "合集"}, parts).includes("## P3：附集"));
  assert.equal(api.vclCollectionNeedsAttachment("字".repeat(24001)), true);
  assert.equal(api.vclCollectionNeedsAttachment("短字幕"), false);
});

test("workbench queue states, measured realtime speed and SRT milliseconds", () => {
  for (const status of ["queued", "running"]) assert.equal(api.vclLocalPending({status}), true);
  for (const status of ["ready", "canceled", "error"]) assert.equal(api.vclLocalPending({status}), false);
  assert.equal(api.vclLocalProgress(0, 0, 100).remainingSeconds, undefined);
  const stats = api.vclLocalProgress(5000, 25 * 16000, 50 * 16000);
  assert.equal(stats.rtf, 0.2);
  assert.equal(stats.speed, 5);
  assert.equal(stats.remainingSeconds, 10);
  assert.ok(api.vclSrtText([{startSec: 3.125, endSec: 6.5, text: "结果"}]).includes("00:00:03,125 --> 00:00:06,500\n结果"));
});
