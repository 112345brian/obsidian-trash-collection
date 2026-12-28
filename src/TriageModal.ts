import * as obsidian from "obsidian";
import { App, Component, MarkdownRenderer, Modal, Notice, TFile, getFrontMatterInfo, parseYaml, setIcon } from "obsidian";
import { deletionIsPermanent, noticeNotTrashed, trashNote, type Recheck } from "./trash";
import { confirmTrash } from "./ConfirmModal";
import type { TrashCollectionSettings } from "./settings";
import type { AgeField } from "./defaults";
import { FileSuggest, resolveAlias } from "./FileSuggest";
import type { Keeper } from "./snooze";
import { flagReasons, getAge } from "./candidates";
import { isList, mergeListValue, placeholderLinks, updateFrontmatterField } from "./frontmatter";

const PREVIEW_LINES = 10;

/** The property's name as the note spells it: Obsidian ignores case. */
function matchingKey(fm: Record<string, unknown> | undefined, name: string): string {
  const keys = Object.keys(fm ?? {});
  return keys.find((k) => k === name) ?? keys.find((k) => k.toLowerCase() === name.toLowerCase()) ?? name;
}

const SWIPE_DISTANCE = 80;
/** How far the card follows the finger. */
const MAX_DRAG = 120;
/** Gestures starting on these belong to them, not to the card. */
const NO_SWIPE =
  "a, button, input, textarea, select, label, summary, audio, video, iframe, canvas, pre, table, " +
  '[role="button"], [contenteditable="true"], .tc-card-title--link';

/** A swipe only when the move is long and clearly more sideways than up or down. */
export function swipeDirection(dx: number, dy: number): "left" | "right" | null {
  if (Math.abs(dx) <= SWIPE_DISTANCE || Math.abs(dx) < 2 * Math.abs(dy)) return null;
  return dx < 0 ? "left" : "right";
}

function blocksSwipe(target: EventTarget | null, card: HTMLElement): boolean {
  for (let node = target as HTMLElement | null; node && node !== card; node = node.parentElement) {
    if (node.matches?.(NO_SWIPE)) return true;
    if (node.scrollWidth > node.clientWidth + 1) {
      const overflow = window.getComputedStyle(node).overflowX;
      if (overflow === "auto" || overflow === "scroll") return true;
    }
  }
  return false;
}

/** Moves and tints the card under a sideways drag. Looks only: swipeDirection decides what happens. */
function showDrag(card: HTMLElement, dx: number, dy: number) {
  const sideways = Math.abs(dx) > 10 && Math.abs(dx) >= 2 * Math.abs(dy);
  const shift = sideways ? Math.max(-MAX_DRAG, Math.min(MAX_DRAG, dx)) : 0;
  card.setCssProps?.({ "--tc-drag": `${shift}px` });
  card.toggleClass?.("tc-card--keep", shift > 0);
  card.toggleClass?.("tc-card--trash", shift < 0);
  card.toggleClass?.("tc-card--armed", swipeDirection(dx, dy) !== null);
}

/** "Created today", "Modified 1 day ago". A frontmatter date may be either, so it is only "Dated". */
export function ageLabel(ms: number, field: AgeField): string {
  const verb = field === "mtime" ? "Modified" : field === "ctime" ? "Created" : "Dated";
  const days = Math.floor(ms / 86_400_000);
  if (days < 1) return `${verb} today`;
  return `${verb} ${days} day${days === 1 ? "" : "s"} ago`;
}

/** A held Enter repeats the click of whatever has focus; each action needs its own press. */
function ignoreRepeat(event: KeyboardEvent) {
  if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault();
}

function focusControl(el: HTMLElement | undefined) {
  el?.focus?.({ preventScroll: true });
}

type Phase = "pass1" | "pass2" | "done";
type Action = "back" | "trash" | "keep" | "skip" | "link";

export class TriageModal extends Modal {
  private phase: Phase = "pass1";
  private pass1Index = 0;
  private kept: TFile[] = [];
  private pass2Index = 0;

  private confirm = confirmTrash;
  private fileSuggest: FileSuggest | null = null;
  private actionInProgress = false;
  private controlsReady = false;
  private renderGeneration = 0;
  // Optional: nothing below is set until it is first needed.
  private trashedCount?: number;
  private linkedCount?: number;
  /** Opened straight at linking, for notes the user did not review here. */
  private linkOnly?: boolean;
  /** The action whose button gets focus on the next note. */
  private lastAction?: Action;
  private buttons?: Partial<Record<Action, HTMLElement>>;
  private liveEl?: HTMLElement;
  private showLinkProblem?: (message: string) => void;
  private readonly previewComponent = new Component();

  constructor(
    app: App,
    private candidates: TFile[],
    private settings: TrashCollectionSettings,
    private recheck: Recheck,
    startAt: "pass1" | "pass2" = "pass1",
    private keeper?: Keeper
  ) {
    super(app);
    if (startAt === "pass2") {
      this.phase = "pass2";
      this.linkOnly = true;
      this.kept = [...candidates];
    }
  }

  onOpen() {
    this.modalEl.addClass("trash-collection-modal");
    this.previewComponent.load();
    void this.render();
    // A held key repeats; each note needs its own press. Returning false
    // swallows the key, so outside pass 1 let the text input have it.
    this.scope.register([], "ArrowRight", (event) => {
      if (this.phase !== "pass1") return true;
      if (!event.repeat) void this.pass1Keep();
      return false;
    });
    this.scope.register([], "ArrowLeft", (event) => {
      if (this.phase !== "pass1") return true;
      if (!event.repeat) void this.pass1Trash();
      return false;
    });
    this.scope.register(["Mod"], "z", (event) => {
      if (this.phase !== "pass1") return true;
      if (!event.repeat) void this.pass1Back();
      return false;
    });
  }

  /** Deleted or replaced (by sync, say) since the modal got it. A rename keeps the same object. */
  private isGone(file: TFile): boolean {
    return this.app.vault.getAbstractFileByPath(file.path) !== file;
  }

  private openNote(file: TFile) {
    // Opening the path of a deleted note would create it again.
    if (this.isGone(file)) {
      new Notice(`${file.basename} no longer exists.`);
      return;
    }
    this.close();
    void this.app.workspace.openLinkText(file.path, "", false);
  }

  private noticeGone(file: TFile) {
    new Notice(`${file.basename} no longer exists, so it was skipped.`);
  }

  private isMobile(): boolean {
    const api: Partial<typeof obsidian> = obsidian;
    return api.Platform?.isMobile === true;
  }

  /** Read out by screen readers. The region outlives each render, or nothing is announced. */
  private announce(text: string) {
    this.liveEl ??= this.modalEl?.createDiv?.({ cls: "tc-card-announce", attr: { role: "status", "aria-live": "polite" } });
    this.liveEl?.setText(text);
  }

  private actionButton(
    parent: HTMLElement,
    options: { cls: string; text: string; icon?: string; attr?: Record<string, string> },
    onPress: () => void,
  ): HTMLButtonElement {
    const button = parent.createEl("button", { cls: options.cls, attr: { type: "button", ...options.attr } });
    if (options.icon) setIcon(button, options.icon);
    button.createSpan({ text: options.text });
    button.addEventListener("click", onPress);
    button.addEventListener("keydown", ignoreRepeat);
    return button;
  }

  // ── render dispatcher ──────────────────────────────────────────────────────

  private async render() {
    const generation = ++this.renderGeneration;
    this.controlsReady = false;
    if (this.phase === "pass1") await this.renderPass1(generation);
    else if (this.phase === "pass2") await this.renderPass2(generation);
    else this.renderDone();
  }

  // ── shared card helper ─────────────────────────────────────────────────────

  /** The title and note controls. Returns a function that fills in the preview. */
  private renderNoteHeader(card: HTMLElement, header: HTMLElement, file: TFile): () => Promise<void> {
    const title = header.createEl("button", {
      cls: "tc-card-title tc-card-title--link", text: file.basename,
      attr: { type: "button", "aria-expanded": "false" },
    });
    const links = header.createDiv({ cls: "tc-card-links" });
    const toggle = links.createEl("button", { cls: "tc-card-link", text: "Show full note", attr: { type: "button" } });
    this.actionButton(links, { cls: "tc-card-link", text: "Open note" }, () => this.openNote(file));
    let full = false;
    let body: HTMLElement | undefined;

    const fill = async () => {
      body ??= card.createDiv({ cls: "tc-card-body" });
      body.empty?.();
      // A fresh element each time, so a slower, older render lands nowhere.
      const truncated = await this.renderNotePreview(body.createDiv(), file, full);
      toggle.toggleClass?.("tc-card-hidden", !truncated && !full);
    };
    const flip = () => {
      full = !full;
      title.setAttribute?.("aria-expanded", String(full));
      toggle.setText?.(full ? "Show less" : "Show full note");
      void fill();
    };
    for (const control of [title, toggle]) {
      control.addEventListener("click", flip);
      control.addEventListener("keydown", ignoreRepeat);
    }
    return fill;
  }

  /** True when some of the note was left out. */
  private async renderNotePreview(container: HTMLElement, file: TFile, full: boolean): Promise<boolean> {
    // Frontmatter
    const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
    if (fm) {
      const fmEl = container.createDiv({ cls: "tc-card-fm" });
      for (const [key, val] of Object.entries(fm)) {
        if (key === "position") continue;
        const row = fmEl.createDiv({ cls: "tc-fm-row" });
        row.createSpan({ cls: "tc-fm-key", text: key });
        const display = Array.isArray(val)
          ? val.join(", ")
          : (val !== null && typeof val === "object" ? JSON.stringify(val) : String(val ?? ""));
        row.createSpan({ cls: "tc-fm-val", text: display });
      }
    }

    // Body snippet. A failed read must not stop the buttons from rendering.
    try {
      return await this.renderSnippet(container, file, full);
    } catch (error) {
      console.error("Trash Collection: unable to preview note", error);
      container.createDiv({ cls: "tc-card-preview", text: "Couldn't read this note." });
      return false;
    }
  }

  private async renderSnippet(container: HTMLElement, file: TFile, full: boolean): Promise<boolean> {
    const raw = await this.app.vault.cachedRead(file);
    const body = raw.slice(getFrontMatterInfo(raw).contentStart).trimStart();
    if (!body.trim()) {
      container.createDiv({ cls: "tc-card-preview tc-empty", text: "Empty note" });
      return false;
    }
    const lines = body.split("\n");
    const truncated = !full && lines.length > PREVIEW_LINES;
    const shown = truncated ? lines.slice(0, PREVIEW_LINES).join("\n") + "\n\n…" : body;
    const preview = container.createDiv({ cls: "tc-card-preview" });
    await MarkdownRenderer.render(this.app, shown, preview, file.path, this.previewComponent);
    return truncated;
  }

  // ── Pass 1 ─────────────────────────────────────────────────────────────────

  private async renderPass1(generation: number) {
    const { contentEl, titleEl } = this;
    contentEl.empty();

    let file = this.candidates[this.pass1Index];
    while (file && this.isGone(file)) file = this.candidates[++this.pass1Index];
    if (!file) {
      this.phase = this.settings.pass2Enabled && this.kept.length > 0 ? "pass2" : "done";
      await this.render();
      return;
    }

    const current = file;
    // Going back leaves already-trashed notes ahead; they are not left to review.
    const remaining = this.candidates.slice(this.pass1Index).filter((f) => !this.isGone(f)).length;
    titleEl.setText(`Review (${remaining} left)`);

    const card = contentEl.createDiv({ cls: "tc-card", attr: { tabindex: "0" } });
    this.attachSwipe(card, () => void this.pass1Keep(), () => void this.pass1Trash());

    const header = card.createDiv({ cls: "tc-card-header" });
    const fillPreview = this.renderNoteHeader(card, header, current);

    const meta = header.createDiv({ cls: "tc-card-meta" });
    meta.createSpan({ text: ageLabel(getAge(this.app, current, this.settings), this.settings.ageField) });
    if (current.parent?.name && current.parent.name !== "/") {
      meta.createSpan({ cls: "tc-meta-sep", text: "·" });
      meta.createSpan({ text: current.parent.name });
    }
    const reasons = this.reasonsFor(current);
    if (reasons.length > 0) header.createDiv({ cls: "tc-card-reason", text: reasons.join(" · ") });

    // Buttons. Drawn before the preview loads, so they never blink out between notes.
    const footer = contentEl.createDiv({ cls: "tc-card-footer" });
    const actions = footer.createDiv({ cls: "tc-actions" });
    const permanent = deletionIsPermanent(this.app);

    const previous = this.backTarget();
    const back = this.actionButton(actions, {
      cls: "tc-btn tc-btn-back", text: "Back", icon: "undo-2",
      attr: previous
        ? { "aria-label": `Back to ${previous.file.basename} and undo keeping it` }
        : { disabled: "true" },
    }, () => void this.pass1Back());
    const trash = this.actionButton(actions, {
      cls: "tc-btn tc-btn-trash", text: permanent ? "Delete permanently" : "Trash", icon: "trash",
    }, () => void this.pass1Trash());
    const keep = this.actionButton(actions, { cls: "tc-btn tc-btn-keep", text: "Keep", icon: "check" }, () => void this.pass1Keep());
    this.buttons = { back, trash, keep };

    const verb = permanent ? "delete permanently" : "trash";
    footer.createDiv({
      cls: "tc-swipe-hint",
      text: this.isMobile() ? `Swipe left to ${verb} · right to keep` : `← key: ${verb} · → key: keep`,
    });

    await fillPreview();
    if (generation !== this.renderGeneration || this.phase !== "pass1" || current !== this.candidates[this.pass1Index]) return;

    this.controlsReady = true;
    const wanted = this.lastAction === "back" && !previous ? "keep" : this.lastAction;
    focusControl(this.buttons[wanted ?? "keep"] ?? keep);
    this.announce(`${current.basename}. ${remaining} left.`);
  }

  private reasonsFor(file: TFile): string[] {
    try {
      return flagReasons(this.app, file, this.settings);
    } catch (error) {
      console.warn("Trash Collection: unable to say why a note was offered", error);
      return [];
    }
  }

  /** The latest kept note before this one. Trashed notes cannot be brought back, so they are passed over. */
  private backTarget(): { index: number; file: TFile } | null {
    for (let index = this.pass1Index - 1; index >= 0; index--) {
      const file = this.candidates[index];
      if (file && this.kept.includes(file) && !this.isGone(file)) return { index, file };
    }
    return null;
  }

  private async pass1Back() {
    if (this.actionInProgress || !this.controlsReady || this.phase !== "pass1") return;
    const previous = this.backTarget();
    if (!previous) return;

    this.actionInProgress = true;
    this.controlsReady = false;
    this.lastAction = "back";
    try {
      this.keeper?.unkeep(previous.file);
      this.kept.splice(this.kept.lastIndexOf(previous.file), 1);
      this.pass1Index = previous.index;
      await this.render();
    } finally {
      this.actionInProgress = false;
    }
  }

  private async pass1Trash() {
    if (this.actionInProgress || !this.controlsReady || this.phase !== "pass1") return;
    const file = this.candidates[this.pass1Index];
    if (!file) return;

    const generation = this.renderGeneration;
    this.actionInProgress = true;
    this.controlsReady = false;
    this.lastAction = "trash";
    try {
      if (!this.isGone(file) && deletionIsPermanent(this.app)) {
        if (!(await this.confirm(this.app, file))) {
          this.controlsReady = true;
          focusControl(this.buttons?.trash);
          return;
        }
        // The modal was closed while the question was open.
        if (generation !== this.renderGeneration) return;
      }
      // The list was built when the modal opened; links may have arrived since.
      const still = this.isGone(file) ? "gone" : this.recheck(file);
      if (still === "gone") {
        this.noticeGone(file);
      } else if (still === "indexing") {
        noticeNotTrashed(file, still);
        this.controlsReady = true;
        return;
      } else if (still === "no") {
        noticeNotTrashed(file, still);
      } else if (!(await trashNote(this.app, file))) {
        if (!this.isGone(file)) {
          this.controlsReady = true;
          return;
        }
      } else {
        this.trashedCount = (this.trashedCount ?? 0) + 1;
      }
      this.pass1Index++;
      await this.render();
    } finally {
      this.actionInProgress = false;
    }
  }

  private async pass1Keep() {
    if (this.actionInProgress || !this.controlsReady || this.phase !== "pass1") return;
    const file = this.candidates[this.pass1Index];
    if (!file) return;

    this.actionInProgress = true;
    this.controlsReady = false;
    this.lastAction = "keep";
    try {
      if (this.isGone(file)) this.noticeGone(file);
      else {
        this.kept.push(file);
        this.keeper?.keep(file);
      }
      this.pass1Index++;
      await this.render();
    } finally {
      this.actionInProgress = false;
    }
  }

  // ── Pass 2 ─────────────────────────────────────────────────────────────────

  private async renderPass2(generation: number) {
    const { contentEl, titleEl } = this;
    contentEl.empty();

    this.fileSuggest?.close();
    let next = this.kept[this.pass2Index];
    while (next && this.isGone(next)) next = this.kept[++this.pass2Index];
    if (!next) { this.phase = "done"; this.renderDone(); return; }
    const file = next;

    const remaining = this.kept.length - this.pass2Index;
    const single = this.linkOnly && this.kept.length === 1;
    titleEl.setText(single ? "Link note" : `Link notes (${remaining} left)`);
    contentEl.createDiv({
      cls: "tc-pass2-intro",
      text: this.linkOnly ? "Link this note to a parent note?" : `Kept ${this.kept.length}. Link them to a parent note?`,
    });

    const card = contentEl.createDiv({ cls: "tc-card", attr: { tabindex: "0" } });
    const header = card.createDiv({ cls: "tc-card-header" });
    const fillPreview = this.renderNoteHeader(card, header, file);

    // Action UI
    const { pass2Action, shortcuts } = this.settings;
    const replacing = pass2Action.type === "replace-link";
    const configured = (replacing ? pass2Action.findLink : pass2Action.frontmatterKey).trim() !== "";
    const footer = contentEl.createDiv({ cls: "tc-card-footer" });
    const actionEl = footer.createDiv({ cls: "tc-pass2-action" });

    actionEl.createEl("label", {
      cls: "tc-pass2-label",
      text: replacing
        ? `Link to (replaces ${pass2Action.findLink}):`
        : `Link to (saved in the "${pass2Action.frontmatterKey}" property):`,
      attr: { for: "tc-pass2-input" },
    });
    const input = actionEl.createEl("input", { cls: "tc-pass2-input", type: "text", attr: { id: "tc-pass2-input" } });
    input.placeholder = "Type a note name…";
    const chips = actionEl.createDiv({ cls: "tc-pass2-chips" });
    const hint = actionEl.createDiv({ cls: "tc-pass2-hint", attr: { "aria-live": "polite" } });
    const problem = actionEl.createDiv({ cls: "tc-pass2-problem", attr: { role: "alert" } });

    let selectedFile: TFile | null = null;
    const fileSuggest = new FileSuggest(this.app, input, shortcuts, file);
    this.fileSuggest = fileSuggest;

    // Buttons
    const actions = footer.createDiv({ cls: "tc-actions" });
    this.actionButton(actions, {
      cls: "tc-btn", text: "Finish", attr: { "aria-label": "Finish now. Links already made are saved." },
    }, () => void this.pass2Finish());
    const skip = this.actionButton(actions, { cls: "tc-btn", text: "Skip" }, () => void this.pass2Skip());
    const link = this.actionButton(actions, { cls: "tc-btn tc-btn-keep", text: "Link", icon: "link" },
      () => void this.pass2Apply(file, input.value, selectedFile));
    this.buttons = { skip, link };

    const update = () => {
      const typed = input.value.trim();
      link.disabled = !configured || !typed;
      hint.setText?.(configured && typed && !this.findTarget(file, typed, selectedFile)
        ? `No note matches "${typed}". Link will create a new link.`
        : "");
    };
    const showProblem = (message: string) => {
      problem.setText?.(message);
      skip.addClass?.("tc-btn-primary");
    };
    this.showLinkProblem = showProblem;
    input.addEventListener("input", update);
    fileSuggest.onSelect((f) => {
      selectedFile = f;
      fileSuggest.setValue(f.basename);
      // Left open, it would keep taking Enter.
      fileSuggest.close();
      update();
    });

    const seen = new Set<string>();
    for (const alias of Object.keys(shortcuts)) {
      const target = resolveAlias(shortcuts, alias);
      if (target === null || seen.has(target)) continue;
      seen.add(target);
      this.actionButton(chips, {
        cls: "tc-pass2-chip", text: target, attr: { "aria-label": `${target} (shortcut: ${alias})` },
      }, () => {
        const note = this.app.metadataCache.getFirstLinkpathDest(target, file.path);
        selectedFile = note;
        input.value = note ? note.basename : alias;
        update();
      });
    }

    input.addEventListener("keydown", (e) => {
      // defaultPrevented: the suggester used this Enter to pick a note.
      if (e.key !== "Enter" || e.repeat || e.isComposing || e.defaultPrevented) return;
      link.click();
    });
    update();
    if (!configured) {
      showProblem(replacing
        ? "No placeholder link is set in the Trash Collection settings, so notes can't be linked. Set one, or skip."
        : "No property name is set in the Trash Collection settings, so notes can't be linked. Set one, or skip.");
    }

    await fillPreview();
    let missing = false;
    if (configured && replacing) {
      try {
        missing = !(await this.app.vault.cachedRead(file)).includes(pass2Action.findLink);
      } catch (error) {
        console.warn("Trash Collection: unable to check for the placeholder link", error);
      }
    }
    if (generation !== this.renderGeneration || this.phase !== "pass2" || file !== this.kept[this.pass2Index]) return;
    if (missing) showProblem(`${pass2Action.findLink} is not in this note, so there is nothing to replace. Skip it.`);

    this.controlsReady = true;
    this.announce(`${file.basename}. ${remaining} left to link.`);
    // On a phone a focused input opens the keyboard over the note.
    if (this.isMobile()) focusControl(skip);
    else window.setTimeout(() => focusControl(input), 50);
  }

  /** The note the typed text would link to, if there is one. */
  private findTarget(source: TFile, typed: string, selectedFile: TFile | null): TFile | null {
    if (selectedFile && selectedFile.basename === typed) return selectedFile;
    const name = (resolveAlias(this.settings.shortcuts, typed) ?? typed).split(/[#|]/)[0] ?? "";
    return this.app.metadataCache.getFirstLinkpathDest(name, source.path);
  }

  private async pass2Finish() {
    if (this.actionInProgress || !this.controlsReady || this.phase !== "pass2") return;

    this.actionInProgress = true;
    this.controlsReady = false;
    try {
      this.phase = "done";
      this.fileSuggest?.close();
      await this.render();
    } finally {
      this.actionInProgress = false;
    }
  }

  private async pass2Apply(file: TFile, value: string, selectedFile: TFile | null) {
    if (this.actionInProgress || !this.controlsReady || this.phase !== "pass2") return;
    if (file !== this.kept[this.pass2Index]) return;

    this.actionInProgress = true;
    this.controlsReady = false;
    this.lastAction = "link";
    try {
      const typed = value.trim();
      if (this.isGone(file)) {
        this.noticeGone(file);
      } else if (typed) {
        const linktext = this.resolveLinktext(file, typed, selectedFile);
        if (!(await this.applyPass2Action(file, `[[${linktext}]]`))) {
          this.controlsReady = true;
          return;
        }
        this.linkedCount = (this.linkedCount ?? 0) + 1;
      }
      this.pass2Index++;
      await this.render();
    } catch (error) {
      console.error("Trash Collection: unable to apply categorization", error);
      new Notice(`Couldn't update ${file.basename}. Please try again.`);
      this.controlsReady = true;
    } finally {
      this.actionInProgress = false;
    }
  }

  private resolveLinktext(source: TFile, typed: string, selectedFile: TFile | null): string {
    const { metadataCache } = this.app;
    // `selectedFile` only counts while the input still shows it.
    if (selectedFile && selectedFile.basename === typed) return metadataCache.fileToLinktext(selectedFile, source.path);
    const alias = resolveAlias(this.settings.shortcuts, typed);
    if (alias === null) return typed;
    const target = metadataCache.getFirstLinkpathDest(alias, source.path);
    return target ? metadataCache.fileToLinktext(target, source.path) : alias;
  }

  private async pass2Skip() {
    if (this.actionInProgress || !this.controlsReady || this.phase !== "pass2") return;

    this.actionInProgress = true;
    this.controlsReady = false;
    try {
      this.pass2Index++;
      await this.render();
    } finally {
      this.actionInProgress = false;
    }
  }

  /** False (with a Notice) when there was nothing to change. */
  private async applyPass2Action(file: TFile, wikilink: string): Promise<boolean> {
    const { pass2Action } = this.settings;

    const replacing = pass2Action.type === "replace-link";
    // A blank setting would change nothing, or replace every run of spaces.
    if ((replacing ? pass2Action.findLink : pass2Action.frontmatterKey)?.trim() === "") {
      new Notice("Linking isn't set up in the Trash Collection settings; nothing was changed.");
      return false;
    }
    if (!replacing) {
      return this.applyFrontmatterAction(file, wikilink);
    }
    let found = false;
    await this.app.vault.process(file, (content) => {
      found = content.includes(pass2Action.findLink);
      return content.split(pass2Action.findLink).join(wikilink);
    });
    if (!found) {
      const message = `${pass2Action.findLink} is not in ${file.basename}; nothing was changed. Skip it or fix the note.`;
      new Notice(message);
      this.showLinkProblem?.(message);
    }
    return found;
  }

  /**
   * Text between two horizontal rules reads as frontmatter, and writing a
   * property would replace it.
   */
  private async startsWithProse(file: TFile): Promise<boolean> {
    const info = getFrontMatterInfo(await this.app.vault.read(file));
    if (!info.exists) return false;
    let parsed: unknown;
    try {
      parsed = parseYaml(info.frontmatter);
    } catch {
      return false; // broken YAML is for the text repair
    }
    return parsed !== null && parsed !== undefined && (typeof parsed !== "object" || Array.isArray(parsed));
  }

  /** False (with a Notice) when the note was left alone. */
  private async applyFrontmatterAction(file: TFile, wikilink: string): Promise<boolean> {
    const name = this.settings.pass2Action.frontmatterKey.trim();
    if (!name) return true;
    if (await this.startsWithProse(file)) {
      const message = `${file.basename} starts with text between two rules, not properties; nothing was changed.`;
      new Notice(message);
      this.showLinkProblem?.(message);
      return false;
    }

    const cached = this.app.metadataCache.getFileCache(file)?.frontmatter;
    const key = matchingKey(cached, name);
    const cacheValue: unknown = cached?.[key];
    const preferList = isList(cacheValue);
    const placeholders = placeholderLinks(this.settings.pass2Action, this.settings.conditionGroups, key);

    try {
      await this.app.fileManager.processFrontMatter(file, (frontmatter: Record<string, unknown>) => {
        const actual = matchingKey(frontmatter, key);
        const current = Object.prototype.hasOwnProperty.call(frontmatter, actual) ? frontmatter[actual] : undefined;
        if (isList(current)) frontmatter[actual] = mergeListValue(current, wikilink, placeholders);
        else frontmatter[actual] = current == null && preferList ? [wikilink] : wikilink;
      });
      return true;
    } catch (error) {
      console.warn("Trash Collection: repairing frontmatter with text fallback", error);
    }

    await this.app.vault.process(file, (content) =>
      updateFrontmatterField(content, key, wikilink, preferList, placeholders));
    return true;
  }

  // ── Done ───────────────────────────────────────────────────────────────────

  private renderDone() {
    // The review's fixed height would leave this short screen mostly empty.
    this.modalEl?.addClass?.("tc-done");
    const { contentEl, titleEl } = this;
    titleEl.setText(this.linkOnly ? "Done" : "All done");
    contentEl.empty();

    const trashed = this.trashedCount ?? 0;
    const linked = this.linkedCount ?? 0;
    const tally = this.linkOnly
      ? [linked > 0 ? `Linked ${linked}` : "Nothing was changed"]
      : [
        `${deletionIsPermanent(this.app) ? "Deleted" : "Trashed"} ${trashed}`,
        `Kept ${this.kept?.length ?? 0}`,
        ...(this.settings?.pass2Enabled ? [`Linked ${linked}`] : []),
      ];
    const summary = tally.join(" · ");
    contentEl.createEl("p", { text: summary, cls: "tc-empty" });
    const actions = contentEl.createDiv({ cls: "tc-card-footer" }).createDiv({ cls: "tc-actions" });
    const close = this.actionButton(actions, { cls: "tc-btn", text: "Close" }, () => this.close());
    this.buttons = {};
    focusControl(close);
    this.announce(`Done. ${summary}`);
  }

  // ── Swipe ──────────────────────────────────────────────────────────────────

  private attachSwipe(el: HTMLElement, onRight: () => void, onLeft: () => void) {
    let start: { x: number; y: number } | null = null;
    const cancel = () => { start = null; showDrag(el, 0, 0); };
    el.addEventListener("touchstart", (e) => {
      const touch = e.touches[0];
      start = touch && e.touches.length === 1 && !blocksSwipe(e.target, el)
        ? { x: touch.clientX, y: touch.clientY }
        : null;
    }, { passive: true });
    el.addEventListener("touchmove", (e) => {
      const touch = e.touches[0];
      if (e.touches.length > 1) cancel();
      else if (start && touch) showDrag(el, touch.clientX - start.x, touch.clientY - start.y);
    }, { passive: true });
    el.addEventListener("touchcancel", cancel);
    el.addEventListener("touchend", (e) => {
      const touch = e.changedTouches[0];
      const from = start;
      cancel();
      if (!from || !touch || e.touches.length > 0) return;
      const direction = swipeDirection(touch.clientX - from.x, touch.clientY - from.y);
      if (direction === "right") onRight();
      else if (direction === "left") onLeft();
    });
  }

  onClose() {
    this.renderGeneration++;
    this.fileSuggest?.close();
    this.previewComponent.unload();
    this.contentEl.empty();
  }
}
