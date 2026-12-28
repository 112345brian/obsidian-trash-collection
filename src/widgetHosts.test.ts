import { test } from "node:test";
import assert from "node:assert/strict";
import type { App, TFile } from "obsidian";
import { WidgetHosts, hasWidget } from "./widgetHosts";

void test("the widget is found however the block is written", () => {
  for (const yes of [
    "```trash-collection\n```", "~~~ trash-collection\n~~~", "text\n````trash-collection\nmaxItems: 2\n````",
    "> [!info]\n> ```trash-collection\n> ```", "- ```trash-collection\n  ```",
  ]) assert.equal(hasWidget(yes), true, yes);
  for (const no of ["trash-collection", "`trash-collection`", "```trash-collection-x\n```", "```js\nx\n```"]) {
    assert.equal(hasWidget(no), false, no);
  }
});

const file = (path: string, mtime = 1) => ({ path, stat: { mtime } }) as unknown as TFile;

function hosts(contents: Record<string, string>, section = "code") {
  let found = 0;
  const app = {
    metadataCache: { getFileCache: () => ({ sections: [{ type: section }] }) },
    vault: { cachedRead: (f: TFile) => f.path in contents ? Promise.resolve(contents[f.path]) : Promise.reject(new Error("no")) },
  } as unknown as App;
  return { list: new WidgetHosts(app, () => found++), changed: () => found };
}

void test("a note is held back until it is read, then offered only without the widget", async () => {
  const { list, changed } = hosts({ "w.md": "```trash-collection\n```", "c.md": "```js\n```" });
  const [w, c] = [file("w.md"), file("c.md")];
  assert.equal(list.state(w), "unknown");
  assert.equal(list.state(c), "unknown");
  await list.settle();
  assert.equal(list.state(w), "host");
  assert.equal(list.state(c), "clear");
  assert.equal(changed(), 1);
});

void test("an edit is read again, and an unreadable note is kept", async () => {
  const contents = { "a.md": "```js\n```" };
  const { list } = hosts(contents);
  list.state(file("a.md")); await list.settle();
  contents["a.md"] = "```trash-collection\n```";
  assert.equal(list.state(file("a.md", 2)), "unknown");
  await list.settle();
  assert.equal(list.state(file("a.md", 2)), "host");
  list.state(file("gone.md")); await list.settle();
  assert.equal(list.state(file("gone.md")), "host");
});

void test("a note that cannot hold a code block is not read", () => {
  assert.equal(hosts({}, "paragraph").list.state(file("p.md")), "clear");
});
