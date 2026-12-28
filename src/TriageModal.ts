import { App, Component, MarkdownRenderer, Modal, Notice, TFile, getFrontMatterInfo, parseYaml, setIcon } from "obsidian";
import { deletionIsPermanent, noticeNotTrashed, trashNote, type Recheck } from "./trash";
import { confirmTrash } from "./ConfirmModal";
import type { TrashCollectionSettings } from "./settings";
import { FileSuggest, resolveAlias } from "./FileSuggest";
import type { Keeper } from "./snooze";
import { getAge } from "./candidates";
import { isList, mergeListValue, placeholderLinks, updateFrontmatterField } from "./frontmatter";

const PREVIEW_LINES = 10;

/** The property's name as the note spells it: Obsidian ignores case. */
function matchingKey(fm: Record<string, unknown> | undefined, name: string): string {
  const keys = Object.keys(fm ?? {});
  return keys.find((k) => k === name) ?? keys.find((k) => k.toLowerCase() === name.toLowerCase()) ?? name;
}

const SWIPE_DISTANCE = 80;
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

type Phase = "pass1" | "pass2" | "done";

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
  }

  /** Deleted or replaced (by sync, say) since the modal got it. A rename keeps the same object. */
  private isGone(file: TFile): boolean {
    return this.app.vault.getAbstractFileByPath(file.path) !== file;
  }

  private openNote(file: TFile) {
    // Opening the path of a deleted note would create it again.
    if (!this.isGone(file)) void this.app.workspace.openLinkText(file.path, "", false);
  }

  private noticeGone(file: TFile) {
    new Notice(`${file.basename} no longer exists, so it was skipped.`);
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

  private async renderNotePreview(container: HTMLElement, file: TFile): Promise<void> {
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
      await this.renderSnippet(container, file);
    } catch (error) {
      console.error("Trash Collection: unable to preview note", error);
      container.createDiv({ cls: "tc-card-preview", text: "Couldn't read this note." });
    }
  }

  private async renderSnippet(container: HTMLElement, file: TFile): Promise<void> {
    const raw = await this.app.vault.cachedRead(file);
    const body = raw.slice(getFrontMatterInfo(raw).contentStart).trimStart();
    const lines = body.split("\n");
    const snippet = lines.slice(0, PREVIEW_LINES).join("\n") + (lines.length > PREVIEW_LINES ? "\n\n…" : "");
    if (snippet.trim()) {
      const preview = container.createDiv({ cls: "tc-card-preview" });
      await MarkdownRenderer.render(this.app, snippet, preview, file.path, this.previewComponent);
    }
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
    const remaining = this.candidates.length - this.pass1Index;
    titleEl.setText(`Triage (${remaining} left)`);

    const card = contentEl.createDiv({ cls: "tc-card" });
    this.attachSwipe(card, () => void this.pass1Keep(), () => void this.pass1Trash());

    const header = card.createDiv({ cls: "tc-card-header" });

    const titleEl2 = header.createDiv({ cls: "tc-card-title tc-card-title--link", text: current.basename });
    titleEl2.addEventListener("click", () => {
      this.openNote(current);
    });

    const meta = header.createDiv({ cls: "tc-card-meta" });
    const age = Math.floor(getAge(this.app, current, this.settings) / 86_400_000);
    meta.createSpan({ text: `${age} day${age === 1 ? "" : "s"} ago` });
    if (current.parent?.name && current.parent.name !== "/") {
      meta.createSpan({ cls: "tc-meta-sep", text: "·" });
      meta.createSpan({ text: current.parent.name });
    }

    await this.renderNotePreview(card, current);
    if (generation !== this.renderGeneration || this.phase !== "pass1" || current !== this.candidates[this.pass1Index]) return;

    // Buttons
    const actions = contentEl.createDiv({ cls: "tc-actions" });

    const permanent = deletionIsPermanent(this.app);
    const trashBtn = actions.createEl("button", { cls: "tc-btn tc-btn-trash" });
    setIcon(trashBtn, "trash");
    trashBtn.createSpan({ text: permanent ? "Delete permanently" : "Trash" });
    trashBtn.addEventListener("click", () => void this.pass1Trash());

    const keepBtn = actions.createEl("button", { cls: "tc-btn tc-btn-keep" });
    setIcon(keepBtn, "check");
    keepBtn.createSpan({ text: "Keep" });
    keepBtn.addEventListener("click", () => void this.pass1Keep());

    contentEl.createDiv({ cls: "tc-swipe-hint", text: `← ${permanent ? "delete permanently" : "trash"} · keep →  ·  arrow keys on desktop` });
    this.controlsReady = true;
  }

  private async pass1Trash() {
    if (this.actionInProgress || !this.controlsReady || this.phase !== "pass1") return;
    const file = this.candidates[this.pass1Index];
    if (!file) return;

    const generation = this.renderGeneration;
    this.actionInProgress = true;
    this.controlsReady = false;
    try {
      if (!this.isGone(file) && deletionIsPermanent(this.app)) {
        if (!(await this.confirm(this.app, file))) {
          this.controlsReady = true;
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
      } else if (!(await trashNote(this.app, file)) && !this.isGone(file)) {
        this.controlsReady = true;
        return;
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
    titleEl.setText(`Link notes (${remaining} left)`);

    const card = contentEl.createDiv({ cls: "tc-card" });

    const titleEl2 = card.createDiv({ cls: "tc-card-title tc-card-title--link", text: file.basename });
    titleEl2.addEventListener("click", () => {
      this.openNote(file);
    });

    await this.renderNotePreview(card, file);
    if (generation !== this.renderGeneration || this.phase !== "pass2" || file !== this.kept[this.pass2Index]) return;

    // Action UI
    const { pass2Action, shortcuts } = this.settings;
    const actionEl = contentEl.createDiv({ cls: "tc-pass2-action" });

    const label = pass2Action.type === "replace-link"
      ? `Replace ${pass2Action.findLink} with:`
      : `Set frontmatter "${pass2Action.frontmatterKey}" to:`;
    actionEl.createDiv({ cls: "tc-pass2-label", text: label });

    const input = actionEl.createEl("input", { cls: "tc-pass2-input", type: "text" });
    input.placeholder = "Type a note name…";
    let selectedFile: TFile | null = null;
    const fileSuggest = new FileSuggest(this.app, input, shortcuts);
    this.fileSuggest = fileSuggest;
    fileSuggest.onSelect((f) => {
      selectedFile = f;
      fileSuggest.setValue(f.basename);
      // Left open, it would keep taking Enter.
      fileSuggest.close();
    });

    // Buttons
    const actions = contentEl.createDiv({ cls: "tc-actions" });

    const skipBtn = actions.createEl("button", { cls: "tc-btn" });
    skipBtn.createSpan({ text: "Skip" });
    skipBtn.addEventListener("click", () => void this.pass2Skip());

    const applyBtn = actions.createEl("button", { cls: "tc-btn tc-btn-keep" });
    setIcon(applyBtn, "check");
    applyBtn.createSpan({ text: "Apply" });
    applyBtn.addEventListener("click", () => void this.pass2Apply(file, input.value, selectedFile));

    input.addEventListener("keydown", (e) => {
      // defaultPrevented: the suggester used this Enter to pick a note.
      if (e.key !== "Enter" || e.isComposing || e.defaultPrevented) return;
      applyBtn.click();
    });

    this.controlsReady = true;
    window.setTimeout(() => input.focus(), 50);
  }

  private async pass2Apply(file: TFile, value: string, selectedFile: TFile | null) {
    if (this.actionInProgress || !this.controlsReady || this.phase !== "pass2") return;
    if (file !== this.kept[this.pass2Index]) return;

    this.actionInProgress = true;
    this.controlsReady = false;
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

    if (pass2Action.type !== "replace-link") {
      return this.applyFrontmatterAction(file, wikilink);
    }
    if (!pass2Action.findLink) return true;
    let found = false;
    await this.app.vault.process(file, (content) => {
      found = content.includes(pass2Action.findLink);
      return content.split(pass2Action.findLink).join(wikilink);
    });
    if (!found) new Notice(`${pass2Action.findLink} is not in ${file.basename}; nothing was changed. Skip it or fix the note.`);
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
      new Notice(`${file.basename} starts with text between two rules, not properties; nothing was changed.`);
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
    this.titleEl.setText("All done");
    this.contentEl.empty();
    this.contentEl.createEl("p", { text: "Nothing left to review.", cls: "tc-empty" });
  }

  // ── Swipe ──────────────────────────────────────────────────────────────────

  private attachSwipe(el: HTMLElement, onRight: () => void, onLeft: () => void) {
    let start: { x: number; y: number } | null = null;
    const cancel = () => { start = null; };
    el.addEventListener("touchstart", (e) => {
      const touch = e.touches[0];
      start = touch && e.touches.length === 1 && !blocksSwipe(e.target, el)
        ? { x: touch.clientX, y: touch.clientY }
        : null;
    }, { passive: true });
    el.addEventListener("touchmove", (e) => { if (e.touches.length > 1) cancel(); }, { passive: true });
    el.addEventListener("touchcancel", cancel);
    el.addEventListener("touchend", (e) => {
      const touch = e.changedTouches[0];
      const from = start;
      start = null;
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
