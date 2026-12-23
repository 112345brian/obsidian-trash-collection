import { test } from "node:test";
import assert from "node:assert/strict";
import type { App } from "obsidian";
import { getCandidates } from "./candidates";
import { migrateSettings } from "./migrate";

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
