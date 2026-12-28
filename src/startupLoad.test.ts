import { test } from "node:test";
import assert from "node:assert/strict";
import { notices } from "../test/obsidian-stub";
import { fakeCache } from "../test/fake-metadata-cache";
import TrashCollectionPlugin from "./plugin";

function plugin(loadData: () => Promise<unknown>, fileExists: boolean) {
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
    const { instance, written } = plugin(load, true);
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
  const { instance, written } = plugin(() => Promise.resolve(null), false);
  await instance.loadSettings();
  await instance.saveSettings();
  assert.equal(written.length, 1);
  assert.equal(instance.candidates().length, 1);
});

void test("once sync delivers a readable file, saving works again", async () => {
  let data: unknown;
  const { instance, written } = plugin(() => Promise.resolve(data), true);
  await instance.loadSettings();
  data = { excludeFolders: ["keep/"] };
  await instance.onExternalSettingsChange();
  await instance.saveSettings();
  assert.equal(written.length, 1);
  assert.deepEqual(instance.settings.excludeFolders, ["keep/"]);
});
