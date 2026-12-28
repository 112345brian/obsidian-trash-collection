import { App, ButtonComponent, Modal, TFile } from "obsidian";
import { deletionIsPermanent } from "../actions/trash";

/** A tap or click arriving this soon was meant for what was there before. */
const ARM_MS = 400;

export function confirmText(
  name: string,
  permanent: boolean,
  trashOption?: unknown,
): { title: string; body: string; button: string } {
  if (permanent) {
    return {
      title: `Permanently delete ${name}?`,
      body: 'Your deleted-files setting is "Permanently delete", so this cannot be undone. Attachments are kept.',
      button: "Delete permanently",
    };
  }
  // Obsidian falls back to .trash when the system trash fails, as it can on phones.
  const where = trashOption === "system"
    ? "It goes to your system trash, or the vault's .trash folder if that isn't available."
    : trashOption === "local"
      ? "It goes to the .trash folder in your vault."
      : "It will be handled according to your deleted-files setting.";
  return { title: `Trash ${name}?`, body: `${where} Attachments are kept.`, button: "Trash" };
}

/** The "Deleted files" setting, or undefined when it cannot be read. */
function trashOption(app: App): unknown {
  // Internal API, guarded like `deletionIsPermanent`.
  const vault = app.vault as unknown as { getConfig?: (key: string) => unknown };
  try {
    return vault.getConfig?.("trashOption");
  } catch {
    return undefined;
  }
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
    const text = confirmText(this.file.basename, deletionIsPermanent(this.app), trashOption(this.app));
    const openedAt = Date.now();
    this.modalEl.addClass("tc-confirm");
    this.titleEl.setText(text.title);
    this.contentEl.createEl("p", { text: text.body });
    const buttons = this.contentEl.createDiv({ cls: "modal-button-container" });
    new ButtonComponent(buttons).setButtonText(text.button).setDestructive().onClick(() => {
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
