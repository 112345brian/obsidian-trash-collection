import { Events, Notice, Plugin } from "obsidian";
import { whenLinksResolved, RESOLVE_TIMEOUT_MS } from "./startup";
import { TrashCollectionSettings, TrashCollectionSettingsTab } from "./settings";
import { getCandidates } from "./candidates";
import { TriageModal } from "./TriageModal";
import { TrashCollectionBlock } from "./TrashCollectionBlock";
import { type TrashCollectionApi, API_VERSION } from "./api";
import { migrateSettings } from "./migrate";

export default class TrashCollectionPlugin extends Plugin {
  settings!: TrashCollectionSettings;
  api!: TrashCollectionApi;
  /** Fires "settings-changed" for open code blocks. */
  private readonly events = new Events();

  async onload() {
    await this.loadSettings();

    this.api = {
      version: API_VERSION,
      getCandidates: () => getCandidates(this.app, this.settings),
      openTriage: () => this.openTriage(),
    };

    this.addSettingTab(new TrashCollectionSettingsTab(this.app, this));

    this.addRibbonIcon("trash", "Trash collection", () => void this.openTriage());

    this.addCommand({
      id: "open-triage",
      name: "Review orphan notes",
      callback: () => void this.openTriage(),
    });

    this.registerMarkdownCodeBlockProcessor("trash-collection", (source, el, ctx) => {
      const block = new TrashCollectionBlock(this.app, () => this.settings, this.events, source, el);
      ctx.addChild(block);
    });

    // Check on startup whether to notify
    whenLinksResolved(
      this.app,
      (ref) => this.registerEvent(ref),
      () => void this.maybeNotify(),
      (run) => this.registerInterval(window.setTimeout(run, RESOLVE_TIMEOUT_MS)),
    );
  }

  async openTriage() {
    const candidates = getCandidates(this.app, this.settings);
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

    const candidates = getCandidates(this.app, this.settings);
    if (candidates.length === 0) return;

    this.settings.lastNotified = Date.now();
    await this.saveSettings();

    new Notice(
      `${candidates.length} orphan note${candidates.length === 1 ? "" : "s"} older than ${orphanAge} ${orphanAgeUnit} — tap to review.`,
      8000
    ).messageEl.addEventListener("click", () => void this.openTriage());
  }

  async loadSettings() {
    this.settings = migrateSettings(await this.loadData());
  }

  /** data.json changed on disk (vault sync). */
  async onExternalSettingsChange() {
    await this.loadSettings();
    this.events.trigger("settings-changed");
  }

  async saveSettings() {
    await this.saveData(this.settings);
    this.events.trigger("settings-changed");
  }
}
