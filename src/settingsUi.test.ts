import { test } from "node:test";
import assert from "node:assert/strict";
import type { App, TFile } from "obsidian";
import { notices } from "../test/obsidian-stub";
import { TrashCollectionSettingsTab } from "./settings";
import { FileSuggest } from "./FileSuggest";
import { promptError } from "./PromptModal";
import { buildCondition, describeRule } from "./ConditionModal";
import { migrateSettings } from "./migrate";

interface Node {
  name?: string; heading?: string; desc?: string;
  visible?: () => boolean;
  items?: Node[];
  addItem?: { name: string };
  control?: { key: string };
}

function tab(stored: unknown = null, { unreadable = false, answer = true } = {}) {
  const plugin = { settings: migrateSettings(stored), settingsUnreadable: unreadable, saves: 0, saveSettings() { this.saves++; return Promise.resolve(); } };
  const asked: string[] = [];
  const instance = Object.create(TrashCollectionSettingsTab.prototype) as TrashCollectionSettingsTab;
  Object.assign(instance, {
    plugin, app: {}, update: () => undefined,
    confirm: (_: App, text: { title: string }) => { asked.push(text.title); return Promise.resolve(answer); },
  });
  const all = () => {
    const walk = (nodes: Node[]): Node[] => nodes.flatMap((n) => [n, ...walk(n.items ?? [])]);
    return walk(instance.getSettingDefinitions() as Node[]);
  };
  const named = (name: string) => all().find((n) => n.name === name)!;
  return { instance, plugin, asked, all, named };
}

void test("unreadable settings show only a warning, with nothing to edit", () => {
  const { all } = tab(null, { unreadable: true });
  assert.equal(all().length, 1);
  assert.match(all()[0]!.name!, /can't be read/);
  assert.equal(all().filter((n) => n.control || n.items || n.addItem).length, 0);
});

void test("sections come in order, with rules and exclusions on their own pages", () => {
  const { instance } = tab();
  const top = (instance.getSettingDefinitions() as Node[]).map((n) => n.heading ?? n.name);
  assert.deepEqual(top, ["What to review", "Review", "Notifications", "List inside a note", "Property rules", "Exclusions"]);
  const pages = instance.getSettingDefinitions() as Node[];
  assert.equal(pages[4]!.items![0]!.control!.key, "conditionMode");
  assert.equal(pages[5]!.items!.length, 4);
});

void test("add buttons are short, and the code block is named", () => {
  const { all, named } = tab();
  assert.deepEqual(all().flatMap((n) => n.addItem ? [n.addItem.name] : []),
    ["Add shortcut", "Add folder", "Add note", "Add key", "Add value"]);
  assert.match(named("Notes shown in the list").desc!, /```trash-collection/);
});

void test("a blank link or property is flagged as required only while it is used", () => {
  const link = "Link to replace is required";
  const prop = "Property to set is required";
  const shown = (stored: object) => {
    const { named } = tab(stored);
    return [named(link).visible!(), named(prop).visible!()];
  };
  const blank = { findLink: " ", frontmatterKey: "" };
  assert.deepEqual(shown({ pass2Enabled: false, pass2Action: blank }), [false, false]);
  assert.deepEqual(shown({ pass2Enabled: true, pass2Action: blank }), [true, false]);
  assert.deepEqual(shown({ pass2Enabled: true, pass2Action: { ...blank, type: "add-frontmatter" } }), [false, true]);
  assert.deepEqual(shown({ pass2Enabled: true }), [false, false]);
});

void test("the kept-note count ignores entries that have run out", () => {
  const { named } = tab({ keptNotes: { "a.md": Date.now(), "old.md": 0 } });
  assert.match(named("Kept notes being skipped").desc!, /^1 note\./);
});

void test("deleting a group with conditions asks; an empty one does not", async () => {
  const groups = [{ mode: "all", conditions: [{ field: "a", op: "is-set", value: "" }] }, { mode: "any", conditions: [] }];
  const no = tab({ conditionGroups: groups }, { answer: false });
  await no.instance.deleteGroup(0);
  assert.equal(no.plugin.settings.conditionGroups.length, 2);
  assert.equal(no.plugin.saves, 0);
  await no.instance.deleteGroup(1);
  assert.equal(no.plugin.settings.conditionGroups.length, 1);
  assert.equal(no.asked.length, 1);

  const yes = tab({ conditionGroups: groups });
  await yes.instance.deleteGroup(0);
  assert.deepEqual(yes.plugin.settings.conditionGroups.map((g) => g.mode), ["any"]);
});

void test("a condition is added or replaced in place, and not after a sync", async () => {
  const first = { field: "a", op: "is-set" as const, value: "" };
  const { instance, plugin } = tab({ conditionGroups: [{ mode: "all", conditions: [first] }] });
  const opened = plugin.settings;
  const existing = opened.conditionGroups[0]!.conditions[0]!;
  await instance.saveCondition(opened, 0, { field: "b", op: "equals", value: "x" }, existing);
  await instance.saveCondition(opened, 0, { field: "c", op: "is-empty", value: "" });
  assert.deepEqual(opened.conditionGroups[0]!.conditions.map((c) => c.field), ["b", "c"]);

  notices.length = 0;
  plugin.settings = migrateSettings(null);
  await instance.saveCondition(opened, 0, first);
  assert.equal(plugin.saves, 2);
  assert.equal(notices.length, 1);
});

void test("replacing a shortcut asks first and leaves one spelling", async () => {
  const no = tab({ shortcuts: { Ref: "Reference" } }, { answer: false });
  await no.instance.addShortcut("ref", "Other");
  assert.deepEqual(no.plugin.settings.shortcuts, { Ref: "Reference" });

  const yes = tab({ shortcuts: { Ref: "Reference", p: "Projects" } });
  await yes.instance.addShortcut("REF", "Other");
  assert.deepEqual(yes.plugin.settings.shortcuts, { p: "Projects", REF: "Other" });
  await yes.instance.addShortcut("new", "Note");
  assert.equal(yes.asked.length, 1);
});

void test("condition fields are validated and described", () => {
  assert.equal(typeof buildCondition("up", "contains", "  "), "string");
  assert.deepEqual(buildCondition(" ", "equals", " x "), { field: "any", op: "equals", value: "x" });
  assert.deepEqual(buildCondition("up", "is-empty", "stale"), { field: "up", op: "is-empty", value: "" });
  assert.equal(describeRule({ field: "any", op: "is-set", value: "" }), "Any property is filled in");
});

void test("the prompt names the empty field and runs the caller's check", () => {
  const fields = [{ label: "Shortcut" }, { label: "Note" }];
  assert.match(promptError(fields, ["a", ""])!, /Note/);
  assert.equal(promptError(fields, ["a", "b"]), null);
  assert.equal(promptError(fields, ["a", "b"], { validate: () => "no" }), "no");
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

void test("empty input suggests shortcut notes that exist; a path target is found by its alias", () => {
  const get = suggester(["x/Reference", "Projects", "zref"], { ref: "x/Reference", p: "[[Projects]]", gone: "Missing", again: "Projects" });
  assert.deepEqual(get(""), ["x/Reference", "Projects"]);
  assert.equal(get("REF")[0], "x/Reference");
});
