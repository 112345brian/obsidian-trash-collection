import { App, normalizePath, Notice, PluginSettingTab, Setting, SettingDefinitionItem } from "obsidian";
import { FolderSuggest, NoteSuggest } from "./FileSuggest";
import { confirmAction, PromptModal, type PromptField } from "./PromptModal";
import { ConditionModal, describeRule } from "./ConditionModal";
import { isSnoozed } from "./snooze";
import type TrashCollectionPlugin from "./plugin";
import {
  DEFAULT_SETTINGS,
  type ConditionMode, type FrontmatterCondition, type TrashCollectionSettings,
} from "./defaults";
export * from "./defaults";

const CHANGED_ELSEWHERE =
  "Trash Collection: the settings changed on another device while this was open, so nothing was changed. Try again.";

/** Marks a row the user has to act on. */
const warn = (el: Setting): void => { el.settingEl.addClass("tc-settings-warning"); };

/** Keys of `shortcuts` that a typed alias would read the same as. */
function sameAlias(shortcuts: Record<string, string>, alias: string): string[] {
  const wanted = alias.trim().toLowerCase();
  return Object.keys(shortcuts).filter((k) => k.trim().toLowerCase() === wanted);
}

export class TrashCollectionSettingsTab extends PluginSettingTab {
  private confirm = confirmAction;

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

  /** Saves and rebuilds, for changes that add or remove rows. */
  private async saveAndUpdate(): Promise<void> {
    await this.plugin.saveSettings();
    this.update();
  }

  /** False when `opened` is no longer live: a sync replaced it while a dialog was up. */
  private stillCurrent(opened: TrashCollectionSettings): boolean {
    if (this.plugin.settings === opened) return true;
    new Notice(CHANGED_ELSEWHERE);
    return false;
  }

  async deleteGroup(index: number): Promise<void> {
    const opened = this.plugin.settings;
    const group = opened.conditionGroups[index];
    if (!group) return;
    const count = group.conditions.length;
    if (count > 0) {
      const ok = await this.confirm(this.app, {
        title: `Delete group ${index + 1}?`,
        body: `Its ${count === 1 ? "condition" : `${count} conditions`} will be deleted too. This cannot be undone.`,
        button: "Delete group",
      });
      if (!ok || !this.stillCurrent(opened)) return;
    }
    const at = opened.conditionGroups.indexOf(group);
    if (at < 0) return;
    opened.conditionGroups.splice(at, 1);
    await this.saveAndUpdate();
  }

  /** Opens the dialog for a new condition, or for the one at `index`. */
  private editCondition(groupIndex: number, index?: number): void {
    const opened = this.plugin.settings;
    const group = opened.conditionGroups[groupIndex];
    if (!group) return;
    const existing = index === undefined ? undefined : group.conditions[index];
    new ConditionModal(this.app, (condition) => void this.saveCondition(opened, groupIndex, condition, existing), existing).open();
  }

  async saveCondition(
    opened: TrashCollectionSettings,
    groupIndex: number,
    condition: FrontmatterCondition,
    replaces?: FrontmatterCondition,
  ): Promise<void> {
    if (!this.stillCurrent(opened)) return;
    const conditions = opened.conditionGroups[groupIndex]?.conditions;
    if (!conditions) return;
    const at = replaces ? conditions.indexOf(replaces) : -1;
    if (at >= 0) conditions[at] = condition;
    else conditions.push(condition);
    await this.saveAndUpdate();
  }

  /** Adds a shortcut, asking first when the alias is already taken. */
  async addShortcut(alias: string, target: string): Promise<void> {
    const opened = this.plugin.settings;
    const taken = sameAlias(opened.shortcuts, alias).filter((k) => opened.shortcuts[k] !== target);
    if (taken.length > 0) {
      const ok = await this.confirm(this.app, {
        title: `Replace shortcut "${taken[0]}"?`,
        body: `It now stands for "${opened.shortcuts[taken[0]!]}". It will stand for "${target}".`,
        button: "Replace",
      });
      if (!ok || !this.stillCurrent(opened)) return;
    }
    // Lookup ignores case, so two spellings of one alias would shadow each other.
    for (const key of sameAlias(opened.shortcuts, alias)) delete opened.shortcuts[key];
    opened.shortcuts[alias] = target;
    await this.saveAndUpdate();
  }

  // One block of definitions per condition group: a header (group mode + delete),
  // the group's conditions as a delete-able list, and an "add condition" row scoped
  // to that group. Flattened into the rules page.
  conditionGroupDefinitions(): SettingDefinitionItem[] {
    const groups = this.plugin.settings.conditionGroups;
    if (groups.length === 0) {
      return [{ type: "list" as const, emptyState: "No rules yet. Add a group, then add conditions to it.", items: [] }];
    }

    return groups.flatMap((group, gi): SettingDefinitionItem[] => [
      {
        name: `Group ${gi + 1}`,
        desc: "Select a condition to edit it.",
        render: (el: Setting): void => {
          el.addDropdown((d) => {
            d.addOption("all", "All must match")
              .addOption("any", "Any can match")
              .setValue(group.mode)
              .onChange(async (v) => {
                group.mode = v as ConditionMode;
                await this.saveAndUpdate();
              });
          }).addExtraButton((b) => {
            b.setIcon("trash").setTooltip("Delete group").onClick(() => void this.deleteGroup(gi));
          });
        },
      },
      {
        type: "list" as const,
        emptyState: "No conditions in this group.",
        items: group.conditions.map((c, ci) => ({
          name: describeRule(c),
          action: () => this.editCondition(gi, ci),
        })),
        onDelete: (index: number) => {
          group.conditions.splice(index, 1);
          // Rebuild before the write, so a second delete can't use a stale index.
          this.update();
          void this.plugin.saveSettings();
        },
      },
      { name: "Add condition", action: () => this.editCondition(gi) },
    ]);
  }

  private exclusionDefinitions(): SettingDefinitionItem[] {
    const settings = () => this.plugin.settings;

    /** A list of strings with delete, and an add button that prompts for one. */
    const stringList = (
      heading: string,
      add: string,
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
        void this.saveAndUpdate();
      },
      addItem: {
        name: add,
        action: () => new PromptModal(this.app, add, [field], ([raw]) => {
          const value = normalize(raw!);
          if (values().includes(value)) return;
          values().push(value);
          void this.saveAndUpdate();
        }).open(),
      },
    });

    return [
      stringList("Skipped folders", "Add folder", "None. Notes in a folder listed here are never offered.",
        () => settings().excludeFolders,
        { label: "Folder", placeholder: "Folder path…", suggest: (input, pick) => {
          const suggest = new FolderSuggest(this.app, input);
          suggest.onSelect((folder) => { pick(folder.path); suggest.close(); });
          return suggest;
        } },
        (raw) => {
          const base = normalizePath(raw);
          return base === "/" ? "/" : `${base}/`;
        }),
      stringList("Skipped notes", "Add note", "None. A note listed here is never offered.",
        () => settings().excludeNotes,
        { label: "Note", placeholder: "Note path…", suggest: (input, pick) => {
          const suggest = new NoteSuggest(this.app, input);
          suggest.onSelect((file) => { pick(file.path); suggest.close(); });
          return suggest;
        } }),
      stringList("Skip when a property is true", "Add key",
        "None. Add a property name, such as keep, to skip notes where it is true or yes.",
        () => settings().excludeFrontmatterKeys,
        { label: "Property name", placeholder: "keep" }),
      stringList("Skip when a property contains", "Add value",
        "None. Add text, such as evergreen, to skip notes with any property containing it.",
        () => settings().excludeFrontmatterValues,
        { label: "Text", placeholder: "evergreen" }),
    ];
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    // What is live are defaults, and no edit would be saved.
    if (this.plugin.settingsUnreadable) {
      return [{
        name: "Settings can't be read",
        desc: "The settings file exists but couldn't be read, so settings are hidden and no notes are listed. Reload the plugin once the file has synced.",
        render: warn,
      }];
    }

    const settings = () => this.plugin.settings;
    const s = settings();
    const linking = () => settings().pass2Enabled;
    const byProperty = () => linking() && settings().pass2Action.type === "add-frontmatter";
    const kept = Object.keys(s.keptNotes).filter((path) => isSnoozed(s, path)).length;

    return [
      { type: "group", heading: "What to review", items: [
        { name: "Notes nothing links to", desc: "Offer notes that no other note links to.",
          control: { type: "toggle", key: "checkOrphan" } },
        { name: "Only if they also link to nothing",
          desc: "Leave out notes that link to another note. Links named in your property rules don't count.",
          visible: () => settings().checkOrphan,
          control: { type: "toggle", key: "orphanRequiresNoOutgoing" } },
        { name: "Minimum age", desc: "Only offer notes older than this.",
          control: { type: "number", key: "orphanAge", min: 0, defaultValue: DEFAULT_SETTINGS.orphanAge } },
        { name: "Age unit",
          control: { type: "dropdown", key: "orphanAgeUnit", options: { minutes: "Minutes", hours: "Hours", days: "Days" } } },
        { name: "Measure age from",
          control: { type: "dropdown", key: "ageField",
            options: { ctime: "Date created", mtime: "Date last changed", frontmatter: "A date property" } } },
        { name: "Date property", desc: "The property holding the date. Notes without it use the date created.",
          visible: () => settings().ageField === "frontmatter",
          control: { type: "text", key: "ageFrontmatterKey", placeholder: "created" } },
      ] },

      { type: "group", heading: "Review", items: [
        { name: "Link kept notes",
          desc: "After the review, go through the notes you kept and link each one to another note.",
          control: { type: "toggle", key: "pass2Enabled" } },
        { name: "How to link", visible: linking,
          control: { type: "dropdown", key: "pass2Action.type",
            options: { "replace-link": "Replace a link in the note", "add-frontmatter": "Set a property" } } },
        { name: "Link to replace",
          desc: "The link to swap for the note you choose, such as [[Inbox]]. When setting a property, it is replaced in list values.",
          visible: linking,
          control: { type: "text", key: "pass2Action.findLink", placeholder: "[[Inbox]]" } },
        { name: "Link to replace is required", desc: "Until it is filled in, linking changes nothing.",
          visible: () => linking() && settings().pass2Action.type === "replace-link" && !settings().pass2Action.findLink.trim(),
          render: warn },
        { name: "Property to set", desc: 'The property that gets the link, such as "parent".',
          visible: byProperty,
          control: { type: "text", key: "pass2Action.frontmatterKey", placeholder: "parent" } },
        { name: "Property to set is required", desc: "Until it is filled in, linking changes nothing.",
          visible: () => byProperty() && !settings().pass2Action.frontmatterKey.trim(),
          render: warn },
        { type: "page", name: "Shortcuts", desc: 'Short names for notes you link to often, such as "ref" for "Reference".',
          visible: linking,
          items: [{
            type: "list",
            emptyState: "No shortcuts.",
            items: Object.entries(s.shortcuts).map(([alias, target]) => ({ name: alias, desc: `→ ${target}` })),
            onDelete: (index) => {
              const alias = Object.keys(settings().shortcuts)[index];
              if (alias) delete settings().shortcuts[alias];
              void this.saveAndUpdate();
            },
            addItem: {
              name: "Add shortcut",
              action: () => new PromptModal(this.app, "Add shortcut",
                [
                  { label: "Shortcut", placeholder: "ref" },
                  { label: "Note", placeholder: "Note name…", suggest: (input, pick) => {
                    const suggest = new NoteSuggest(this.app, input);
                    suggest.onSelect((file) => { pick(this.app.metadataCache.fileToLinktext(file, "")); suggest.close(); });
                    return suggest;
                  } },
                ],
                ([alias, target]) => void this.addShortcut(alias!, target!),
                { validate: ([alias]) => alias === "__proto__" ? "Choose another shortcut." : null },
              ).open(),
            },
          }] },
        { name: "Days before a kept note returns",
          desc: "Reviews skip a note you keep for this long. 0 = offer it again next time.",
          control: { type: "number", key: "keepSnoozeDays", min: 0, defaultValue: DEFAULT_SETTINGS.keepSnoozeDays } },
        { name: "Kept notes being skipped",
          desc: `${kept === 0 ? "None" : kept === 1 ? "1 note" : `${kept} notes`}. Clearing lets reviews offer them again.`,
          render: (el: Setting): void => {
            el.addButton((b) => {
              b.setButtonText("Clear").setDisabled(kept === 0).onClick(async () => {
                settings().keptNotes = {};
                await this.saveAndUpdate();
              });
            });
          } },
      ] },

      { type: "group", heading: "Notifications", items: [
        { name: "Notify when Obsidian starts", desc: "Show a notice when there are notes to review.",
          control: { type: "toggle", key: "notifyEnabled" } },
        { name: "Days between notices", desc: "0 = every time Obsidian starts.",
          visible: () => settings().notifyEnabled,
          control: { type: "number", key: "notifyIntervalDays", min: 0, defaultValue: DEFAULT_SETTINGS.notifyIntervalDays } },
      ] },

      { type: "group", heading: "List inside a note", items: [
        { name: "Notes shown in the list",
          desc: 'Add a ```trash-collection code block to any note to list notes to review there. 0 = show all. A line such as "maxItems: 3" inside the block overrides this.',
          control: { type: "number", key: "blockMaxItems", min: 0, defaultValue: DEFAULT_SETTINGS.blockMaxItems } },
      ] },

      { type: "page", name: "Property rules", desc: "Also offer notes based on their properties (frontmatter).",
        items: [
          { name: "Combine groups",
            desc: '"Any" offers a note that matches one group, or that nothing links to. "All" requires every group, and no links if that option is on.',
            control: { type: "dropdown", key: "conditionMode", options: { any: "Any", all: "All" } } },
          ...this.conditionGroupDefinitions(),
          { name: "Add group", action: () => {
            this.plugin.settings.conditionGroups.push({ mode: "all", conditions: [] });
            void this.saveAndUpdate();
          } },
        ] },

      { type: "page", name: "Exclusions", desc: "Folders, notes and properties that are never offered.",
        items: this.exclusionDefinitions() },
    ];
  }
}
