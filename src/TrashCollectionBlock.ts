import { App, Events, MarkdownRenderChild, Notice, TFile, debounce, setIcon } from "obsidian";
import type { TrashCollectionSettings } from "./settings";
import { getAge } from "./candidates";
import { TriageModal } from "./TriageModal";

function parseBlockMax(source: string): number {
  const m = source.match(/maxItems:\s*(\d+)/);
  return m ? parseInt(m[1]!, 10) : -1; // -1 = not set
}

export class TrashCollectionBlock extends MarkdownRenderChild {
  constructor(
    private app: App,
    private getSettings: () => TrashCollectionSettings,
    private listCandidates: () => TFile[],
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
    this.containerEl.empty();
    const settings = this.getSettings();
    const candidates = this.listCandidates();

    // Totally hidden when nothing to show
    if (candidates.length === 0) return;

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
    reviewBtn.addEventListener("click", () => {
      new TriageModal(this.app, candidates, settings).open();
    });

    const list = root.createDiv({ cls: "tc-block-list" });
    for (const file of shown) {
      this.renderRow(list, file, settings);
    }

    if (overflow > 0) {
      list.createDiv({
        cls: "tc-block-overflow",
        text: `+${overflow} more — click "Review all" to see everything`,
      });
    }
  }

  private renderRow(
    list: HTMLElement,
    file: TFile,
    settings: TrashCollectionSettings
  ) {
    const row = list.createDiv({ cls: "tc-block-row" });

    const info = row.createDiv({ cls: "tc-block-row-info" });
    const title = info.createDiv({ cls: "tc-block-row-title" });
    title.textContent = file.basename;
    title.addEventListener("click", () => {
      void this.app.workspace.openLinkText(file.path, "", false);
    });

    const meta = info.createDiv({ cls: "tc-block-row-meta" });
    const ageDays = Math.floor(getAge(this.app, file, settings) / 86_400_000);
    meta.createSpan({ text: ageDays < 1 ? "today" : `${ageDays}d ago` });
    if (file.parent?.name && file.parent.name !== "/" && file.parent.name !== "") {
      meta.createSpan({ cls: "tc-block-meta-sep", text: "·" });
      meta.createSpan({ text: file.parent.name });
    }

    const btns = row.createDiv({ cls: "tc-block-row-btns" });

    if (settings.pass2Enabled) {
      const categorizeBtn = btns.createEl("button", { cls: "tc-block-btn tc-block-btn-cat" });
      setIcon(categorizeBtn, "link");
      categorizeBtn.createSpan({ text: "Categorize" });
      categorizeBtn.addEventListener("click", () => {
        new TriageModal(this.app, [file], settings, "pass2").open();
      });
    }

    const deleteBtn = btns.createEl("button", { cls: "tc-block-btn tc-block-btn-del" });
    setIcon(deleteBtn, "trash");
    deleteBtn.ariaLabel = `Trash ${file.basename}`;
    deleteBtn.addEventListener("click", () => void this.deleteWithPrompt(file));
  }

  /** One tap on a row, so respect the user's "confirm file deletion" setting. */
  private async deleteWithPrompt(file: TFile) {
    try {
      if (await this.app.fileManager.promptForDeletion(file)) this.render();
    } catch (error) {
      console.error("Trash Collection: unable to trash note", error);
      new Notice(`Couldn't trash ${file.basename}. Please try again.`);
    }
  }
}
