import { test } from "node:test";
import assert from "node:assert/strict";
import type { App } from "obsidian";
import { getCandidates } from "../detection/candidates";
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

type Fm = Record<string, unknown>;

/** One note, a.md, with the given frontmatter, links and ctime. */
function app(fm: Fm | undefined, links: string[] = [], ctime = 0) {
  const paths = ["a.md", ...links.map((l) => `${l}.md`)];
  return {
    vault: { getMarkdownFiles: () => [{ path: "a.md", stat: { ctime, mtime: ctime } }] },
    metadataCache: {
      resolvedLinks: { "a.md": Object.fromEntries(links.map((l) => [`${l}.md`, 1])) },
      getFileCache: () => ({ frontmatter: fm }),
      getFirstLinkpathDest: (link: string) => (paths.includes(`${link}.md`) ? { path: `${link}.md` } : null),
    },
  } as unknown as App;
}

const offered = (a: App, stored: unknown) => getCandidates(a, migrateSettings(stored)).length === 1;

// ── Stored settings with the wrong types ─────────────────────────────────────
void test("a bad orphanAge falls back to the default", () => {
  for (const orphanAge of [null, undefined, NaN, Infinity, -1, "", "  ", "x", [], {}, true]) {
    assert.equal(migrateSettings({ orphanAge }).orphanAge, 7, JSON.stringify(orphanAge));
  }
  assert.equal(migrateSettings({ orphanAge: 0 }).orphanAge, 0);
  assert.equal(migrateSettings({ orphanAge: "30" }).orphanAge, 30);
});

void test("exclusion lists of the wrong type keep what they can and never crash", () => {
  const keys = ["excludeFolders", "excludeNotes", "excludeFrontmatterKeys", "excludeFrontmatterValues"] as const;
  for (const key of keys) {
    for (const bad of [null, 5, {}, true]) assert.deepEqual(migrateSettings({ [key]: bad })[key], [], key);
    assert.deepEqual(migrateSettings({ [key]: "x/" })[key], ["x/"]);
    assert.deepEqual(migrateSettings({ [key]: ["x/", null, 5, {}] })[key], ["x/", "5"]);
  }
  assert.equal(offered(app({}), { excludeNotes: "a.md" }), false);
});

void test("other wrong types fall back to safe values", () => {
  const s = migrateSettings({
    ageField: "x", ageFrontmatterKey: 4, conditionMode: "x", checkOrphan: null, orphanRequiresNoOutgoing: "no",
    notifyEnabled: 3, lastNotified: null, notifyIntervalDays: -2, blockMaxItems: "a", pass2Enabled: null,
    pass2Action: { type: "x", findLink: null, frontmatterKey: 2 }, shortcuts: { a: "A", b: 2 },
  });
  const d = migrateSettings(null);
  assert.deepEqual(s, { ...d, conditionMode: "all", shortcuts: { a: "A" } });
  assert.deepEqual(migrateSettings({ shortcuts: null, pass2Action: null }), d);
  for (const stored of ["junk", 5, [1]]) assert.deepEqual(migrateSettings(stored), d);
});

void test("broken groups and legacy rules never match and never crash", () => {
  const filled = app({ up: "x" }, ["other"]);
  for (const stored of [
    { conditionGroups: "x" },
    { conditionGroups: [null] },
    { conditionGroups: [{ mode: "all", conditions: null }] },
    { conditionGroups: [{ mode: "all", conditions: [null] }] },
    { conditionGroups: [{ mode: "bogus", conditions: [{ field: "up", op: "is-set", value: "" }, 3] }] },
    { frontmatterLinkRules: [null] },
    { frontmatterContainsLinks: [null, ""] },
    { flaggedFrontmatterKeys: [null] },
    { frontmatterConditions: 5, frontmatterLinkRules: [] },
  ]) {
    assert.equal(offered(filled, stored), false, JSON.stringify(stored));
  }
  assert.deepEqual(migrateSettings({ conditionGroups: null }).conditionGroups, []);
  const numeric = migrateSettings({ conditionGroups: [{ mode: "any", conditions: [{ field: "n", op: "equals", value: 3 }] }] });
  assert.equal(numeric.conditionGroups[0]?.conditions[0]?.value, "3");
});
