import { test } from "node:test";
import assert from "node:assert/strict";
import type { App, TFile } from "obsidian";
import { getCandidates } from "./candidates";
import { migrateSettings } from "../settings/migrate";

function fakeApp(paths: string[], resolvedLinks: Record<string, Record<string, number>> = {}) {
  return {
    vault: { getMarkdownFiles: () => paths.map((path) => ({ path, stat: { ctime: 0, mtime: 0 } })) },
    metadataCache: {
      resolvedLinks,
      getFileCache: () => null,
      getFirstLinkpathDest: (link: string) => (paths.includes(`${link}.md`) ? { path: `${link}.md` } : null),
    },
  } as unknown as App;
}

const paths = (app: App, stored: object) => getCandidates(app, migrateSettings(stored)).map((f) => f.path);

void test("excluding a folder, and '/' for the vault root", () => {
  const app = fakeApp(["root.md", "a/x.md", "b/y.md"]);
  assert.deepEqual(paths(app, { excludeFolders: ["a/"] }), ["root.md", "b/y.md"]);
  assert.deepEqual(paths(app, { excludeFolders: ["/"] }), ["a/x.md", "b/y.md"]);
});

void test("an empty group neither flags nor suppresses", () => {
  const app = fakeApp(["a.md"]);
  assert.deepEqual(paths(app, { conditionMode: "all", conditionGroups: [{ mode: "all", conditions: [] }] }), ["a.md"]);
});

void test("strict orphan ignores a link to a placeholder", () => {
  const app = fakeApp(["a.md", "Unique Notes.md"], { "a.md": { "Unique Notes.md": 1 } });
  const conditionGroups = [{ mode: "any", conditions: [{ field: "up", op: "contains", value: "[[Unique Notes]]" }] }];
  assert.deepEqual(paths(app, { conditionGroups }), ["a.md"]);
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

void test("getCandidates does not pass every note on a bad age set after loading", () => {
  const fresh = app(undefined, [], Date.now());
  for (const orphanAge of [NaN, -1, null]) {
    const settings = Object.assign(migrateSettings(null), { orphanAge });
    assert.equal(getCandidates(fresh, settings).length, 0, String(orphanAge));
  }
  assert.equal(getCandidates(fresh, Object.assign(migrateSettings(null), { orphanAgeUnit: "toString" })).length, 0);
  assert.equal(offered(fresh, { orphanAgeUnit: "toString" }), false);
});

const file = { path: "a.md", basename: "a", stat: { ctime: 0, mtime: 0 } } as unknown as TFile;

void test("an excluded link protects quoted, unquoted and aliased forms", () => {
  for (const up of ["[[Home]]", [["Home"]], "[[Home|home]]", "[[home#top]]"]) {
    const app = {
      vault: { getMarkdownFiles: () => [file] },
      metadataCache: { resolvedLinks: {}, getFileCache: () => ({ frontmatter: { up } }), getFirstLinkpathDest: () => null },
    } as unknown as App;
    assert.deepEqual(getCandidates(app, migrateSettings({ excludeFrontmatterValues: ["[[Home]]"] })), [], JSON.stringify(up));
  }
});

void test("a note with unreadable frontmatter is not offered while frontmatter exclusions exist", () => {
  const app = (cache: object | null) => ({
    vault: { getMarkdownFiles: () => [{ path: "a.md", stat: { ctime: 0, mtime: 0 } }] },
    metadataCache: { resolvedLinks: {}, getFileCache: () => cache, getFirstLinkpathDest: () => null },
  }) as unknown as App;
  const excluding = migrateSettings({ excludeFrontmatterKeys: ["permanent"] });
  assert.equal(getCandidates(app(null), excluding).length, 0);
  assert.equal(getCandidates(app({ sections: [{ type: "yaml" }] }), excluding).length, 0);
  assert.equal(getCandidates(app({ sections: [{ type: "yaml" }], frontmatter: {} }), excluding).length, 1);
  assert.equal(getCandidates(app({}), excluding).length, 1);
  assert.equal(getCandidates(app(null), migrateSettings(null)).length, 1);
});
