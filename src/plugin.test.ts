import { test } from "node:test";
import assert from "node:assert/strict";
import { TFile, TFolder, notices } from "../test/obsidian-stub";
import { fakeCache } from "../test/fake-metadata-cache";
import TrashCollectionPlugin from "./plugin";
import { migrateSettings } from "./settings/migrate";
import type { TrashCollectionSettingsTab } from "./ui/SettingsTab";

/** Runs the real onload against a fake app. */
async function load(stored: unknown, { fileExists = true, initialized = true } = {}) {
  const fake = fakeCache({ initialized, layoutReady: initialized });
  const vaultListeners: Record<string, (file: unknown, oldPath: string) => unknown> = {};
  const written: { excludeNotes: string[]; excludeFolders: string[] }[] = [];
  const events: string[] = [];
  const data = { value: stored };
  Object.assign(fake.app, {
    vault: {
      on: (name: string, cb: (file: unknown, oldPath: string) => unknown) => { vaultListeners[name] = cb; return {}; },
      adapter: { exists: () => Promise.resolve(fileExists) },
      getMarkdownFiles: () => [{ path: "a.md", stat: { ctime: 0, mtime: 0 } }],
    },
  });
  const noop = () => undefined;
  const plugin = Object.create(TrashCollectionPlugin.prototype) as TrashCollectionPlugin;
  Object.assign(plugin, {
    app: fake.app,
    manifest: { dir: "p" },
    events: { trigger: (name: string) => events.push(name) },
    loadData: () => Promise.resolve(data.value),
    saveData: (d: unknown) => { written.push(JSON.parse(JSON.stringify(d)) as typeof written[number]); return Promise.resolve(); },
    addSettingTab: noop, addRibbonIcon: noop, addCommand: noop,
    registerMarkdownCodeBlockProcessor: noop, registerEvent: noop, registerInterval: noop,
  });
  await plugin.onload();
  Object.assign((plugin as unknown as { settingTab: object }).settingTab, { update: noop, refreshDomState: noop });
  const rename = async (file: unknown, oldPath: string) => {
    await vaultListeners.rename?.(file, oldPath);
    await new Promise((resolve) => setImmediate(resolve));
  };
  return { plugin, fake, written, events, data, rename };
}

const folder = (path: string) => Object.assign(new TFolder(), { path });
const quiet = { notifyEnabled: false };

void test("renaming an excluded note keeps it excluded", async () => {
  const { plugin, rename, written } = await load({ ...quiet, excludeNotes: ["a.md", "b.md"] });
  await rename(new TFile("sub/c.md"), "a.md");
  assert.deepEqual(plugin.settings.excludeNotes, ["sub/c.md", "b.md"]);
  assert.deepEqual(written.at(-1)?.excludeNotes, ["sub/c.md", "b.md"]);
});

void test("renaming a folder moves its exclusions, nested ones too, but not siblings", async () => {
  const { plugin, rename } = await load({
    ...quiet,
    excludeFolders: ["Keep/", "Keep/deep/", "Keep2/", "/", "x/Keep/"],
    excludeNotes: ["Keep/n.md", "Keep2/n.md", "Keep.md"],
  });
  await rename(folder("arch/Saved"), "Keep");
  assert.deepEqual(plugin.settings.excludeFolders, ["arch/Saved/", "arch/Saved/deep/", "Keep2/", "/", "x/Keep/"]);
  assert.deepEqual(plugin.settings.excludeNotes, ["arch/Saved/n.md", "Keep2/n.md", "Keep.md"]);
  // Obsidian then reports each child; that must change nothing more.
  await rename(new TFile("arch/Saved/n.md"), "Keep/n.md");
  assert.deepEqual(plugin.settings.excludeNotes, ["arch/Saved/n.md", "Keep2/n.md", "Keep.md"]);
});

void test("a folder entry stored without a slash still covers the renamed folder", async () => {
  const { plugin, rename } = await load({ ...quiet, excludeFolders: ["Keep"] });
  await rename(folder("Saved"), "Keep");
  assert.deepEqual(plugin.settings.excludeFolders, ["Keep", "Saved/"]);
});

void test("rapid renames are all applied and the last save is current", async () => {
  const { plugin, rename, written } = await load({ ...quiet, excludeNotes: ["a.md"] });
  await Promise.all([rename(new TFile("b.md"), "a.md"), rename(new TFile("c.md"), "b.md"), rename(new TFile("d.md"), "c.md")]);
  assert.deepEqual(plugin.settings.excludeNotes, ["d.md"]);
  assert.deepEqual(written.at(-1)?.excludeNotes, ["d.md"]);
});

void test("a rename that touches no exclusion saves nothing", async () => {
  const { rename, written } = await load({ ...quiet, excludeNotes: ["a.md"] });
  await rename(new TFile("z.md"), "y.md");
  assert.deepEqual(written, []);
});

void test("unreadable settings: renames save nothing, stay quiet, and apply once the file arrives", async () => {
  const { plugin, rename, written, data } = await load(null);
  notices.length = 0;
  await rename(folder("Saved"), "Keep");
  assert.equal(written.length, 0);
  assert.deepEqual(notices, []);
  data.value = { excludeFolders: ["Keep/"] };
  await plugin.onExternalSettingsChange();
  assert.deepEqual(plugin.settings.excludeFolders, ["Saved/"]);
  assert.deepEqual(written.at(-1)?.excludeFolders, ["Saved/"]);
});

void test("unreadable settings: an edit in the settings tab says it was not saved, once", async () => {
  const { plugin, written } = await load(null);
  const tab = (plugin as unknown as { settingTab: TrashCollectionSettingsTab }).settingTab;
  notices.length = 0;
  await tab.setControlValue("orphanAge", 1);
  await tab.setControlValue("orphanAge", 12);
  assert.deepEqual(written, []);
  assert.equal(notices.length, 1);
  assert.match(notices[0] ?? "", /not saved/);
});

void test("nothing is offered while indexing, at startup or mid-session, and views refresh after", async () => {
  const { plugin, fake, events } = await load(quiet, { initialized: false });
  assert.deepEqual(plugin.api.getCandidates(), []);
  fake.layout();
  fake.cache.initialized = true;
  fake.fire("finished");
  assert.equal(plugin.api.getCandidates().length, 1);

  events.length = 0;
  fake.cache.inProgressTaskCount = 5; // a large sync
  assert.deepEqual(plugin.api.getCandidates(), []);
  notices.length = 0;
  await plugin.openTriage();
  assert.match(notices[0] ?? "", /index/i);
  fake.cache.inProgressTaskCount = 0;
  fake.fire("finished");
  assert.deepEqual(events, ["settings-changed"]);
  assert.equal(plugin.candidates().length, 1);
});

void test("without the internal APIs the user is told why nothing is listed", async () => {
  const { plugin, fake } = await load(quiet);
  Object.assign(fake.cache, { isCacheClean: undefined });
  assert.deepEqual(plugin.candidates(), []);
  notices.length = 0;
  await plugin.openTriage();
  assert.match(notices[0] ?? "", /can't tell/);
});

// ── Startup and settings file ─────────────────────────────────────────────────

function startingPlugin(loadData: () => Promise<unknown>, fileExists: boolean) {
  const written: unknown[] = [];
  const instance = Object.create(TrashCollectionPlugin.prototype) as TrashCollectionPlugin;
  Object.assign(instance, {
    loadData,
    saveData: (data: unknown) => { written.push(data); return Promise.resolve(); },
    manifest: { dir: ".obsidian/plugins/trash-collection" },
    app: {
      vault: {
        adapter: { exists: (path: string) => Promise.resolve(fileExists && path === ".obsidian/plugins/trash-collection/data.json") },
        getMarkdownFiles: () => [{ path: "a.md", stat: { ctime: 0, mtime: 0 } }],
      },
      metadataCache: fakeCache().cache,
    },
    events: { trigger: () => undefined },
  });
  return { instance, written };
}

const unreadable = [
  () => Promise.resolve(undefined),
  () => Promise.resolve(null),
  () => Promise.reject(new SyntaxError("half synced")),
];

void test("an unreadable data.json at startup is never saved over, and offers no notes", async () => {
  for (const load of unreadable) {
    notices.length = 0;
    const { instance, written } = startingPlugin(load, true);
    await instance.loadSettings();
    await instance.saveSettings();
    assert.deepEqual(written, []);
    // Once for the load, once for the discarded save.
    assert.equal(notices.length, 2);
    assert.match(notices[1] ?? "", /not saved/);
    // The exclusions are in the file we could not read.
    assert.deepEqual(instance.candidates(), []);
  }
});

void test("a first run has no file, so it saves", async () => {
  const { instance, written } = startingPlugin(() => Promise.resolve(null), false);
  await instance.loadSettings();
  await instance.saveSettings();
  assert.equal(written.length, 1);
  assert.equal(instance.candidates().length, 1);
});

void test("once sync delivers a readable file, saving works again", async () => {
  let data: unknown;
  const { instance, written } = startingPlugin(() => Promise.resolve(data), true);
  await instance.loadSettings();
  data = { excludeFolders: ["keep/"] };
  await instance.onExternalSettingsChange();
  await instance.saveSettings();
  assert.equal(written.length, 1);
  assert.deepEqual(instance.settings.excludeFolders, ["keep/"]);
});

// ── Settings synced mid-session ───────────────────────────────────────────────

function syncedPlugin(loadData: () => Promise<unknown>) {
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
    const instance = syncedPlugin(load);
    await instance.onExternalSettingsChange();
    assert.deepEqual(instance.settings.excludeFolders, ["keep/"]);
  }
});

void test("a readable synced file replaces the settings", async () => {
  const instance = syncedPlugin(() => Promise.resolve({ excludeFolders: ["other/"] }));
  await instance.onExternalSettingsChange();
  assert.deepEqual(instance.settings.excludeFolders, ["other/"]);
});

void test("nothing is offered before links are resolved", async () => {
  notices.length = 0;
  const instance = syncedPlugin(() => Promise.resolve(null));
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
