import { Events, Notice, Plugin } from "obsidian";
import { whenLinksResolved, RESOLVE_TIMEOUT_MS } from "./startup";
import { TrashCollectionSettings, TrashCollectionSettingsTab } from "./settings";
import { getCandidates } from "./candidates";
import { TriageModal } from "./TriageModal";
import { TrashCollectionBlock } from "./TrashCollectionBlock";
import { type TrashCollectionApi, API_VERSION } from "./api";
import { migrateSettings } from "./migrate";

const UNREADABLE_MESSAGE =
  "Trash Collection couldn't read its settings file, so it is not saving changes or listing notes. Reload the plugin once the file has synced.";

export default class TrashCollectionPlugin extends Plugin {
  settings!: TrashCollectionSettings;
  api!: TrashCollectionApi;
  /** Fires "settings-changed" for open code blocks. */
  private readonly events = new Events();
  /** False until links are resolved; before that, linked notes look orphaned. */
  private linksReady = false;
  /** data.json exists but could not be read: what is live are defaults. */
  private unreadable = false;
  private settingTab?: TrashCollectionSettingsTab;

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
      name: "Review orphan notes",
      callback: () => void this.openTriage(),
    });

    this.registerMarkdownCodeBlockProcessor("trash-collection", (source, el, ctx) => {
      const block = new TrashCollectionBlock(this.app, () => this.settings, () => this.candidates(), this.events, source, el);
      ctx.addChild(block);
    });

    // Check on startup whether to notify
    whenLinksResolved(
      this.app,
      (ref) => this.registerEvent(ref),
      () => {
        this.linksReady = true;
        this.events.trigger("settings-changed");
        void this.maybeNotify();
      },
      (run) => this.registerInterval(window.setTimeout(run, RESOLVE_TIMEOUT_MS)),
    );
  }

  /** Notes to review; none until links are resolved. */
  candidates() {
    // Without the stored settings the exclusions are unknown, so offer nothing.
    return this.linksReady && !this.unreadable ? getCandidates(this.app, this.settings) : [];
  }

  async openTriage() {
    if (this.unreadable) {
      new Notice(UNREADABLE_MESSAGE);
      return;
    }
    if (!this.linksReady) {
      new Notice("Still indexing links. Try again in a moment.");
      return;
    }
    const candidates = this.candidates();
    if (candidates.length === 0) {
      new Notice("No orphan notes to review.");
      return;
    }
    new TriageModal(this.app, candidates, this.settings).open();
  }

  async maybeNotify() {
    if (!this.settings.notifyEnabled) return;
    const { lastNotified, notifyIntervalDays, orphanAge, orphanAgeUnit } = this.settings;
    const intervalMs = notifyIntervalDays * 86_400_000;
    if (Date.now() - lastNotified < intervalMs) return;

    const candidates = this.candidates();
    if (candidates.length === 0) return;

    this.settings.lastNotified = Date.now();
    await this.saveSettings();

    new Notice(
      `${candidates.length} orphan note${candidates.length === 1 ? "" : "s"} older than ${orphanAge} ${orphanAgeUnit} — tap to review.`,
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
    this.settingTab?.update();
    this.events.trigger("settings-changed");
  }

  async saveSettings() {
    if (this.unreadable) return;
    await this.saveData(this.settings);
    this.events.trigger("settings-changed");
  }
}
