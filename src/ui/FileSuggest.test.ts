import { test } from "node:test";
import assert from "node:assert/strict";
import type { TFile } from "obsidian";
import { FileSuggest, resolveAlias } from "./FileSuggest";

void test("aliases: exact, case-insensitive, never a prototype key", () => {
  const shortcuts = { Ref: "Reference", p: "[[Projects]]", blank: " " };
  assert.equal(resolveAlias(shortcuts, "ref"), "Reference");
  assert.equal(resolveAlias(shortcuts, " REF "), "Reference");
  assert.equal(resolveAlias(shortcuts, "P"), "Projects");
  for (const miss of ["re", "", "blank", "constructor", "__proto__", "toString"]) {
    assert.equal(resolveAlias(shortcuts, miss), null, miss);
  }
});

function suggester(names: string[], shortcuts: Record<string, string>, excluded?: string) {
  const files = names.map((path) => ({ path: `${path}.md`, basename: path.split("/").pop()! }) as TFile);
  const byName = (target: string) => files.find((f) => f.path === `${target}.md`) ?? files.find((f) => f.basename === target) ?? null;
  const suggest = Object.create(FileSuggest.prototype) as FileSuggest;
  Object.assign(suggest, {
    app: { vault: { getMarkdownFiles: () => files }, metadataCache: { getFirstLinkpathDest: byName } },
    shortcuts,
    exclude: excluded === undefined ? undefined : byName(excluded),
  });
  return (query: string) => suggest.getSuggestions(query).map((f) => f.path.slice(0, -3));
}

void test("exact and prefix matches come before the eight-item cut", () => {
  const inner = Array.from({ length: 8 }, (_, i) => `a${i} map`);
  const get = suggester([...inner, "mapping", "map"], {});
  assert.deepEqual(get("Map").slice(0, 3), ["map", "mapping", "a0 map"]);
  assert.equal(get("map").length, 8);
});

void test("the note being linked is never suggested", () => {
  const get = suggester(["self", "selfish"], { me: "self" }, "self");
  assert.deepEqual(get("self"), ["selfish"]);
  assert.deepEqual(get(""), []);
});

void test("empty input suggests nothing; a path target is found by its alias", () => {
  const get = suggester(["x/Reference", "Projects", "zref"], { ref: "x/Reference", p: "[[Projects]]", gone: "Missing", again: "Projects" });
  assert.deepEqual(get(""), []);
  assert.equal(get("REF")[0], "x/Reference");
});
