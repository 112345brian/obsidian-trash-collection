import { App, Component, MarkdownRenderer, Modal, Notice, TFile, getFrontMatterInfo, setIcon } from "obsidian";
import { trashNote } from "./trash";
import type { TrashCollectionSettings } from "./settings";
import { FileSuggest } from "./FileSuggest";
import { getAge } from "./candidates";
import { updateFrontmatterField } from "./frontmatter";

const PREVIEW_LINES = 10;

type Phase = "pass1" | "pass2" | "done";

export class TriageModal extends Modal {
  private phase: Phase = "pass1";
  private pass1Index = 0;
  private kept: TFile[] = [];
  private pass2Index = 0;

  private startX = 0;
  private actionInProgress = false;
  private controlsReady = false;
  private renderGeneration = 0;
  private readonly previewComponent = new Component();

  constructor(
    app: App,
    private candidates: TFile[],
    private settings: TrashCollectionSettings,
    startAt: "pass1" | "pass2" = "pass1"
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
    // A held key repeats; each note needs its own press.
    this.scope.register([], "ArrowRight", (event) => { if (!event.repeat && this.phase === "pass1") void this.pass1Keep(); return false; });
    this.scope.register([], "ArrowLeft",  (event) => { if (!event.repeat && this.phase === "pass1") void this.pass1Trash(); return false; });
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

    // Body snippet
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

    const file = this.candidates[this.pass1Index];
    if (!file) {
      this.phase = this.settings.pass2Enabled && this.kept.length > 0 ? "pass2" : "done";
      await this.render();
      return;
    }

    const remaining = this.candidates.length - this.pass1Index;
    titleEl.setText(`Triage (${remaining} left)`);

    const card = contentEl.createDiv({ cls: "tc-card" });
    this.attachSwipe(card, () => void this.pass1Keep(), () => void this.pass1Trash());

    const header = card.createDiv({ cls: "tc-card-header" });

    const titleEl2 = header.createDiv({ cls: "tc-card-title tc-card-title--link", text: file.basename });
    titleEl2.addEventListener("click", () => {
      void this.app.workspace.openLinkText(file.path, "", false);
    });

    const meta = header.createDiv({ cls: "tc-card-meta" });
    const age = Math.floor(getAge(this.app, file, this.settings) / 86_400_000);
    meta.createSpan({ text: `${age} day${age === 1 ? "" : "s"} ago` });
    if (file.parent?.name && file.parent.name !== "/") {
      meta.createSpan({ cls: "tc-meta-sep", text: "·" });
      meta.createSpan({ text: file.parent.name });
    }

    await this.renderNotePreview(card, file);
    if (generation !== this.renderGeneration || this.phase !== "pass1" || file !== this.candidates[this.pass1Index]) return;

    // Buttons
    const actions = contentEl.createDiv({ cls: "tc-actions" });

    const trashBtn = actions.createEl("button", { cls: "tc-btn tc-btn-trash" });
    setIcon(trashBtn, "trash");
    trashBtn.createSpan({ text: "Trash" });
    trashBtn.addEventListener("click", () => void this.pass1Trash());

    const keepBtn = actions.createEl("button", { cls: "tc-btn tc-btn-keep" });
    setIcon(keepBtn, "check");
    keepBtn.createSpan({ text: "Keep" });
    keepBtn.addEventListener("click", () => void this.pass1Keep());

    contentEl.createDiv({ cls: "tc-swipe-hint", text: "← trash · keep →  ·  arrow keys on desktop" });
    this.controlsReady = true;
  }

  private async pass1Trash() {
    if (this.actionInProgress || !this.controlsReady || this.phase !== "pass1") return;
    const file = this.candidates[this.pass1Index];
    if (!file) return;

    this.actionInProgress = true;
    this.controlsReady = false;
    try {
      if (!(await trashNote(this.app, file))) {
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
      this.kept.push(file);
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

    const file = this.kept[this.pass2Index];
    if (!file) { this.phase = "done"; this.renderDone(); return; }

    const remaining = this.kept.length - this.pass2Index;
    titleEl.setText(`Link notes (${remaining} left)`);

    const card = contentEl.createDiv({ cls: "tc-card" });

    const titleEl2 = card.createDiv({ cls: "tc-card-title tc-card-title--link", text: file.basename });
    titleEl2.addEventListener("click", () => {
      void this.app.workspace.openLinkText(file.path, "", false);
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
    fileSuggest.onSelect((f) => {
      selectedFile = f;
      fileSuggest.setValue(f.basename);
    });

    // Buttons
    const actions = contentEl.createDiv({ cls: "tc-actions" });

    const skipBtn = actions.createEl("button", { cls: "tc-btn" });
    skipBtn.createSpan({ text: "Skip" });
    skipBtn.addEventListener("click", () => void this.pass2Skip());

    const applyBtn = actions.createEl("button", { cls: "tc-btn tc-btn-keep" });
    setIcon(applyBtn, "check");
    applyBtn.createSpan({ text: "Apply" });
    applyBtn.addEventListener("click", () => void (async () => {
      if (this.actionInProgress || !this.controlsReady || this.phase !== "pass2") return;
      // `selectedFile` only counts while the input still shows it.
      const typed = input.value.trim();
      const target = selectedFile && selectedFile.basename === typed ? selectedFile : null;
      this.actionInProgress = true;
      this.controlsReady = false;
      try {
        if (typed) {
          const linktext = target ? this.app.metadataCache.fileToLinktext(target, file.path) : typed;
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
    })());

    input.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      applyBtn.click();
    });

    this.controlsReady = true;
    window.setTimeout(() => input.focus(), 50);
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
      await this.applyFrontmatterAction(file, wikilink);
      return true;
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

  private async applyFrontmatterAction(file: TFile, wikilink: string) {
    const key = this.settings.pass2Action.frontmatterKey.trim();
    if (!key) return;

    const cacheValue: unknown = this.app.metadataCache.getFileCache(file)?.frontmatter?.[key];
    const preferList = Array.isArray(cacheValue);

    try {
      await this.app.fileManager.processFrontMatter(file, (frontmatter: Record<string, unknown>) => {
        const current = frontmatter[key] ?? cacheValue;
        frontmatter[key] = Array.isArray(current) ? [wikilink] : wikilink;
      });
      return;
    } catch (error) {
      console.warn("Trash Collection: repairing frontmatter with text fallback", error);
    }

    await this.app.vault.process(file, (content) => updateFrontmatterField(content, key, wikilink, preferList));
  }

  // ── Done ───────────────────────────────────────────────────────────────────

  private renderDone() {
    this.titleEl.setText("All done");
    this.contentEl.empty();
    this.contentEl.createEl("p", { text: "Nothing left to review.", cls: "tc-empty" });
  }

  // ── Swipe ──────────────────────────────────────────────────────────────────

  private attachSwipe(el: HTMLElement, onRight: () => void, onLeft: () => void) {
    el.addEventListener("touchstart", (e) => { this.startX = e.touches[0]?.clientX ?? 0; }, { passive: true });
    el.addEventListener("touchend", (e) => {
      const dx = (e.changedTouches[0]?.clientX ?? this.startX) - this.startX;
      if (dx > 80) onRight();
      else if (dx < -80) onLeft();
    });
  }

  onClose() {
    this.renderGeneration++;
    this.previewComponent.unload();
    this.contentEl.empty();
  }
}
