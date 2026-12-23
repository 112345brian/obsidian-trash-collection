import { App, normalizePath, PluginSettingTab, Setting, SettingDefinitionItem } from "obsidian";
import { FolderSuggest, NoteSuggest } from "./FileSuggest";
import { PromptModal, type PromptField } from "./PromptModal";
import type TrashCollectionPlugin from "./plugin";
import {
  DEFAULT_SETTINGS, VALUELESS_OPS,
  type ConditionMode, type FrontmatterOp,
} from "./defaults";
export * from "./defaults";

const OP_LABELS: Record<FrontmatterOp, string> = {
  "contains": "contains",
  "not-contains": "doesn't contain",
  "equals": "equals",
  "not-equals": "doesn't equal",
  "is-set": "is filled in",
  "is-empty": "is empty",
};

export class TrashCollectionSettingsTab extends PluginSettingTab {
  constructor(app: App, private plugin: TrashCollectionPlugin) {
    super(app, plugin);
  }

  getControlValue(key: string): unknown {
    const [head, sub] = key.split(".") as [string, string | undefined];
    const value = (this.plugin.settings as unknown as Record<string, unknown>)[head];
    return sub ? (value as Record<string, unknown>)[sub] : value;
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    const [head, sub] = key.split(".") as [string, string | undefined];
    const settings = this.plugin.settings as unknown as Record<string, unknown>;
    if (typeof value === "string") value = value.trim();
    if (head === "ageFrontmatterKey" && !value) value = DEFAULT_SETTINGS.ageFrontmatterKey;
    if (sub) (settings[head] as Record<string, unknown>)[sub] = value;
    else settings[head] = value;
    await this.plugin.saveSettings();
    // Re-evaluate `visible` without rebuilding, which would drop input focus.
    this.refreshDomState();
  }

  // One block of definitions per condition group: a header (group mode + delete),
  // the group's conditions as a delete-able list, and an "add condition" row scoped
  // to that group. Flattened into the main definitions list.
  conditionGroupDefinitions(): SettingDefinitionItem[] {
    const groups = this.plugin.settings.conditionGroups;
    if (groups.length === 0) {
      return [{ type: "list" as const, emptyState: "No condition groups. Add one to flag notes by frontmatter.", items: [] }];
    }

    return groups.flatMap((group, gi): SettingDefinitionItem[] => [
      {
        name: `Group ${gi + 1}`,
        desc: group.mode === "all" ? "Match all conditions in this group (AND)." : "Match any condition in this group (OR).",
        render: (el: Setting): void => {
          el.addDropdown((d) => {
            d.addOption("all", "Match all (AND)")
              .addOption("any", "Match any (OR)")
              .setValue(group.mode)
              .onChange(async (v) => {
                group.mode = v as ConditionMode;
                await this.plugin.saveSettings();
                this.update();
              });
          }).addExtraButton((b) => {
            b.setIcon("trash").setTooltip("Delete group").onClick(async () => {
              this.plugin.settings.conditionGroups.splice(gi, 1);
              await this.plugin.saveSettings();
              this.update();
            });
          });
        },
      },
      {
        type: "list" as const,
        emptyState: "No conditions in this group.",
        items: group.conditions.map((c) => ({
          name: VALUELESS_OPS.includes(c.op)
            ? `${c.field}  ${OP_LABELS[c.op]}`
            : `${c.field}  ${OP_LABELS[c.op]}  ${c.value}`,
        })),
        onDelete: (index: number) => {
          group.conditions.splice(index, 1);
          this.update();
          void this.plugin.saveSettings();
        },
      },
      {
        name: "Add condition",
        render: (el: Setting): void => {
          let field = "any";
          let op: FrontmatterOp = "contains";
          let value = "";
          el.addText((t) => {
            t.setPlaceholder('field (or "any")').setValue("any")
              .onChange((v) => { field = v.trim() || "any"; });
          }).addDropdown((d) => {
            for (const o of Object.keys(OP_LABELS) as FrontmatterOp[]) d.addOption(o, OP_LABELS[o]);
            d.onChange((v) => { op = v as FrontmatterOp; });
          }).addText((t) => {
            t.setPlaceholder("[[Unique Notes]]").onChange((v) => { value = v.trim(); });
          }).addButton((b) => {
            b.setIcon("plus").onClick(async () => {
              // Presence operators need no value; everything else does.
              if (!VALUELESS_OPS.includes(op) && !value) return;
              group.conditions.push({ field, op, value: VALUELESS_OPS.includes(op) ? "" : value });
              await this.plugin.saveSettings();
              this.update();
            });
          });
        },
      },
    ]);
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    const settings = () => this.plugin.settings;
    const s = settings();
    const pass2 = () => settings().pass2Enabled;
    const saveAndUpdate = async () => {
      await this.plugin.saveSettings();
      this.update();
    };

    /** A list of strings with delete, and an add button that prompts for one. */
    const stringList = (
      heading: string,
      emptyState: string,
      values: () => string[],
      field: PromptField,
      normalize: (value: string) => string = (v) => v,
    ): SettingDefinitionItem => ({
      type: "list",
      heading,
      emptyState,
      items: values().map((name) => ({ name })),
      onDelete: (index) => {
        values().splice(index, 1);
        void saveAndUpdate();
      },
      addItem: {
        name: `Add to "${heading.toLowerCase()}"`,
        action: () => new PromptModal(this.app, heading, [field], ([raw]) => {
          const value = normalize(raw!);
          if (values().includes(value)) return;
          values().push(value);
          void saveAndUpdate();
        }).open(),
      },
    });

    return [
      { type: "group", heading: "Detection", items: [
        { name: "Age field", desc: "Which date to use when checking if a note is old enough.",
          control: { type: "dropdown", key: "ageField",
            options: { ctime: "File created (built-in)", mtime: "File modified (built-in)", frontmatter: "Frontmatter key →" } } },
        { name: "Frontmatter date key", desc: "The frontmatter key to read the date from (e.g. date-created).",
          visible: () => settings().ageField === "frontmatter",
          control: { type: "text", key: "ageFrontmatterKey" } },
        { name: "Age threshold", desc: "Only include notes older than this amount.",
          control: { type: "number", key: "orphanAge", min: 0, defaultValue: DEFAULT_SETTINGS.orphanAge } },
        { name: "Age unit",
          control: { type: "dropdown", key: "orphanAgeUnit", options: { minutes: "Minutes", hours: "Hours", days: "Days" } } },
        { name: "Combine groups",
          desc: '"Any" flags a note matching at least one group or the orphan check (OR). "All" requires every group and the orphan check (AND).',
          control: { type: "dropdown", key: "conditionMode", options: { any: "Any group (OR)", all: "All groups (AND)" } } },
        { name: "Orphan check", desc: "Flag notes with no incoming links.",
          control: { type: "toggle", key: "checkOrphan" } },
        { name: "Strict orphan", desc: "Also require no outgoing links (ignoring placeholder link targets from the conditions).",
          visible: () => settings().checkOrphan,
          control: { type: "toggle", key: "orphanRequiresNoOutgoing" } },
      ] },

      { type: "page", name: "Frontmatter conditions",
        desc: 'Flag notes by frontmatter rules, in groups. Use "any" as the field to match any key.',
        items: [
          ...this.conditionGroupDefinitions(),
          { name: "Add group", action: () => {
            this.plugin.settings.conditionGroups.push({ mode: "all", conditions: [] });
            void saveAndUpdate();
          } },
        ] },

      stringList("Excluded folders", "No folders excluded.", () => settings().excludeFolders,
        { label: "Folder", placeholder: "Folder path…", suggest: (input, pick) => {
          const suggest = new FolderSuggest(this.app, input);
          suggest.onSelect((folder) => { pick(folder.path); suggest.close(); });
          return suggest;
        } },
        (raw) => {
          const base = normalizePath(raw);
          return base === "/" ? "/" : `${base}/`;
        }),
      stringList("Excluded notes", "No notes excluded.", () => settings().excludeNotes,
        { label: "Note", placeholder: "Note path…", suggest: (input, pick) => {
          const suggest = new NoteSuggest(this.app, input);
          suggest.onSelect((file) => { pick(file.path); suggest.close(); });
          return suggest;
        } }),
      stringList("Excluded frontmatter keys (skipped when true)", "No keys.", () => settings().excludeFrontmatterKeys,
        { label: "Key", placeholder: "permanent" }),
      stringList("Excluded frontmatter values (skipped when contained)", "No values.", () => settings().excludeFrontmatterValues,
        { label: "Value", placeholder: "[[Home]]" }),

      { type: "group", heading: "Startup notification", items: [
        { name: "Show notification on launch",
          desc: "Pop up a notice when there are notes to review. Disable if you prefer the code block widget.",
          control: { type: "toggle", key: "notifyEnabled" } },
        { name: "Notify at most every (days)", desc: "0 = notify every launch.",
          visible: () => settings().notifyEnabled,
          control: { type: "number", key: "notifyIntervalDays", min: 0, defaultValue: DEFAULT_SETTINGS.notifyIntervalDays } },
      ] },

      { type: "group", heading: "Widget", items: [
        { name: "Max items shown",
          desc: 'How many notes to list in the code block widget. 0 = show all. Override per block with "maxItems: 3" in the block body.',
          control: { type: "number", key: "blockMaxItems", min: 0, defaultValue: DEFAULT_SETTINGS.blockMaxItems } },
      ] },

      { type: "group", heading: "Review mode", items: [
        { name: "Two-pass review",
          desc: "Pass 1: swipe to trash or keep. Pass 2: categorize kept notes by linking them.",
          control: { type: "toggle", key: "pass2Enabled" } },
        { name: "Action", desc: "What to do with the chosen note for each kept file.", visible: pass2,
          control: { type: "dropdown", key: "pass2Action.type",
            options: { "replace-link": "Replace a link in the note body", "add-frontmatter": "Set a frontmatter key" } } },
        { name: "Link to replace", desc: "Wikilink placeholder to swap out, e.g. [[Unique Notes]]",
          visible: () => pass2() && settings().pass2Action.type === "replace-link",
          control: { type: "text", key: "pass2Action.findLink" } },
        { name: "Frontmatter key", desc: 'Key to set to the chosen wikilink, e.g. "up".',
          visible: () => pass2() && settings().pass2Action.type === "add-frontmatter",
          control: { type: "text", key: "pass2Action.frontmatterKey" } },
        { type: "page", name: "Shortcuts", desc: 'Short aliases for note names in pass 2, e.g. "ref" → "Reference".',
          visible: pass2,
          items: [{
            type: "list",
            emptyState: "No shortcuts.",
            items: Object.entries(s.shortcuts).map(([alias, target]) => ({ name: alias, desc: `→ ${target}` })),
            onDelete: (index) => {
              const alias = Object.keys(settings().shortcuts)[index];
              if (alias) delete settings().shortcuts[alias];
              void saveAndUpdate();
            },
            addItem: {
              name: "Add shortcut",
              action: () => new PromptModal(this.app, "Add shortcut",
                [{ label: "Alias" }, { label: "Note name" }],
                ([alias, target]) => {
                  settings().shortcuts[alias!] = target!;
                  void saveAndUpdate();
                }).open(),
            },
          }] },
      ] },
    ];
  }
}
