import { test } from "node:test";
import assert from "node:assert/strict";
import type { App, TFile } from "obsidian";
import { getAge } from "./dates";
import { migrateSettings } from "../settings/migrate";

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

const file = { path: "a.md", basename: "a", stat: { ctime: 0, mtime: 0 } } as unknown as TFile;

void test("common written dates are still read", () => {
  const settings = migrateSettings({ ageField: "frontmatter" });
  const age = (value: string) => getAge(
    { metadataCache: { getFileCache: () => ({ frontmatter: { "date-created": value } }) } } as unknown as App,
    file, settings,
  );
  const expected = Date.now() - new Date(2026, 11, 20).getTime();
  for (const value of ["December 20, 2026", "20 Dec 2026", "2026.12.20", "2026-12-20 Sunday", "12/20/2026"]) {
    assert.ok(Math.abs(age(value) - expected) < 5000, value);
  }
});
