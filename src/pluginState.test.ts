import { test } from "node:test";
import assert from "node:assert/strict";
import { TFile, TFolder, notices } from "../test/obsidian-stub";
import { fakeCache } from "../test/fake-metadata-cache";
import TrashCollectionPlugin from "./plugin";
import { TrashCollectionSettingsTab } from "./settings";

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
