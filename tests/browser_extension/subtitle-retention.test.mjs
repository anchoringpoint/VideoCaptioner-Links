import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";

const source = readFileSync(new URL("../../browser-extension/subtitle-cache.js", import.meta.url), "utf8");
const {subtitleOutsideSince, subtitleExpired, SUBTITLE_DAY_MS: day, LARGE_SUBTITLE_BYTES: large} =
  runInNewContext(source + "\n({subtitleOutsideSince,subtitleExpired,SUBTITLE_DAY_MS,LARGE_SUBTITLE_BYTES})");
const encoder = new TextEncoder();
const now = 50 * day;

test("old subtitles expire after 15 days or seven days at 512 KiB", () => {
  const small = {transcript: "字幕"};
  const huge = {transcript: "x".repeat(large)};
  assert.equal(subtitleExpired(small, now - 15 * day + 1, now, encoder), false);
  assert.equal(subtitleExpired(small, now - 15 * day, now, encoder), true);
  assert.equal(subtitleExpired(huge, now - 7 * day + 1, now, encoder), false);
  assert.equal(subtitleExpired(huge, now - 7 * day, now, encoder), true);
});

test("watch later aliases pin subtitles and newly removed videos start a new timer", () => {
  const urls = ["BV", "av"];
  const record = {savedAt: now - 20 * day, outsideSince: now - 8 * day};
  assert.equal(subtitleOutsideSince(record, urls, new Set(["av"]), new Set(), now), undefined);
  assert.equal(subtitleOutsideSince(record, urls, new Set(), new Set(["av"]), now), now);
  assert.equal(subtitleOutsideSince(record, urls, new Set(), new Set(), now), record.outsideSince);
  assert.equal(subtitleOutsideSince({savedAt: record.savedAt}, urls, new Set(), new Set(), now), record.savedAt);
});
