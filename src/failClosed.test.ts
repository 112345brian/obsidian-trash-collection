import { test } from "node:test";
import assert from "node:assert/strict";
import type { App, TFile } from "obsidian";
import { getAge, getCandidates } from "./candidates";
import { evalCondition, frontmatterValueStrings } from "./conditions";
import { migrateSettings } from "./migrate";
import { TrashCollectionSettingsTab } from "./settings";

const DAY = 86_400_000;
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

// ── Placeholders ─────────────────────────────────────────────────────────────
const containing = (value: string) => ({ conditionGroups: [{ mode: "any", conditions: [{ field: "tags", op: "contains", value }] }] });

void test("a bare contains value is not a placeholder link target", () => {
  assert.equal(offered(app(undefined, ["project"]), containing("project")), false);
});

void test("a wikilink value with an alias or heading is a placeholder", () => {
  for (const value of ["[[project]]", "[[project|P]]", "[[project#Top]]"]) {
    assert.equal(offered(app(undefined, ["project"]), containing(value)), true, value);
  }
});

// ── Age from frontmatter ─────────────────────────────────────────────────────
const byKey = { ageField: "frontmatter" };
const CTIME = new Date(2020, 0, 1).getTime();
/** The date getAge read, as epoch ms. */
function dateRead(raw: unknown, key = "date-created"): number {
  const file = { path: "a.md", stat: { ctime: CTIME, mtime: CTIME } } as TFile;
  const before = Date.now();
  const age = getAge(app({ [key]: raw }, [], CTIME), file, migrateSettings(byKey));
  return Math.round((before - age) / 1000) * 1000;
}

void test("compact and ISO-like dates are local time", () => {
  const day = new Date(2026, 11, 27).getTime();
  const minute = new Date(2026, 11, 27, 9, 30).getTime();
  const second = new Date(2026, 11, 27, 9, 30, 15).getTime();
  for (const raw of [20261227, "20261227", "2026-12-27", "2026/12/27", " 2026-12-27 "]) assert.equal(dateRead(raw), day, String(raw));
  for (const raw of [202612270930, "202612270930", "2026-12-27T09:30", "2026-12-27 09:30"]) assert.equal(dateRead(raw), minute, String(raw));
  for (const raw of [20261227093015, "20261227093015", "2026-12-27T09:30:15", "2026-12-27T09:30:15.250"]) assert.equal(dateRead(raw), second, String(raw));
});

void test("time zones, epoch ms and Date values are honoured", () => {
  const utc = Date.UTC(2026, 11, 27, 9, 30);
  for (const raw of ["2026-12-27T09:30Z", "2026-12-27T11:30+02:00", "2026-12-27T04:30:00-0500", utc, new Date(utc)]) {
    assert.equal(dateRead(raw), utc, String(raw));
  }
});

void test("anything else falls back to ctime", () => {
  const bad = [2026, "2026", "2026-12", 20261327, 20260230, "2026-02-30", 202612272460, 5, 0, -1, NaN, Infinity,
    1e17, true, false, null, "", "yesterday", "Draft 2020", "v 1", ["2020-01-01"], { y: 2020 }, "1800000000000"];
  for (const raw of bad) assert.equal(dateRead(raw), CTIME, JSON.stringify(raw));
});

void test("the age key is matched like an Obsidian property: ignoring case", () => {
  assert.equal(dateRead("2026-12-27", "Date-Created"), new Date(2026, 11, 27).getTime());
});

void test("ctime and mtime ages are unchanged for the block and the modal", () => {
  const file = { path: "a.md", stat: { ctime: Date.now() - 3 * DAY, mtime: Date.now() - DAY } } as TFile;
  assert.equal(Math.floor(getAge(app({}), file, migrateSettings(null)) / DAY), 3);
  assert.equal(Math.floor(getAge(app({}), file, migrateSettings({ ageField: "mtime" })) / DAY), 1);
});

// ── Exclusions ───────────────────────────────────────────────────────────────
void test("an exclusion key matches any case and any truthy spelling", () => {
  const stored = { excludeFrontmatterKeys: ["permanent"] };
  for (const fm of [{ Permanent: true }, { permanent: "True" }, { PERMANENT: "yes" }, { permanent: [true] },
    { permanent: ["Yes"] }, { permanent: false, Permanent: true }]) {
    assert.equal(offered(app(fm), stored), false, JSON.stringify(fm));
  }
  for (const fm of [{ permanent: false }, { permanent: "no" }, { permanent: [] }, { permanent: null }, { other: true }]) {
    assert.equal(offered(app(fm), stored), true, JSON.stringify(fm));
  }
});

void test("an excluded value is found inside objects and lists", () => {
  const stored = { excludeFrontmatterValues: ["[[Home]]"] };
  for (const fm of [{ up: "[[Home]]" }, { up: ["x", "[[Home]]"] }, { up: { a: "[[Home]]" } },
    { up: [{ a: ["[[Home]]"] }] }]) {
    assert.equal(offered(app(fm), stored), false, JSON.stringify(fm));
  }
  assert.equal(offered(app({ up: [{ a: "[[Work]]" }] }), stored), true);
  // the metadata offsets are not a value
  assert.equal(offered(app({ position: { start: 1234, end: 1240 } }), { excludeFrontmatterValues: ["1234"] }), true);
});

void test("a list holding an odd object does not throw", () => {
  const value: unknown = [{ toString: 1 }, null, "x"];
  assert.ok(frontmatterValueStrings(value).includes("x"));
  assert.equal(evalCondition({ field: "up", op: "contains", value: "x" }, { up: value }), true);
});

// ── Conditions ───────────────────────────────────────────────────────────────
void test("a condition field matches ignoring case", () => {
  const fm = { Up: "[[Home]]" };
  assert.equal(evalCondition({ field: "up", op: "is-empty", value: "" }, fm), false);
  assert.equal(evalCondition({ field: "up", op: "is-set", value: "" }, fm), true);
  assert.equal(evalCondition({ field: "up", op: "not-contains", value: "Home" }, fm), false);
  assert.equal(evalCondition({ field: "UP", op: "equals", value: "[[Home]]" }, fm), true);
});

void test("a malformed condition never matches", () => {
  const fm = { up: "x" };
  for (const cond of [
    { field: "up", op: "contains", value: "" },
    { field: "up", op: "contains" },
    { field: "up", op: "not-equals" },
    { field: "up", op: "contains", value: 5 },
    { op: "is-empty", value: "" },
    { field: "", op: "is-empty", value: "" },
    { field: "up", op: "bogus", value: "x" },
  ]) {
    assert.equal(evalCondition(cond as never, fm), false, JSON.stringify(cond));
  }
});

// ── Stored settings with the wrong types ─────────────────────────────────────
void test("a bad orphanAge falls back to the default", () => {
  for (const orphanAge of [null, undefined, NaN, Infinity, -1, "", "  ", "x", [], {}, true]) {
    assert.equal(migrateSettings({ orphanAge }).orphanAge, 7, JSON.stringify(orphanAge));
  }
  assert.equal(migrateSettings({ orphanAge: 0 }).orphanAge, 0);
  assert.equal(migrateSettings({ orphanAge: "30" }).orphanAge, 30);
});

void test("getCandidates does not pass every note on a bad age set after loading", () => {
  const fresh = app(undefined, [], Date.now());
  for (const orphanAge of [NaN, -1, null]) {
    const settings = Object.assign(migrateSettings(null), { orphanAge });
    assert.equal(getCandidates(fresh, settings).length, 0, String(orphanAge));
  }
  assert.equal(getCandidates(fresh, Object.assign(migrateSettings(null), { orphanAgeUnit: "toString" })).length, 0);
  assert.equal(offered(fresh, { orphanAgeUnit: "toString" }), false);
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

void test("the settings tab can render what migration makes of junk", () => {
  const settings = migrateSettings({ excludeFolders: null, shortcuts: null, conditionGroups: [null], pass2Action: 4 });
  const tab = Object.create(TrashCollectionSettingsTab.prototype) as TrashCollectionSettingsTab;
  Object.assign(tab, { plugin: { settings }, app: {} });
  assert.ok(tab.getSettingDefinitions().length > 0);
});
