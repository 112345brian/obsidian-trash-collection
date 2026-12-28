import { Events, Notice, Plugin, type TAbstractFile, type TFile } from "obsidian";
import { type TrashCollectionApi, API_VERSION } from "./api";
import { getCandidates } from "./detection/candidates";
import { canDetectIndexing, isIndexingComplete, whenIndexingAgainComplete, whenLinksResolved } from "./detection/startup";
import { WidgetHosts } from "./detection/widgetHosts";
import type { TrashCollectionSettings } from "./settings/defaults";
import { renameExclusions } from "./settings/exclusions";
import { migrateSettings } from "./settings/migrate";
import { snooze, unsnooze, type Keeper } from "./settings/snooze";
import { TrashCollectionSettingsTab } from "./ui/SettingsTab";
import { TrashCollectionBlock } from "./ui/TrashCollectionBlock";
import { TriageModal } from "./ui/TriageModal";

const UNREADABLE_MESSAGE =
  "Trash Collection couldn't read its settings file, so it is not saving changes or listing notes. Reload the plugin once the file has synced.";
const NOT_SAVED_MESSAGE =
  "Trash Collection: this change was not saved, because the settings file couldn't be read. Reload the plugin once the file has synced, then make it again.";
const INDEXING_UNKNOWN_MESSAGE =
  "Trash Collection can't tell whether indexing has finished on this version of Obsidian, so it is not listing notes.";
/** A text field saves on every keystroke; don't stack a notice for each. */
const NOT_SAVED_QUIET_MS = 8000;

export default class TrashCollectionPlugin extends Plugin {
  settings!: TrashCollectionSettings;
  api!: TrashCollectionApi;
  /** Fires "settings-changed" for open code blocks. */
  private readonly events = new Events();
  /** data.json exists but could not be read: what is live are defaults. */
  private unreadable = false;
  private settingTab?: TrashCollectionSettingsTab;
  private awaitingIndex = false;
  private lastNotSavedNotice?: number;
  /** Renames seen while the settings were unreadable, to apply once they arrive. */
  private missedRenames?: [string, string][];
  private saving?: Promise<void>;
  private readonly keeper: Keeper = {
    keep: (file) => { snooze(this.settings, file.path); void this.saveSettings(); },
    unkeep: (file) => { unsnooze(this.settings, file.path); void this.saveSettings(); },
  };

  async onload() {
    await this.loadSettings();

    this.api = {
      version: API_VERSION,
      getCandidates: () => this.candidates(),
      openTriage: () => this.openTriage(),
    };

    this.settingTab = new TrashCollectionSettingsTab(this.app, this);
    this.addSettingTab(this.settingTab);

    this.addRibbonIcon("trash", "Trash collection", () => void this.openTriage());

    this.addCommand({
      id: "open-triage",
      name: "Review stale notes",
      callback: () => void this.openTriage(),
    });

    this.registerMarkdownCodeBlockProcessor("trash-collection", (source, el, ctx) => {
      const block = new TrashCollectionBlock(this.app, () => this.settings, () => this.candidates(), (file) => this.recheck(file), this.keeper, () => this.emptyMessage(), this.events, source, el);
      ctx.addChild(block);
    });

    this.registerEvent(this.app.vault.on("rename", (file: TAbstractFile, oldPath: string) => this.handleRename(oldPath, file.path)));

    // Check on startup whether to notify
    whenLinksResolved(
      this.app,
      (ref) => this.registerEvent(ref),
      () => {
        this.events.trigger("settings-changed");
        void this.maybeNotify();
      },
    );
  }

  /** Notes to review; none while Obsidian is indexing. */
  candidates() {
    // Without the stored settings the exclusions are unknown, so offer nothing.
    if (this.unreadable) return [];
    // Checked on every call: a large sync can make links unready again.
    if (!isIndexingComplete(this.app)) {
      this.refreshWhenIndexed();
      return [];
    }
    return getCandidates(this.app, this.settings).filter((file) => this.hosts.state(file) === "clear");
  }

  private widgetHosts?: WidgetHosts;
  private get hosts() {
    return this.widgetHosts ??= new WidgetHosts(this.app, () => this.events.trigger("settings-changed"));
  }

  /** Reads the notes that might hold the widget, so the list is complete. */
  private async readWidgetHosts() {
    this.candidates();
    await this.hosts.settle();
  }

  /** True when the settings file exists but could not be read. */
  get settingsUnreadable(): boolean {
    return this.unreadable;
  }

  /** Why there is nothing to review. */
  emptyMessage(): string {
    if (this.unreadable) return "Trash Collection can't read its settings, so no notes are listed.";
    if (!isIndexingComplete(this.app)) {
      return canDetectIndexing(this.app) ? "Still indexing links…" : INDEXING_UNKNOWN_MESSAGE;
    }
    return "Nothing to review. New, excluded and recently kept notes are skipped.";
  }

  /** Whether a note listed earlier still qualifies. */
  recheck(file: TFile): "ok" | "no" | "indexing" {
    if (!this.unreadable && !isIndexingComplete(this.app)) return "indexing";
    if (this.candidates().includes(file)) return "ok";
    // Edited since it was listed, and not read again yet.
    return this.hosts.state(file) === "unknown" ? "indexing" : "no";
  }

  /** Open views got an empty list; have them ask again. */
  private refreshWhenIndexed() {
    if (this.awaitingIndex) return;
    this.awaitingIndex = whenIndexingAgainComplete(this.app, () => {
      this.awaitingIndex = false;
      this.events.trigger("settings-changed");
    });
  }

  /** Exclusions are stored as paths, so they have to follow renames and moves. */
  private async handleRename(oldPath: string, newPath: string) {
    if (this.unreadable) {
      (this.missedRenames ??= []).push([oldPath, newPath]);
      return;
    }
    if (!renameExclusions(this.settings, oldPath, newPath)) return;
    this.settingTab?.update();
    await this.saveSettings();
  }

  async openTriage() {
    if (this.unreadable) {
      new Notice(UNREADABLE_MESSAGE);
      return;
    }
    if (!isIndexingComplete(this.app)) {
      new Notice(canDetectIndexing(this.app) ? "Still indexing links. Try again in a moment." : INDEXING_UNKNOWN_MESSAGE);
      return;
    }
    await this.readWidgetHosts();
    const candidates = this.candidates();
    if (candidates.length === 0) {
      new Notice(this.emptyMessage());
      return;
    }
    new TriageModal(this.app, candidates, this.settings, (file) => this.recheck(file), "pass1", this.keeper).open();
  }

  async maybeNotify() {
    if (!this.settings.notifyEnabled) return;
    const { lastNotified, notifyIntervalDays, orphanAge, orphanAgeUnit } = this.settings;
    const intervalMs = notifyIntervalDays * 86_400_000;
    if (Date.now() - lastNotified < intervalMs) return;

    await this.readWidgetHosts();
    const candidates = this.candidates();
    if (candidates.length === 0) return;

    this.settings.lastNotified = Date.now();
    await this.saveSettings();

    new Notice(
      `${candidates.length} note${candidates.length === 1 ? "" : "s"} older than ${orphanAge} ${orphanAge === 1 ? orphanAgeUnit.slice(0, -1) : orphanAgeUnit} to review. Tap here.`,
      8000
    ).messageEl.addEventListener("click", () => void this.openTriage());
  }

  async loadSettings() {
    const data: unknown = await this.loadData().catch(() => undefined);
    const readable = typeof data === "object" && data !== null;
    // Nothing read is normal on a first run, but not when the file is there.
    this.unreadable = !readable && (await this.app.vault.adapter.exists(`${this.manifest.dir}/data.json`));
    if (this.unreadable) new Notice(UNREADABLE_MESSAGE);
    this.settings = migrateSettings(readable ? data : null);
  }

  /** data.json changed on disk (vault sync). */
  async onExternalSettingsChange() {
    // A half-synced file reads as nothing; defaults would drop the exclusions.
    const data: unknown = await this.loadData().catch(() => undefined);
    if (typeof data !== "object" || data === null) return;
    this.settings = migrateSettings(data);
    this.unreadable = false;
    let renamed = false;
    for (const [oldPath, newPath] of this.missedRenames?.splice(0) ?? []) {
      renamed = renameExclusions(this.settings, oldPath, newPath) || renamed;
    }
    this.settingTab?.update();
    if (renamed) await this.saveSettings();
    else this.events.trigger("settings-changed");
  }

  async saveSettings() {
    if (this.unreadable) {
      if (Date.now() - (this.lastNotSavedNotice ?? 0) >= NOT_SAVED_QUIET_MS) {
        this.lastNotSavedNotice = Date.now();
        new Notice(NOT_SAVED_MESSAGE);
      }
      return;
    }
    // One write at a time, so an older one cannot land after a newer one.
    const write = () => this.saveData(this.settings);
    this.saving = (this.saving ?? Promise.resolve()).then(write, write);
    await this.saving;
    this.events.trigger("settings-changed");
  }
}
