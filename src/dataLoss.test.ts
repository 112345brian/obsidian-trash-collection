import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import type { App, TFile } from "obsidian";
import { Modal, notices } from "../test/obsidian-stub";
import { deletionIsPermanent } from "./trash";
import { confirmText, confirmTrash } from "./ConfirmModal";
import { TriageModal, swipeDirection } from "./TriageModal";
import { TrashCollectionBlock } from "./TrashCollectionBlock";
import { resolveAlias } from "./FileSuggest";
import { DEFAULT_SETTINGS } from "./defaults";

const appWith = (trashOption: unknown, calls: string[] = [], files = new Map<string, unknown>()) => ({
  vault: {
    getConfig: (key: string) => (key === "trashOption" ? trashOption : undefined),
    getAbstractFileByPath: (path: string) => files.get(path) ?? null,
  },
  fileManager: { trashFile: (f: TFile) => { calls.push(`trash ${f.basename}`); return Promise.resolve(true); } },
}) as unknown as App;

const note = (name: string) => ({ basename: name, path: `${name}.md` }) as TFile;

void test("only the 'none' deleted-files setting is permanent; a missing internal API is not", () => {
  assert.equal(deletionIsPermanent(appWith("none")), true);
  for (const option of ["system", "local", undefined]) assert.equal(deletionIsPermanent(appWith(option)), false);
  assert.equal(deletionIsPermanent({ vault: {} } as App), false);
  assert.equal(deletionIsPermanent({ vault: { getConfig: () => { throw new Error("x"); } } } as unknown as App), false);
});

void test("the confirm dialog says when deletion is permanent", () => {
  assert.match(JSON.stringify(confirmText("a", true)), /cannot be undone/);
  assert.match(confirmText("a", true).button, /permanently/i);
  // "Trash" is the action; with the setting unreadable, no destination is named.
  assert.doesNotMatch(JSON.stringify(confirmText("a", false)), /permanent|undone|system|\.trash/i);
});

interface Triage {
  pass1Trash(): Promise<void>;
  pass1Keep(): Promise<void>;
  pass1Index: number;
  kept: TFile[];
  renderGeneration: number;
}

function triage(trashOption: unknown, names = ["a", "b"]) {
  const calls: string[] = [];
  const candidates = names.map(note);
  const files = new Map<string, unknown>(candidates.map((f) => [f.path, f]));
  const answers: ((ok: boolean) => void)[] = [];
  const modal = Object.create(TriageModal.prototype) as TriageModal;
  Object.assign(modal, {
    app: appWith(trashOption, calls, files), candidates, phase: "pass1", pass1Index: 0, kept: [],
    controlsReady: true, actionInProgress: false, renderGeneration: 0,
    recheck: () => "ok",
    confirm: () => new Promise<boolean>((resolve) => { calls.push("ask"); answers.push(resolve); }),
    render(this: { controlsReady: boolean }) { this.controlsReady = true; return Promise.resolve(); },
  });
  return { modal: modal as unknown as Triage, calls, answers, files };
}

void test("other settings trash without asking", async () => {
  const { modal, calls } = triage("system");
  await modal.pass1Trash();
  assert.deepEqual(calls, ["trash a"]);
});

void test("permanent deletion asks, and a second swipe neither queues nor confirms", async () => {
  const { modal, calls, answers } = triage("none");
  const first = modal.pass1Trash();
  await modal.pass1Trash();
  await modal.pass1Keep();
  assert.deepEqual(calls, ["ask"]);
  answers[0]!(true);
  await first;
  assert.deepEqual(calls, ["ask", "trash a"]);
  assert.equal(modal.pass1Index, 1);
});

void test("cancelling keeps the note current and the controls usable", async () => {
  const { modal, calls, answers } = triage("none");
  const first = modal.pass1Trash();
  answers[0]!(false);
  await first;
  assert.deepEqual(calls, ["ask"]);
  assert.equal(modal.pass1Index, 0);
  await modal.pass1Keep();
  assert.equal(modal.pass1Index, 1);
});

void test("closing the modal while the confirm is open deletes nothing", async () => {
  const { modal, calls, answers } = triage("none");
  const first = modal.pass1Trash();
  modal.renderGeneration++;
  answers[0]!(true);
  await first;
  assert.deepEqual(calls, ["ask"]);
});

void test("a note deleted by sync is skipped by trash and keep", async () => {
  notices.length = 0;
  const { modal, calls, files } = triage("system", ["a", "b"]);
  files.delete("a.md");
  await modal.pass1Trash();
  assert.equal(modal.pass1Index, 1);
  files.delete("b.md");
  await modal.pass1Keep();
  assert.equal(modal.pass1Index, 2);
  assert.deepEqual(modal.kept, []);
  assert.deepEqual(calls, []);
  assert.equal(notices.length, 2);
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

void test("a note that stopped matching is kept, and nothing is trashed while indexing", async () => {
  notices.length = 0;
  const { modal, calls } = triage("system", ["a", "b"]);
  let answer = "indexing";
  Object.assign(modal, { recheck: () => answer });
  await modal.pass1Trash();
  assert.equal(modal.pass1Index, 0);
  answer = "no";
  await modal.pass1Trash();
  assert.equal(modal.pass1Index, 1);
  assert.deepEqual(calls, []);
  assert.equal(notices.length, 2);
});

/** A "no" or a failure must not be thrown away by a caller. */
void test("every trashNote and confirm result is used, and every trashNote caller confirms", () => {
  const sources = readdirSync("src").filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
  let found = 0;
  for (const name of sources) {
    const text = readFileSync(`src/${name}`, "utf8");
    if (name !== "trash.ts") assert.doesNotMatch(text, /\.trashFile\(|\.promptForDeletion\(|vault\.(delete|trash)\(/, name);
    for (const line of text.split("\n")) {
      if (!/\b(trashNote|confirmTrash|this\.confirm|this\.recheck)\(/.test(line) || /function (trashNote|confirmTrash)\(/.test(line)) continue;
      found++;
      assert.match(line, /\bif \(.*\b(trashNote|confirmTrash|this\.confirm|this\.recheck)\(|=> this\.recheck\(|\breturn |= (await )?/, `${name}: ${line.trim()}`);
    }
    if (name !== "trash.ts" && /\btrashNote\(/.test(text)) assert.match(text, /this\.confirm\(/, name);
  }
  assert.ok(found >= 4);
});

void test("swipe needs a clearly horizontal move", () => {
  assert.equal(swipeDirection(-120, 10), "left");
  assert.equal(swipeDirection(120, -20), "right");
  assert.equal(swipeDirection(-120, 90), null);
  assert.equal(swipeDirection(-100, -200), null);
  assert.equal(swipeDirection(-60, 0), null);
});

type Listener = (e: unknown) => void;

function swipeTarget() {
  const listeners: Record<string, Listener> = {};
  const calls: string[] = [];
  const card = { addEventListener: (type: string, run: Listener) => { listeners[type] = run; }, matches: () => false, parentElement: null, scrollWidth: 0, clientWidth: 0 };
  const modal = Object.create(TriageModal.prototype) as unknown as {
    attachSwipe(el: unknown, right: () => void, left: () => void): void;
  };
  modal.attachSwipe(card, () => calls.push("right"), () => calls.push("left"));
  const touch = (x: number, y = 0) => ({ clientX: x, clientY: y });
  const start = (target: unknown = card, fingers = 1) =>
    listeners.touchstart!({ target, touches: Array.from({ length: fingers }, () => touch(200)) });
  const end = (x = 0, y = 0, remaining = 0) =>
    listeners.touchend!({ touches: Array.from({ length: remaining }, () => touch(0)), changedTouches: [touch(x, y)] });
  return { card, calls, listeners, start, end, touch };
}

void test("swipe: one finger, not cancelled, not on controls or scrollable content", () => {
  const { card, calls, listeners, start, end, touch } = swipeTarget();
  start(); end(0);
  assert.deepEqual(calls, ["left"]);
  calls.length = 0;

  end(0); // no start
  start(card, 2); end(0);
  start(); listeners.touchmove!({ touches: [touch(1), touch(2)] }); end(0);
  start(); end(0, 0, 1);
  start(); listeners.touchcancel!({}); end(0);
  const link = { matches: (s: string) => /(^|,\s*)a(,|$)/.test(s), parentElement: card, scrollWidth: 0, clientWidth: 0 };
  start(link); end(0);
  const wide = { matches: () => false, parentElement: card, scrollWidth: 900, clientWidth: 300 };
  const inner = { matches: () => false, parentElement: wide, scrollWidth: 0, clientWidth: 0 };
  Object.assign(globalThis, { window: { getComputedStyle: (n: unknown) => ({ overflowX: n === wide ? "auto" : "visible" }) } });
  start(inner); end(0);
  assert.deepEqual(calls, []);
});

void test("aliases: exact, case-insensitive, never a prototype key", () => {
  const shortcuts = { Ref: "Reference", p: "[[Projects]]", blank: " " };
  assert.equal(resolveAlias(shortcuts, "ref"), "Reference");
  assert.equal(resolveAlias(shortcuts, " REF "), "Reference");
  assert.equal(resolveAlias(shortcuts, "P"), "Projects");
  for (const miss of ["re", "", "blank", "constructor", "__proto__", "toString"]) {
    assert.equal(resolveAlias(shortcuts, miss), null, miss);
  }
});

void test("Apply with a typed alias links the target note", async () => {
  const written: string[] = [];
  const file = note("a");
  const modal = Object.create(TriageModal.prototype) as TriageModal;
  Object.assign(modal, {
    app: {
      vault: { getAbstractFileByPath: () => file },
      metadataCache: {
        getFirstLinkpathDest: (name: string) => (name === "Reference" ? note("Reference") : null),
        fileToLinktext: (f: TFile) => f.basename,
      },
    },
    settings: { ...DEFAULT_SETTINGS, shortcuts: { ref: "Reference", new: "Not yet made" } },
    phase: "pass2", kept: [file, file, file], pass2Index: 0, controlsReady: true, actionInProgress: false,
    applyPass2Action: (_: TFile, link: string) => { written.push(link); return Promise.resolve(true); },
    render(this: { controlsReady: boolean }) { this.controlsReady = true; return Promise.resolve(); },
  });
  const apply = (typed: string) =>
    (modal as unknown as { pass2Apply(f: TFile, t: string, s: TFile | null): Promise<void> }).pass2Apply(file, typed, null);
  await apply("REF");
  await apply("new");
  await apply("constructor");
  assert.deepEqual(written, ["[[Reference]]", "[[Not yet made]]", "[[constructor]]"]);
});

void test("arrow keys are left alone outside pass 1", () => {
  const handlers: Record<string, (event: { repeat: boolean }) => unknown> = {};
  const modal = Object.create(TriageModal.prototype) as TriageModal;
  Object.assign(modal, {
    phase: "pass2",
    modalEl: { addClass: () => undefined },
    previewComponent: { load: () => undefined },
    scope: { register: (_: unknown, key: string, run: (event: { repeat: boolean }) => unknown) => { handlers[key] = run; } },
    render: () => Promise.resolve(),
    pass1Trash: () => Promise.resolve(),
    pass1Keep: () => Promise.resolve(),
  });
  modal.onOpen();
  assert.notEqual(handlers.ArrowLeft!({ repeat: false }), false);
  assert.notEqual(handlers.ArrowRight!({ repeat: true }), false);
  Object.assign(modal, { phase: "pass1" });
  assert.equal(handlers.ArrowLeft!({ repeat: false }), false);
});

/** Just enough DOM to run a render and read what it made. */
function fakeEl(texts: string[]): Record<string, unknown> {
  const make = (options?: { text?: string } | string) => {
    if (typeof options === "object" && options.text) texts.push(options.text);
    return fakeEl(texts);
  };
  return {
    empty: () => undefined, addEventListener: () => undefined, setText: (t: string) => texts.push(t),
    createDiv: make, createSpan: make,
    createEl: (_: string, options?: { text?: string }) => make(options),
  };
}

function renderable(trashOption: unknown, names: string[], present: string[], read: () => Promise<string>) {
  const texts: string[] = [];
  const candidates = names.map((n) => ({ ...note(n), stat: { ctime: 0, mtime: 0 }, parent: null }) as unknown as TFile);
  const files = new Map<string, unknown>(candidates.filter((f) => present.includes(f.basename)).map((f) => [f.path, f]));
  const app = appWith(trashOption, [], files) as unknown as { vault: Record<string, unknown>; metadataCache: unknown };
  app.vault.cachedRead = read;
  app.metadataCache = { getFileCache: () => null };
  const modal = Object.create(TriageModal.prototype) as TriageModal;
  Object.assign(modal, {
    app, candidates, settings: DEFAULT_SETTINGS, phase: "pass1", pass1Index: 0, kept: [], renderGeneration: 0,
    contentEl: fakeEl(texts), titleEl: fakeEl(texts),
  });
  return { texts, run: () => (modal as unknown as { render(): Promise<void> }).render() };
}

void test("render skips gone notes and still shows buttons when the read fails", async () => {
  const { texts, run } = renderable("system", ["gone", "here"], ["here"], () => Promise.reject(new Error("ENOENT")));
  await run();
  assert.ok(texts.includes("here") && !texts.includes("gone"));
  assert.ok(texts.includes("Trash") && texts.includes("Keep"));
});

void test("the modal does not say Trash when deletion is permanent", async () => {
  const { texts, run } = renderable("none", ["a"], ["a"], () => Promise.reject(new Error("x")));
  await run();
  assert.ok(texts.includes("Delete permanently"));
  assert.doesNotMatch(texts.join(" "), /trash/i);
});

void test("add-frontmatter extends a list and replaces a scalar, including an unquoted link", async () => {
  const settings = { ...DEFAULT_SETTINGS, pass2Action: { ...DEFAULT_SETTINGS.pass2Action, type: "add-frontmatter" as const } };
  const run = async (before: unknown) => {
    const fm: Record<string, unknown> = { up: before };
    const modal = Object.create(TriageModal.prototype) as TriageModal;
    Object.assign(modal, {
      settings,
      app: {
        vault: { read: () => Promise.resolve("") },
        metadataCache: { getFileCache: () => ({ frontmatter: fm }) },
        fileManager: { processFrontMatter: (_: TFile, edit: (f: unknown) => void) => { edit(fm); return Promise.resolve(); } },
      },
    });
    await (modal as unknown as { applyFrontmatterAction(f: TFile, l: string): Promise<void> }).applyFrontmatterAction(note("a"), "[[C]]");
    return fm.up;
  };
  assert.deepEqual(await run(["[[A]]", "[[B]]"]), ["[[A]]", "[[B]]", "[[C]]"]);
  assert.deepEqual(await run([[["A"]]]), ["[[A]]", "[[C]]"]);
  assert.equal(await run([["A"]]), "[[C]]");
  assert.equal(await run("[[A]]"), "[[C]]");
});

void test("the confirm ignores a click that arrives with the one that opened it", async () => {
  const buttons: Record<string, () => void> = {};
  let now = 1000;
  const realNow = Date.now;
  Date.now = () => now;
  Object.assign(globalThis, { window: { setTimeout: () => 0 } });
  Object.assign(Modal.prototype, {
    open(this: Record<string, unknown> & { onOpen(): void; onClose(): void }) {
      this.app = appWith("none");
      this.modalEl = { addClass: () => undefined };
      this.titleEl = { setText: () => undefined };
      this.contentEl = {
        createEl: () => undefined,
        createDiv: () => ({
          createEl: (_: string, o: { text: string }) => ({ addEventListener: (_t: string, run: () => void) => { buttons[o.text] = run; } }),
        }),
      };
      this.close = () => this.onClose();
      this.onOpen();
    },
  });
  try {
    let answer: boolean | undefined;
    const asked = confirmTrash(appWith("none"), note("a")).then((ok) => { answer = ok; });
    buttons["Delete permanently"]!();
    await Promise.resolve();
    assert.equal(answer, undefined);
    now += 1000;
    buttons["Delete permanently"]!();
    await asked;
    assert.equal(answer, true);
  } finally {
    Date.now = realNow;
  }
});
