import { test } from "node:test";
import assert from "node:assert/strict";
import type { App, TFile } from "obsidian";
import { notices } from "../../test/obsidian-stub";
import { note } from "../../test/fakes";
import { DEFAULT_SETTINGS } from "../settings/defaults";
import { migrateSettings } from "../settings/migrate";
import { applyPass2Action } from "./categorize";
import { placeholderLinks, updateFrontmatterField } from "./frontmatter";

const file = { path: "a.md", basename: "a", stat: { ctime: 0, mtime: 0 } } as unknown as TFile;

function categorize(content: string, fm: Record<string, unknown>) {
  const written: string[] = [];
  const settings = migrateSettings({ pass2Action: { type: "add-frontmatter", frontmatterKey: "up" } });
  const app = {
    vault: { read: () => Promise.resolve(content) },
    metadataCache: { getFileCache: () => ({ frontmatter: fm }) },
    fileManager: { processFrontMatter: (_: TFile, edit: (f: unknown) => void) => { written.push("write"); edit(fm); return Promise.resolve(); } },
  } as unknown as App;
  const run = () => applyPass2Action(app, settings, file, "[[X]]", () => undefined);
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

void test("add-frontmatter extends a list and replaces a scalar, including an unquoted link", async () => {
  const settings = { ...DEFAULT_SETTINGS, pass2Action: { ...DEFAULT_SETTINGS.pass2Action, type: "add-frontmatter" as const } };
  const run = async (before: unknown) => {
    const fm: Record<string, unknown> = { up: before };
    const app = {
      vault: { read: () => Promise.resolve("") },
      metadataCache: { getFileCache: () => ({ frontmatter: fm }) },
      fileManager: { processFrontMatter: (_: TFile, edit: (f: unknown) => void) => { edit(fm); return Promise.resolve(); } },
    } as unknown as App;
    await applyPass2Action(app, settings, note("a"), "[[C]]", () => undefined);
    return fm.up;
  };
  assert.deepEqual(await run(["[[A]]", "[[B]]"]), ["[[A]]", "[[B]]", "[[C]]"]);
  assert.deepEqual(await run([[["A"]]]), ["[[A]]", "[[C]]"]);
  assert.equal(await run([["A"]]), "[[C]]");
  assert.equal(await run("[[A]]"), "[[C]]");
});

void test("a blank placeholder link or property changes nothing and says so", async () => {
  for (const pass2Action of [
    { type: "replace-link" as const, findLink: "  ", frontmatterKey: "up" },
    { type: "add-frontmatter" as const, findLink: "", frontmatterKey: " " },
  ]) {
    notices.length = 0;
    // No vault or fileManager: touching the file would throw.
    const settings = { ...DEFAULT_SETTINGS, pass2Action };
    assert.equal(await applyPass2Action({} as App, settings, { basename: "a" } as TFile, "[[B]]", () => undefined), false);
    assert.equal(notices.length, 1);
  }
});
