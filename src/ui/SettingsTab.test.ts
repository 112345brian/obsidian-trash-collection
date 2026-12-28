import { test } from "node:test";
import assert from "node:assert/strict";
import type { App } from "obsidian";
import { notices } from "../../test/obsidian-stub";
import { DEFAULT_SETTINGS } from "../settings/defaults";
import { migrateSettings } from "../settings/migrate";
import { TrashCollectionSettingsTab } from "./SettingsTab";

interface Node {
  name?: string; heading?: string; desc?: string;
  visible?: () => boolean;
  items?: Node[];
  addItem?: { name: string };
  control?: { key: string; type?: string; defaultValue?: unknown };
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

const controls = (nodes: Node[]): NonNullable<Node["control"]>[] =>
  nodes.flatMap((n) => [...(n.control ? [n.control] : []), ...controls(n.items ?? [])]);

void test("clearing a number field falls back to its default, not 0", () => {
  const tab = Object.create(TrashCollectionSettingsTab.prototype) as TrashCollectionSettingsTab;
  Object.assign(tab, { plugin: { settings: migrateSettings(null) }, app: {} });
  const numbers = controls(tab.getSettingDefinitions() as Node[]).filter((c) => c.type === "number");
  assert.equal(numbers.length, 4);
  for (const control of numbers) {
    assert.equal(control.defaultValue, DEFAULT_SETTINGS[control.key as "orphanAge"], control.key);
  }
});

void test("the settings tab can render what migration makes of junk", () => {
  const settings = migrateSettings({ excludeFolders: null, shortcuts: null, conditionGroups: [null], pass2Action: 4 });
  const tab = Object.create(TrashCollectionSettingsTab.prototype) as TrashCollectionSettingsTab;
  Object.assign(tab, { plugin: { settings }, app: {} });
  assert.ok(tab.getSettingDefinitions().length > 0);
});
