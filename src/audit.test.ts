import { test } from "node:test";
import assert from "node:assert/strict";
import type { App, TFile } from "obsidian";
import { notices } from "../test/obsidian-stub";
import TrashCollectionPlugin from "./plugin";
import { TrashCollectionSettingsTab } from "./settings";
import { TriageModal } from "./TriageModal";
import { trashNote } from "./trash";
import { getCandidates } from "./candidates";
import { migrateSettings } from "./migrate";
import { DEFAULT_SETTINGS } from "./defaults";

interface Node { control?: { key: string; type: string; defaultValue?: unknown }; items?: Node[] }

const controls = (nodes: Node[]): NonNullable<Node["control"]>[] =>
  nodes.flatMap((n) => [...(n.control ? [n.control] : []), ...controls(n.items ?? [])]);

void test("clearing a number field falls back to its default, not 0", () => {
  const tab = Object.create(TrashCollectionSettingsTab.prototype) as TrashCollectionSettingsTab;
  Object.assign(tab, { plugin: { settings: migrateSettings(null) }, app: {} });
  const numbers = controls(tab.getSettingDefinitions()).filter((c) => c.type === "number");
  assert.equal(numbers.length, 4);
  for (const control of numbers) {
    assert.equal(control.defaultValue, DEFAULT_SETTINGS[control.key as "orphanAge"], control.key);
  }
});

function plugin(loadData: () => Promise<unknown>) {
  const instance = Object.create(TrashCollectionPlugin.prototype) as TrashCollectionPlugin;
  const settings = migrateSettings({ excludeFolders: ["keep/"] });
  Object.assign(instance, { settings, loadData, events: { trigger: () => undefined } });
  return instance;
}

void test("an unreadable synced data.json keeps the current exclusions", async () => {
  for (const load of [
    () => Promise.resolve(undefined),
    () => Promise.resolve(null),
    () => Promise.reject(new SyntaxError("half synced")),
  ]) {
    const instance = plugin(load);
    await instance.onExternalSettingsChange();
    assert.deepEqual(instance.settings.excludeFolders, ["keep/"]);
  }
});

void test("a readable synced file replaces the settings", async () => {
  const instance = plugin(() => Promise.resolve({ excludeFolders: ["other/"] }));
  await instance.onExternalSettingsChange();
  assert.deepEqual(instance.settings.excludeFolders, ["other/"]);
});

void test("trashFile returning nothing (before Obsidian 1.15.1) counts as trashed", async () => {
  notices.length = 0;
  const app = { fileManager: { trashFile: () => Promise.resolve(undefined) } } as unknown as App;
  assert.equal(await trashNote(app, { basename: "Note" } as TFile), true);
  assert.equal(notices.length, 0);
});

void test("holding an arrow key acts once", () => {
  const handlers: Record<string, (event: { repeat: boolean }) => unknown> = {};
  const calls: string[] = [];
  const modal = Object.create(TriageModal.prototype) as TriageModal;
  Object.assign(modal, {
    phase: "pass1",
    modalEl: { addClass: () => undefined },
    previewComponent: { load: () => undefined },
    scope: { register: (_: unknown, key: string, run: (event: { repeat: boolean }) => unknown) => { handlers[key] = run; } },
    render: () => Promise.resolve(),
    pass1Trash: () => { calls.push("trash"); return Promise.resolve(); },
    pass1Keep: () => { calls.push("keep"); return Promise.resolve(); },
  });
  modal.onOpen();
  for (const repeat of [false, true, true]) {
    handlers.ArrowLeft?.({ repeat });
    handlers.ArrowRight?.({ repeat });
  }
  assert.deepEqual(calls, ["trash", "keep"]);
});

void test("nothing is offered before links are resolved", async () => {
  notices.length = 0;
  const instance = plugin(() => Promise.resolve(null));
  Object.assign(instance, {
    app: {
      vault: { getMarkdownFiles: () => [{ path: "a.md", stat: { ctime: 0, mtime: 0 } }] },
      metadataCache: { resolvedLinks: {}, getFileCache: () => ({}), getFirstLinkpathDest: () => null },
    },
    linksReady: false,
  });
  assert.deepEqual(instance.candidates(), []);
  await instance.openTriage();
  assert.equal(notices.length, 1);
  assert.match(notices[0] ?? "", /index/i);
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
