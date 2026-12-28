import { test } from "node:test";
import assert from "node:assert/strict";
import type { TFile } from "obsidian";
import { appWith, note } from "../../test/fakes";
import { DEFAULT_SETTINGS } from "../settings/defaults";
import { TrashCollectionBlock } from "./TrashCollectionBlock";

interface El {
  tag: string;
  cls: string;
  text: string;
  textContent: string;
  ariaLabel?: string;
  scrollTop: number;
  children: El[];
  click?: () => void;
  [method: string]: unknown;
}

function el(tag = "div", options: { cls?: string; text?: string } = {}): El {
  const node: El = {
    tag, cls: options.cls ?? "", text: options.text ?? "", textContent: "", scrollTop: 0, children: [],
    empty: () => { node.children.length = 0; },
    addClass: (name: string) => { node.cls += ` ${name}`; },
    addEventListener: (type: string, run: () => void) => { if (type === "click") node.click = run; },
    createDiv: (o?: { cls?: string; text?: string }) => add("div", o),
    createSpan: (o?: { cls?: string; text?: string }) => add("span", o),
    createEl: (t: string, o?: { cls?: string; text?: string }) => add(t, o),
    querySelector: (selector: string) => all(node).find((n) => has(n, selector.slice(1))) ?? null,
  };
  const add = (t: string, o?: { cls?: string; text?: string }) => {
    const child = el(t, o);
    node.children.push(child);
    return child;
  };
  return node;
}

const all = (node: El): El[] => node.children.flatMap((child) => [child, ...all(child)]);
const has = (node: El, cls: string) => node.cls.split(" ").includes(cls);
const textOf = (node: El) => node.text || node.textContent;

function block(count: number, options: { max?: number; source?: string; age?: number; trashOption?: string } = {}) {
  const opened: string[] = [];
  const files = Array.from({ length: count }, (_, i) => ({
    basename: `n${i}`, path: `n${i}.md`, parent: null,
    stat: { ctime: Date.now() - (options.age ?? 0) * 86_400_000, mtime: Date.now() - (options.age ?? 0) * 86_400_000 },
  }) as unknown as TFile);
  const root = el();
  const widget = Object.create(TrashCollectionBlock.prototype) as TrashCollectionBlock;
  Object.assign(widget, {
    app: {
      vault: { getConfig: () => options.trashOption ?? "system" },
      metadataCache: { getFileCache: () => null },
      workspace: { openLinkText: (path: string) => { opened.push(path); return Promise.resolve(); } },
    },
    containerEl: root,
    getSettings: () => ({ ...DEFAULT_SETTINGS, pass2Enabled: true, blockMaxItems: options.max ?? 0 }),
    listCandidates: () => files,
    emptyMessage: () => "nothing here",
    source: options.source ?? "",
  });
  const render = () => (widget as unknown as { render(): void }).render();
  render();
  const find = (cls: string) => all(root).filter((n) => has(n, cls));
  return { root, find, opened, render };
}

void test("a row title is a button that opens the note", () => {
  const { find, opened } = block(1);
  const [title] = find("tc-block-row-title");
  assert.equal(title!.tag, "button");
  title!.click!();
  assert.deepEqual(opened, ["n0.md"]);
});

void test("show all keeps every row in a list that scrolls and keeps its place", () => {
  const { find, render } = block(40);
  assert.equal(find("tc-block-row").length, 40);
  const [list] = find("tc-block-list");
  assert.ok(has(list!, "tc-block-list--scroll"));
  list!.scrollTop = 300;
  render();
  assert.equal(find("tc-block-list")[0]!.scrollTop, 300);
  assert.equal(find("tc-block-overflow").length, 0);
});

void test("a limit leaves a button for the rest, with no scroll box", () => {
  for (const options of [{ max: 3 }, { source: "maxItems: 3" }]) {
    const { find } = block(5, options);
    assert.equal(find("tc-block-row").length, 3);
    assert.ok(!has(find("tc-block-list")[0]!, "tc-block-list--scroll"));
    const [more] = find("tc-block-overflow");
    assert.equal(more!.tag, "button");
    assert.equal(typeof more!.click, "function");
    assert.doesNotMatch(textOf(more!), /click/i);
  }
});

void test("row wording: Link, ages, and the trash action's name", () => {
  const words = (age: number) => all(block(1, { age }).root).map(textOf);
  assert.ok(words(0).includes("today"));
  assert.ok(words(1).includes("1 day ago"));
  assert.ok(words(5).includes("5 days ago"));
  assert.ok(words(0).includes("Link"));
  assert.equal(block(1).find("tc-block-btn-cat")[0]!.ariaLabel, "Link n0");
  assert.equal(block(1).find("tc-block-btn-del")[0]!.ariaLabel, "Trash n0");
  assert.equal(block(1, { trashOption: "none" }).find("tc-block-btn-del")[0]!.ariaLabel, "Permanently delete n0");
});

void test("the empty state shows the plugin's message", () => {
  const { find } = block(0);
  assert.equal(textOf(find("tc-block-empty")[0]!), "nothing here");
});

/** promptForDeletion can delete permanently without asking, and take attachments. */
void test("the block's trash button asks first and never takes attachments", async () => {
  const calls: string[] = [];
  let answer = false;
  const block = Object.create(TrashCollectionBlock.prototype) as TrashCollectionBlock;
  Object.assign(block, {
    app: {
      fileManager: {
        promptForDeletion: () => { calls.push("prompt"); return Promise.resolve(true); },
        trashFile: () => { calls.push("trash"); return Promise.resolve(true); },
      },
    },
    confirm: () => Promise.resolve(answer),
    recheck: () => "ok",
    render: () => calls.push("render"),
  });
  const press = (block as unknown as { deleteWithPrompt(file: TFile): Promise<void> }).deleteWithPrompt.bind(block);

  await press({ basename: "a" } as TFile);
  assert.deepEqual(calls, []);
  answer = true;
  await press({ basename: "a" } as TFile);
  assert.deepEqual(calls, ["trash", "render"]);
});

void test("the block's button does not stack a second confirm", async () => {
  let asked = 0;
  let answer: (ok: boolean) => void = () => undefined;
  const block = Object.create(TrashCollectionBlock.prototype) as TrashCollectionBlock;
  Object.assign(block, {
    app: appWith("none"),
    recheck: () => "ok",
    confirm: () => new Promise<boolean>((resolve) => { asked++; answer = resolve; }),
    render: () => undefined,
  });
  const press = (block as unknown as { deleteWithPrompt(f: TFile): Promise<void> }).deleteWithPrompt.bind(block);
  const first = press(note("a"));
  await press(note("a"));
  assert.equal(asked, 1);
  answer(false);
  await first;
  const again = press(note("a"));
  assert.equal(asked, 2);
  answer(false);
  await again;
});
