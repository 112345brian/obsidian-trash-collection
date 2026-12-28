import { App, ButtonComponent, Modal, Setting, TextComponent } from "obsidian";

export interface PromptField {
  label: string;
  placeholder?: string;
  /** Attach an input suggester. `pick` puts the chosen value in the field. */
  suggest?: (input: HTMLInputElement, pick: (value: string) => void) => { close(): void };
}

export interface PromptOptions {
  /** A message to show instead of submitting, or null to accept the trimmed values. */
  validate?: (values: string[]) => string | null;
}

/** Why these values cannot be submitted, or null. */
export function promptError(fields: PromptField[], values: string[], options: PromptOptions = {}): string | null {
  const blank = values.findIndex((v) => !v);
  if (blank >= 0) return `Fill in "${fields[blank]?.label ?? "this field"}".`;
  return options.validate?.(values) ?? null;
}

/** Asks for one or more short strings. Submits only when all are filled in. */
export class PromptModal extends Modal {
  private readonly values: string[];
  private readonly suggests: { close(): void }[] = [];
  private errorEl?: HTMLElement;

  constructor(
    app: App,
    private readonly heading: string,
    private readonly fields: PromptField[],
    private readonly onSubmit: (values: string[]) => void,
    private readonly options: PromptOptions = {},
  ) {
    super(app);
    this.values = fields.map(() => "");
  }

  onOpen() {
    this.titleEl.setText(this.heading);
    this.fields.forEach((field, i) => {
      new Setting(this.contentEl).setName(field.label).addText((text: TextComponent) => {
        text.setPlaceholder(field.placeholder ?? "").onChange((v) => {
          this.values[i] = v;
          this.showError(null);
        });
        if (field.suggest) {
          this.suggests.push(field.suggest(text.inputEl, (v) => {
            text.setValue(v);
            this.values[i] = v;
            this.showError(null);
          }));
        }
        text.inputEl.addEventListener("keydown", (e) => {
          // defaultPrevented: a suggester used this Enter to pick a value.
          if (e.key === "Enter" && !e.isComposing && !e.defaultPrevented) this.submit();
        });
        if (i === 0) window.setTimeout(() => text.inputEl.focus(), 0);
      });
    });
    this.errorEl = this.contentEl.createDiv({ cls: "tc-settings-error", attr: { role: "alert" } });
    new Setting(this.contentEl)
      .addButton((b: ButtonComponent) => b.setButtonText("Cancel").onClick(() => this.close()))
      .addButton((b: ButtonComponent) => b.setButtonText("Add").setCta().onClick(() => this.submit()));
  }

  onClose() {
    this.suggests.forEach((s) => s.close());
    this.contentEl.empty();
  }

  private showError(message: string | null) {
    this.errorEl?.setText(message ?? "");
  }

  private submit() {
    const values = this.values.map((v) => v.trim());
    const error = promptError(this.fields, values, this.options);
    if (error !== null) {
      this.showError(error);
      return;
    }
    this.close();
    this.onSubmit(values);
  }
}

export interface ActionText {
  title: string;
  body: string;
  button: string;
}

/** Asks before something that cannot be undone. Resolves false when dismissed. */
export function confirmAction(app: App, text: ActionText): Promise<boolean> {
  return new Promise((resolve) => new ConfirmActionModal(app, text, resolve).open());
}

class ConfirmActionModal extends Modal {
  private confirmed = false;

  constructor(app: App, private readonly text: ActionText, private readonly done: (confirmed: boolean) => void) {
    super(app);
  }

  onOpen() {
    this.titleEl.setText(this.text.title);
    this.contentEl.createEl("p", { text: this.text.body });
    const buttons = this.contentEl.createDiv({ cls: "modal-button-container" });
    buttons.createEl("button", { cls: "mod-warning", text: this.text.button }).addEventListener("click", () => {
      this.confirmed = true;
      this.close();
    });
    const cancel = buttons.createEl("button", { text: "Cancel" });
    cancel.addEventListener("click", () => this.close());
    // A held Enter must land on the harmless button.
    window.setTimeout(() => cancel.focus(), 0);
  }

  onClose() {
    this.done(this.confirmed);
  }
}
