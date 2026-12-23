import { App, ButtonComponent, Modal, Setting, TextComponent } from "obsidian";

export interface PromptField {
  label: string;
  placeholder?: string;
  /** Attach an input suggester. `pick` puts the chosen value in the field. */
  suggest?: (input: HTMLInputElement, pick: (value: string) => void) => { close(): void };
}

/** Asks for one or more short strings. Submits only when all are filled in. */
export class PromptModal extends Modal {
  private readonly values: string[];
  private readonly suggests: { close(): void }[] = [];

  constructor(
    app: App,
    private readonly heading: string,
    private readonly fields: PromptField[],
    private readonly onSubmit: (values: string[]) => void,
  ) {
    super(app);
    this.values = fields.map(() => "");
  }

  onOpen() {
    this.titleEl.setText(this.heading);
    this.fields.forEach((field, i) => {
      new Setting(this.contentEl).setName(field.label).addText((text: TextComponent) => {
        text.setPlaceholder(field.placeholder ?? "").onChange((v) => { this.values[i] = v; });
        if (field.suggest) {
          this.suggests.push(field.suggest(text.inputEl, (v) => {
            text.setValue(v);
            this.values[i] = v;
          }));
        }
        text.inputEl.addEventListener("keydown", (e) => {
          if (e.key === "Enter" && !e.isComposing) this.submit();
        });
      });
    });
    new Setting(this.contentEl).addButton((b: ButtonComponent) =>
      b.setButtonText("Add").setCta().onClick(() => this.submit()));
  }

  onClose() {
    this.suggests.forEach((s) => s.close());
    this.contentEl.empty();
  }

  private submit() {
    const values = this.values.map((v) => v.trim());
    if (values.some((v) => !v)) return;
    this.close();
    this.onSubmit(values);
  }
}
