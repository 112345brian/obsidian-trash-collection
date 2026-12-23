import { App, Modal, TFile } from "obsidian";

/** Asks before trashing a note. Resolves false when dismissed. */
export function confirmTrash(app: App, file: TFile): Promise<boolean> {
  return new Promise((resolve) => new ConfirmTrashModal(app, file, resolve).open());
}

class ConfirmTrashModal extends Modal {
  private confirmed = false;

  constructor(app: App, private readonly file: TFile, private readonly done: (confirmed: boolean) => void) {
    super(app);
  }

  onOpen() {
    this.titleEl.setText(`Delete ${this.file.basename}?`);
    this.contentEl.createEl("p", { text: "It will be handled according to your deleted-files setting. Attachments are kept." });
    const buttons = this.contentEl.createDiv({ cls: "modal-button-container" });
    buttons.createEl("button", { cls: "mod-warning", text: "Delete" }).addEventListener("click", () => {
      this.confirmed = true;
      this.close();
    });
    buttons.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.close());
  }

  onClose() {
    this.done(this.confirmed);
  }
}
