import { App, Modal, TFile } from "obsidian";
import { deletionIsPermanent } from "./trash";

/** A tap or click arriving this soon was meant for what was there before. */
const ARM_MS = 400;

export function confirmText(name: string, permanent: boolean): { title: string; body: string; button: string } {
  return permanent
    ? {
      title: `Permanently delete ${name}?`,
      body: 'Your deleted-files setting is "Permanently delete", so this cannot be undone. Attachments are kept.',
      button: "Delete permanently",
    }
    : {
      title: `Delete ${name}?`,
      body: "It will be handled according to your deleted-files setting. Attachments are kept.",
      button: "Delete",
    };
}

/** Asks before deleting a note. Resolves false when dismissed. */
export function confirmTrash(app: App, file: TFile): Promise<boolean> {
  return new Promise((resolve) => new ConfirmTrashModal(app, file, resolve).open());
}

class ConfirmTrashModal extends Modal {
  private confirmed = false;

  constructor(app: App, private readonly file: TFile, private readonly done: (confirmed: boolean) => void) {
    super(app);
  }

  onOpen() {
    const text = confirmText(this.file.basename, deletionIsPermanent(this.app));
    const openedAt = Date.now();
    this.titleEl.setText(text.title);
    this.contentEl.createEl("p", { text: text.body });
    const buttons = this.contentEl.createDiv({ cls: "modal-button-container" });
    buttons.createEl("button", { cls: "mod-warning", text: text.button }).addEventListener("click", () => {
      if (Date.now() - openedAt < ARM_MS) return;
      this.confirmed = true;
      this.close();
    });
    const cancel = buttons.createEl("button", { text: "Cancel" });
    cancel.addEventListener("click", () => this.close());
    // A held Enter or Space must land on the harmless button.
    window.setTimeout(() => cancel.focus(), 0);
  }

  onClose() {
    this.done(this.confirmed);
  }
}
