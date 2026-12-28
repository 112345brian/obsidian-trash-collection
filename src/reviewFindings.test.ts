import { test } from "node:test";
import assert from "node:assert/strict";
import type { App, TFile } from "obsidian";
import { TriageModal } from "./TriageModal";
import { getAge, getCandidates } from "./candidates";
import { mergeListValue, placeholderLinks, updateFrontmatterField } from "./frontmatter";
import { migrateSettings } from "./migrate";

const file = { path: "a.md", basename: "a", stat: { ctime: 0, mtime: 0 } } as unknown as TFile;

function categorize(content: string, fm: Record<string, unknown>) {
  const written: string[] = [];
  const modal = Object.create(TriageModal.prototype) as TriageModal;
  Object.assign(modal, {
    settings: migrateSettings({ pass2Action: { type: "add-frontmatter", frontmatterKey: "up" } }),
    app: {
      vault: { read: () => Promise.resolve(content) },
      metadataCache: { getFileCache: () => ({ frontmatter: fm }) },
      fileManager: { processFrontMatter: (_: TFile, edit: (f: unknown) => void) => { written.push("write"); edit(fm); return Promise.resolve(); } },
    },
  });
  const run = () => (modal as unknown as { applyPass2Action(f: TFile, l: string): Promise<boolean> }).applyPass2Action(file, "[[X]]");
  return { run, written };
}

void test("categorizing never rewrites a prose block between two rules", async () => {
  const { run, written } = categorize("---\nA paragraph of prose.\n---\n\nRest.\n", {});
  assert.equal(await run(), false);
  assert.deepEqual(written, []);
});

void test("categorizing writes to the property already there, whatever its case", async () => {
  const fm: Record<string, unknown> = { Up: ["[[Keep]]"] };
  const { run } = categorize("---\nUp:\n  - x\n---\n", fm);
  assert.equal(await run(), true);
  assert.deepEqual(fm, { Up: ["[[Keep]]", "[[X]]"] });
  assert.match(updateFrontmatterField("---\nUp: \"[[A]]\"\n---\n", "up", "[[X]]"), /^---\nUp: "\[\[X\]\]"\n---/);
  const groups = [{ mode: "any" as const, conditions: [{ field: "Up", op: "contains" as const, value: "[[Inbox]]" }] }];
  assert.deepEqual(placeholderLinks({ findLink: "" }, groups, "up"), ["[[Inbox]]"]);
});

void test("a placeholder with a heading replaces only that heading's link", () => {
  assert.deepEqual(
    mergeListValue(["[[Hub]]", "[[Hub#Other]]", "[[Hub#Unsorted|u]]"], "[[X]]", ["[[Hub#Unsorted]]"]),
    ["[[Hub]]", "[[Hub#Other]]", "[[X]]"],
  );
});

void test("an excluded link protects quoted, unquoted and aliased forms", () => {
  for (const up of ["[[Home]]", [["Home"]], "[[Home|home]]", "[[home#top]]"]) {
    const app = {
      vault: { getMarkdownFiles: () => [file] },
      metadataCache: { resolvedLinks: {}, getFileCache: () => ({ frontmatter: { up } }), getFirstLinkpathDest: () => null },
    } as unknown as App;
    assert.deepEqual(getCandidates(app, migrateSettings({ excludeFrontmatterValues: ["[[Home]]"] })), [], JSON.stringify(up));
  }
});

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
