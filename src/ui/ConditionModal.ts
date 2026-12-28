import { App, Modal, Setting } from "obsidian";
import { OP_LABELS, VALUELESS_OPS, type FrontmatterCondition, type FrontmatterOp } from "../settings/defaults";

/** The condition the three fields describe, or why they don't describe one yet. */
export function buildCondition(field: string, op: FrontmatterOp, value: string): FrontmatterCondition | string {
  const valueless = VALUELESS_OPS.includes(op);
  if (!valueless && !value.trim()) return "Enter a value to compare with.";
  return { field: field.trim() || "any", op, value: valueless ? "" : value.trim() };
}

export function describeRule(c: FrontmatterCondition): string {
  const field = c.field === "any" ? "Any property" : c.field;
  return `${field} ${OP_LABELS[c.op] ?? c.op}${VALUELESS_OPS.includes(c.op) ? "" : ` ${c.value}`}`;
}

/** Adds a condition, or edits `existing`. */
export class ConditionModal extends Modal {
  private field: string;
  private op: FrontmatterOp;
  private value: string;

  constructor(
    app: App,
    private readonly onSubmit: (condition: FrontmatterCondition) => void,
    private readonly existing?: FrontmatterCondition,
  ) {
    super(app);
    this.field = existing && existing.field !== "any" ? existing.field : "";
    this.op = existing && existing.op in OP_LABELS ? existing.op : "contains";
    this.value = existing?.value ?? "";
  }

  onOpen() {
    this.titleEl.setText(this.existing ? "Edit condition" : "Add condition");
    let error: HTMLElement | undefined;
    let valueRow: Setting | undefined;
    const changed = () => {
      error?.setText("");
      valueRow?.settingEl.toggle(!VALUELESS_OPS.includes(this.op));
    };
    const submit = () => {
      const result = buildCondition(this.field, this.op, this.value);
      if (typeof result === "string") {
        error?.setText(result);
        return;
      }
      this.close();
      this.onSubmit(result);
    };
    const onEnter = (e: KeyboardEvent) => {
      if (e.key === "Enter" && !e.isComposing) submit();
    };

    new Setting(this.contentEl)
      .setName("Property")
      .setDesc("Leave empty to check any property.")
      .addText((t) => {
        t.setPlaceholder("status").setValue(this.field).onChange((v) => { this.field = v; changed(); });
        t.inputEl.addEventListener("keydown", onEnter);
        window.setTimeout(() => t.inputEl.focus(), 0);
      });
    new Setting(this.contentEl).setName("Condition").addDropdown((d) => {
      for (const op of Object.keys(OP_LABELS) as FrontmatterOp[]) d.addOption(op, OP_LABELS[op]);
      d.setValue(this.op).onChange((v) => { this.op = v as FrontmatterOp; changed(); });
    });
    valueRow = new Setting(this.contentEl).setName("Value").addText((t) => {
      t.setPlaceholder("draft").setValue(this.value).onChange((v) => { this.value = v; changed(); });
      t.inputEl.addEventListener("keydown", onEnter);
    });
    error = this.contentEl.createDiv({ cls: "tc-settings-error", attr: { role: "alert" } });
    new Setting(this.contentEl)
      .addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()))
      .addButton((b) => b.setButtonText(this.existing ? "Save" : "Add").setCta().onClick(submit));
    changed();
  }

  onClose() {
    this.contentEl.empty();
  }
}
