import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";

const bundle = ["batch-group.js", "note-exporter.js"].map(file =>
  readFileSync(new URL(`../../browser-extension/${file}`, import.meta.url), "utf8")).join("\n");
const {vclCreateBatch, vclBatchState, vclBatchText, vclNoteText} = runInNewContext(bundle
  + "\n({vclCreateBatch,vclBatchState,vclBatchText,vclNoteText})", {URL});
const makeGroup = () => vclCreateBatch("g", "123", "UP", [
  {bvid: "BV222", title: "Pick first", duration: "02:15"},
  {bvid: "BV111", title: "Pick last"},
  {bvid: "BV222"}, {bvid: "invalid"},
], 42);

test("batch creation keeps click order and states resolve ready or partial", () => {
  const group = makeGroup();
  assert.equal(group.title, "UP · 2个视频");
  assert.equal(group.createdAt, 42);
  assert.equal(group.items.map(item => item.bvid).join(" "), "BV222 BV111");
  const states = new Map([["BV222", {state: "ready", count: 20}]]);
  assert.equal(vclBatchState(group, states).status, "running");
  states.set("BV111", {state: "failed", count: 0});
  assert.equal(vclBatchState(group, states).status, "partial");
  states.set("BV111", {state: "ready", count: 15});
  const ready = vclBatchState(group, states);
  assert.equal(ready.status, "ready");
  assert.equal(ready.readyCount, 2);
  assert.equal(ready.count, 35);
  states.delete("BV222");
  const expired = vclBatchState(ready, states);
  assert.equal(expired.status, "partial");
  assert.equal(expired.expiredCount, 1);
  assert.equal(vclBatchState(expired, states).items[0].state, "expired");
});

test("batch text and Markdown preserve original numbering and source timestamps", () => {
  const group = makeGroup();
  const parts = group.items.map(item => ({...item, description: "intro", transcript: "transcript",
    url: `https://www.bilibili.com/video/${item.bvid}/`, segments: [{startSec: 19, text: "spoken text"}]}));
  const text = vclBatchText(group, parts.slice(1), "简体中文");
  assert.match(text, /## \[2\/2\] Pick last \(BV111\)/);
  assert.match(text, /用简体中文回答。$/);
  const markdown = vclNoteText({title: group.title, batch: true, total: 2}, parts);
  assert.ok(markdown.startsWith("---\ntitle:"));
  assert.ok(markdown.indexOf("(#batch-1)") < markdown.indexOf("(#batch-2)"));
  assert.match(markdown, /\[00:19\]\(https:\/\/www.bilibili.com\/video\/BV222\/\?t=19\)/);
});
