import { test } from "node:test";
import assert from "node:assert/strict";
import { migrateSettings } from "./migrate";

void test("nothing stored: defaults", () => {
  assert.equal(migrateSettings(null).orphanAge, 7);
});

void test("a partial pass2Action keeps the other defaults", () => {
  const s = migrateSettings({ pass2Action: { type: "add-frontmatter" } });
  assert.deepEqual(s.pass2Action, { type: "add-frontmatter", findLink: "[[Unique Notes]]", frontmatterKey: "up" });
});

void test("defaults are not shared between loads", () => {
  migrateSettings(null).excludeNotes.push("a.md");
  migrateSettings(null).pass2Action.findLink = "x";
  assert.deepEqual(migrateSettings(null).excludeNotes, []);
  assert.equal(migrateSettings(null).pass2Action.findLink, "[[Unique Notes]]");
});

void test("flat frontmatterConditions become one group", () => {
  const condition = { field: "up", op: "is-empty", value: "" };
  assert.deepEqual(migrateSettings({ frontmatterConditions: [condition], conditionMode: "all" }).conditionGroups,
    [{ mode: "all", conditions: [condition] }]);
});
