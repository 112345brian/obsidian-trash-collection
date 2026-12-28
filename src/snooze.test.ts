import assert from "node:assert/strict";
import { test } from "node:test";
import { isSnoozed, snooze, unsnooze } from "./snooze";
import { migrateSettings } from "./migrate";
import { renameExclusions } from "./exclusions";

const DAY = 86_400_000;

void test("a kept note is skipped until the snooze runs out", () => {
  const s = migrateSettings(null);
  snooze(s, "a.md", 1000);
  assert.equal(isSnoozed(s, "a.md", 1000 + 29 * DAY), true);
  assert.equal(isSnoozed(s, "a.md", 1000 + 30 * DAY), false);
  assert.equal(isSnoozed(s, "toString", 1000), false);
  unsnooze(s, "a.md");
  assert.equal(isSnoozed(s, "a.md", 1000), false);
});

void test("expired entries are dropped and 0 days keeps nothing", () => {
  const s = migrateSettings({ keptNotes: { "old.md": 0, "bad.md": "x" } });
  snooze(s, "a.md", 100 * DAY);
  assert.deepEqual(Object.keys(s.keptNotes), ["a.md"]);
  s.keepSnoozeDays = 0;
  snooze(s, "b.md", 100 * DAY);
  assert.deepEqual(s.keptNotes, {});
});

void test("a snooze follows a renamed folder", () => {
  const s = migrateSettings({ keptNotes: { "x/a.md": 5 } });
  assert.equal(renameExclusions(s, "x", "y"), true);
  assert.deepEqual(s.keptNotes, { "y/a.md": 5 });
});

void test("linking is off for new installs and stored choices are left alone", () => {
  assert.equal(migrateSettings(null).pass2Enabled, false);
  assert.equal(migrateSettings({ pass2Enabled: true }).pass2Enabled, true);
});
