import type { TFile } from "obsidian";
import type { TrashCollectionSettings } from "./defaults";

const DAY_MS = 86_400_000;

/** Records the user's Keep and takes it back. */
export interface Keeper {
  keep(file: TFile): void;
  unkeep(file: TFile): void;
}

/** True while a kept note should not be offered again. */
export function isSnoozed(settings: TrashCollectionSettings, path: string, now = Date.now()): boolean {
  const keptAt = Object.prototype.hasOwnProperty.call(settings.keptNotes, path) ? settings.keptNotes[path] : undefined;
  return keptAt !== undefined && now - keptAt < settings.keepSnoozeDays * DAY_MS;
}

/** Remembers that the note was kept, dropping entries that have run out. */
export function snooze(settings: TrashCollectionSettings, path: string, now = Date.now()): void {
  const live = Object.entries(settings.keptNotes).filter(([p]) => isSnoozed(settings, p, now));
  settings.keptNotes = Object.fromEntries(settings.keepSnoozeDays > 0 ? [...live, [path, now]] : live);
}

export function unsnooze(settings: TrashCollectionSettings, path: string): void {
  delete settings.keptNotes[path];
}
