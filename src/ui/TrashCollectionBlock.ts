import { App, Events, MarkdownRenderChild, TFile, debounce, setIcon } from "obsidian";
import { deletionIsPermanent, noticeNotTrashed, trashNote, type Recheck } from "../actions/trash";
import { getAge } from "../detection/dates";
import type { TrashCollectionSettings } from "../settings/defaults";
import type { Keeper } from "../settings/snooze";
import { confirmTrash } from "./ConfirmModal";
import { TriageModal } from "./TriageModal";

function parseBlockMax(source: string): number {
  const m = source.match(/maxItems:\s*(\d+)/);
  return m ? parseInt(m[1]!, 10) : -1; // -1 = not set
}

export class TrashCollectionBlock extends MarkdownRenderChild {
  private confirm = confirmTrash;
  private deleting = false;
  constructor(
    private app: App,
    private getSettings: () => TrashCollectionSettings,
    private listCandidates: () => TFile[],
    private recheck: Recheck,
    private keeper: Keeper,
    private emptyMessage: () => string,
    private events: Events,
    private source: string,
    el: HTMLElement,
  ) {
    super(el);
  }

  onload() {
    this.render();
    const refresh = debounce(() => this.render(), 300, true);
    this.registerEvent(this.events.on("settings-changed", refresh));
    this.registerEvent(this.app.vault.on("delete", refresh));
    this.registerEvent(this.app.vault.on("rename", refresh));
    this.registerEvent(this.app.metadataCache.on("changed", refresh));
    this.registerEvent(this.app.metadataCache.on("resolved", refresh));
    this.register(() => refresh.cancel());
  }

  private render() {
    // Every vault or metadata change redraws; don't send a scrolled list to the top.
    const scrolled = this.containerEl.querySelector(".tc-block-list")?.scrollTop ?? 0;
    this.containerEl.empty();
    const settings = this.getSettings();
    const candidates = this.listCandidates();

    if (candidates.length === 0) {
      this.containerEl.createDiv({ cls: "tc-block tc-block-empty", text: this.emptyMessage() });
      return;
    }

    const blockMax = parseBlockMax(this.source);
    const effectiveMax = blockMax >= 0 ? blockMax : settings.blockMaxItems;
    const shown = effectiveMax > 0 ? candidates.slice(0, effectiveMax) : candidates;
    const overflow = candidates.length - shown.length;

    const root = this.containerEl.createDiv({ cls: "tc-block" });

    const header = root.createDiv({ cls: "tc-block-header" });
    header.createSpan({
      cls: "tc-block-count",
      text: `${candidates.length} note${candidates.length === 1 ? "" : "s"} to review`,
    });
    const reviewBtn = header.createEl("button", { cls: "tc-block-review-btn" });
    reviewBtn.textContent = "Review all";
    const reviewAll = () => {
      new TriageModal(this.app, candidates, settings, this.recheck, "pass1", this.keeper).open();
    };
    reviewBtn.addEventListener("click", reviewAll);

    const list = root.createDiv({ cls: "tc-block-list" });
    // With no limit, the list scrolls in place instead of stretching the note.
    if (effectiveMax === 0) list.addClass("tc-block-list--scroll");
    for (const file of shown) {
      this.renderRow(list, file, settings);
    }

    if (overflow > 0) {
      const more = root.createEl("button", { cls: "tc-block-overflow", text: `+${overflow} more — review all` });
      more.addEventListener("click", reviewAll);
    }
    list.scrollTop = scrolled;
  }

  private renderRow(
    list: HTMLElement,
    file: TFile,
    settings: TrashCollectionSettings
  ) {
    const row = list.createDiv({ cls: "tc-block-row" });

    const info = row.createDiv({ cls: "tc-block-row-info" });
    const title = info.createEl("button", { cls: "tc-block-row-title" });
    title.textContent = file.basename;
    title.addEventListener("click", () => {
      void this.app.workspace.openLinkText(file.path, "", false);
    });

    const meta = info.createDiv({ cls: "tc-block-row-meta" });
    const ageDays = Math.floor(getAge(this.app, file, settings) / 86_400_000);
    meta.createSpan({ text: ageDays < 1 ? "today" : `${ageDays} day${ageDays === 1 ? "" : "s"} ago` });
    if (file.parent?.name && file.parent.name !== "/" && file.parent.name !== "") {
      meta.createSpan({ cls: "tc-block-meta-sep", text: "·" });
      meta.createSpan({ text: file.parent.name });
    }

    const btns = row.createDiv({ cls: "tc-block-row-btns" });

    if (settings.pass2Enabled) {
      const categorizeBtn = btns.createEl("button", { cls: "tc-block-btn tc-block-btn-cat" });
      setIcon(categorizeBtn, "link");
      categorizeBtn.createSpan({ text: "Link" });
      categorizeBtn.ariaLabel = `Link ${file.basename}`;
      categorizeBtn.addEventListener("click", () => {
        new TriageModal(this.app, [file], settings, this.recheck, "pass2", this.keeper).open();
      });
    }

    const deleteBtn = btns.createEl("button", { cls: "tc-block-btn tc-block-btn-del" });
    setIcon(deleteBtn, "trash");
    deleteBtn.ariaLabel = deletionIsPermanent(this.app)
      ? `Permanently delete ${file.basename}`
      : `Trash ${file.basename}`;
    deleteBtn.addEventListener("click", () => void this.deleteWithPrompt(file));
  }

  /** One tap on a row, so always ask. Not `promptForDeletion`, which can also take attachments. */
  private async deleteWithPrompt(file: TFile) {
    if (this.deleting) return;
    this.deleting = true;
    try {
      if (!(await this.confirm(this.app, file))) return;
      const still = this.recheck(file);
      if (still !== "ok") {
        noticeNotTrashed(file, still);
        return;
      }
      if (await trashNote(this.app, file)) this.render();
    } finally {
      this.deleting = false;
    }
  }
}
