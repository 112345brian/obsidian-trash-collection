import { test } from "node:test";
import assert from "node:assert/strict";
import type { App, TFile } from "obsidian";
import { AbstractInputSuggest, MarkdownRenderer, notices } from "../../test/obsidian-stub";
import { appWith, note } from "../../test/fakes";
import { DEFAULT_SETTINGS } from "../settings/defaults";
import { TriageModal, ageLabel } from "./TriageModal";

type Listener = (event: unknown) => void;

/** Just enough DOM to run a render, press its buttons and see where focus went. */
class El {
  children: El[] = [];
  listeners: Record<string, Listener[]> = {};
  classes = new Set<string>();
  text = "";
  value = "";
  disabled = false;
  static focused: El | undefined;

  constructor(readonly tag = "div", options: { cls?: string; text?: string; attr?: Record<string, string> } = {}) {
    options.cls?.split(" ").forEach((c) => this.classes.add(c));
    this.text = options.text ?? "";
    this.disabled = options.attr?.disabled !== undefined;
    this.attr = { ...options.attr };
  }
  attr: Record<string, string>;
  private add(tag: string, options?: { cls?: string; text?: string; attr?: Record<string, string> }) {
    const el = new El(tag, options);
    this.children.push(el);
    return el;
  }
  createDiv(options?: object) { return this.add("div", options); }
  createSpan(options?: object) { return this.add("span", options); }
  createEl(tag: string, options?: object) { return this.add(tag, options); }
  empty() { this.children = []; }
  setText(text: string) { this.text = text; }
  setAttribute(key: string, value: string) { this.attr[key] = value; }
  addClass(cls: string) { this.classes.add(cls); }
  toggleClass(cls: string, on: boolean) { if (on) this.classes.add(cls); else this.classes.delete(cls); }
  addEventListener(type: string, run: Listener) { (this.listeners[type] ??= []).push(run); }
  focus() { El.focused = this; }
  fire(type: string, event: unknown = {}) { this.listeners[type]?.forEach((run) => run(event)); }
  click() { if (!this.disabled) this.fire("click"); }
  get all(): El[] { return this.children.flatMap((c) => [c, ...c.all]); }
  get label(): string { return [this.text, ...this.all.map((c) => c.text)].filter(Boolean).join(" "); }
}

Object.assign(AbstractInputSuggest.prototype, { onSelect: () => undefined, close: () => undefined, setValue: () => undefined });
Object.assign(MarkdownRenderer, {
  render: (_: App, markdown: string, el: El) => { el.setText(markdown); return Promise.resolve(); },
});
Object.assign(globalThis, { window: { setTimeout: (run: () => void) => { run(); return 0; } } });

interface Modal {
  phase: string;
  pass1Index: number;
  kept: TFile[];
  settings: typeof DEFAULT_SETTINGS;
  render(): Promise<void>;
  pass1Keep(): Promise<void>;
  pass1Trash(): Promise<void>;
  pass1Back(): Promise<void>;
  pass2Skip(): Promise<void>;
  openNote(file: TFile): void;
}

function setup(names: string[], options: { body?: string; extra?: object; trashOption?: string } = {}) {
  const calls: string[] = [];
  const notes = names.map((n) => ({ basename: n, path: `${n}.md`, stat: { ctime: 0, mtime: 0 }, parent: null }) as unknown as TFile);
  const files = new Map(notes.map((f) => [f.path, f]));
  const app = {
    vault: {
      getConfig: () => options.trashOption ?? "system",
      getAbstractFileByPath: (path: string) => files.get(path) ?? null,
      getMarkdownFiles: () => notes,
      cachedRead: () => Promise.resolve(options.body ?? "text"),
    },
    metadataCache: { resolvedLinks: {}, getFileCache: () => ({}), getFirstLinkpathDest: () => null },
    fileManager: { trashFile: (f: TFile) => { files.delete(f.path); calls.push(`trash ${f.basename}`); return Promise.resolve(); } },
    workspace: { openLinkText: (path: string) => { calls.push(`open ${path}`); return Promise.resolve(); } },
  };
  const contentEl = new El();
  const titleEl = new El();
  const modalEl = new El();
  const modal = Object.create(TriageModal.prototype) as TriageModal;
  Object.assign(modal, {
    app, candidates: notes, settings: DEFAULT_SETTINGS, phase: "pass1", pass1Index: 0, pass2Index: 0, kept: [],
    renderGeneration: 0, actionInProgress: false, contentEl, titleEl, modalEl,
    recheck: () => "ok",
    keeper: { keep: (f: TFile) => calls.push(`keep ${f.basename}`), unkeep: (f: TFile) => calls.push(`unkeep ${f.basename}`) },
    close: () => calls.push("close"),
    ...options.extra,
  });
  const button = (text: string) => contentEl.all.find((e) => e.tag === "button" && e.label === text)!;
  return { modal: modal as unknown as Modal, calls, notes, files, contentEl, titleEl, modalEl, button };
}

void test("Back returns to the kept note, takes the keep back, and passes over trashed ones", async () => {
  const { modal, calls, titleEl, button } = setup(["a", "b", "c"]);
  await modal.render();
  assert.equal(button("Back").disabled, true);
  await modal.pass1Keep();
  await modal.pass1Trash();
  assert.equal(button("Back").disabled, false);
  await modal.pass1Back();
  assert.equal(modal.pass1Index, 0);
  assert.deepEqual(modal.kept, []);
  assert.deepEqual(calls, ["keep a", "trash b", "unkeep a"]);
  assert.equal(titleEl.text, "Review (2 left)");
});

void test("Back does nothing when only trashed notes are behind", async () => {
  const { modal, calls } = setup(["a", "b"]);
  await modal.render();
  await modal.pass1Trash();
  await modal.pass1Back();
  assert.equal(modal.pass1Index, 1);
  assert.deepEqual(calls, ["trash a"]);
});

void test("focus returns to the same action, and a held Enter does not repeat it", async () => {
  const { modal, button } = setup(["a", "b", "c"]);
  await modal.render();
  assert.equal(El.focused, button("Keep"));
  await modal.pass1Trash();
  assert.equal(El.focused, button("Trash"));
  let prevented = 0;
  const press = (repeat: boolean) => button("Trash").fire("keydown", { key: "Enter", repeat, preventDefault: () => prevented++ });
  press(false);
  press(true);
  assert.equal(prevented, 1);
});

void test("the card says why, how old, and when a note is empty; the next note is announced", async () => {
  const { modal, contentEl, modalEl } = setup(["a"], { body: "  \n" });
  await modal.render();
  assert.match(contentEl.label, /No links to or from it/);
  assert.match(contentEl.label, /Created \d+ days ago/);
  assert.match(contentEl.label, /Empty note/);
  assert.match(modalEl.label, /^a\. 1 left\.$/);
});

void test("age wording names the date used", () => {
  assert.equal(ageLabel(0, "ctime"), "Created today");
  assert.equal(ageLabel(-5, "mtime"), "Modified today");
  assert.equal(ageLabel(86_400_000, "mtime"), "Modified 1 day ago");
  assert.equal(ageLabel(3 * 86_400_000, "frontmatter"), "Dated 3 days ago");
});

void test("a long note expands in place; Open note closes the modal first", async () => {
  const body = Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n");
  const { modal, calls, contentEl, button, notes, files } = setup(["a"], { body });
  await modal.render();
  assert.doesNotMatch(contentEl.label, /line 29/);
  button("a").click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(contentEl.label, /line 29/);
  assert.deepEqual(calls, []);
  button("Open note").click();
  assert.deepEqual(calls, ["close", "open a.md"]);
  notices.length = 0;
  files.delete("a.md");
  modal.openNote(notes[0]!);
  assert.equal(calls.length, 2);
  assert.equal(notices.length, 1);
});

void test("the done screen counts what happened and offers Close", async () => {
  const { modal, calls, contentEl, button } = setup(["a", "b"]);
  await modal.render();
  await modal.pass1Trash();
  await modal.pass1Keep();
  assert.equal(modal.phase, "done");
  assert.match(contentEl.label, /Trashed 1 · Kept 1/);
  button("Close").click();
  assert.equal(calls.at(-1), "close");
});

void test("linking one note from the block does not claim everything was reviewed", async () => {
  const { modal, contentEl, titleEl, button } = setup(["a"], { body: "[[Unique Notes]]", extra: { phase: "pass2", linkOnly: true } });
  modal.kept = [{ basename: "a", path: "a.md" } as TFile];
  (modal as unknown as { candidates: TFile[] }).candidates = modal.kept;
  Object.assign((modal as unknown as { app: { vault: object } }).app.vault, { getAbstractFileByPath: () => modal.kept[0] });
  await modal.render();
  assert.equal(titleEl.text, "Link note");
  assert.equal(button("Link").disabled, true);
  await modal.pass2Skip();
  assert.equal(titleEl.text, "Done");
  assert.match(contentEl.label, /Nothing was changed/);
  assert.doesNotMatch(contentEl.label, /review/i);
});

void test("linking: a new link is announced, a missing placeholder points at Skip, Finish leaves", async () => {
  const { modal, contentEl, button } = setup(["a", "b"], {
    extra: { phase: "pass2" },
  });
  const file = { basename: "a", path: "a.md" } as TFile;
  modal.kept = [file];
  Object.assign((modal as unknown as { app: { vault: object } }).app.vault, { getAbstractFileByPath: () => file });
  await modal.render();
  assert.match(contentEl.label, /Kept 1\. Link them to a parent note\?/);
  assert.match(contentEl.label, /is not in this note/);
  assert.ok(button("Skip").classes.has("tc-btn-primary"));
  const input = contentEl.all.find((e) => e.tag === "input")!;
  input.value = "New parent";
  input.fire("input");
  assert.equal(button("Link").disabled, false);
  assert.match(contentEl.label, /No note matches "New parent"/);
  button("Finish").click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(modal.phase, "done");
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
