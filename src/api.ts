import type { App, TFile } from "obsidian";

export const PLUGIN_ID = "trash-collection";
export const API_VERSION = 1 as const;

export interface TrashCollectionApi {
  readonly version: typeof API_VERSION;
  /** Empty while Obsidian is indexing or the settings file is unreadable. */
  getCandidates(): TFile[];
  openTriage(): Promise<void>;
}

/**
 * Returns the trash-collection API if the plugin is loaded and version-compatible,
 * otherwise null. Safe to call even if the plugin isn't installed.
 */
export function getTrashCollectionApi(app: App): TrashCollectionApi | null {
  const host = app as unknown as { plugins?: { plugins?: Record<string, { api?: TrashCollectionApi } | undefined> } };
  const api = host.plugins?.plugins?.[PLUGIN_ID]?.api;
  return api?.version === API_VERSION ? api : null;
}
