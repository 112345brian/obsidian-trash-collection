import type { App, TFile } from "obsidian";

/** A vault with the given "Deleted files" setting, logging what gets trashed. */
export const appWith = (trashOption: unknown, calls: string[] = [], files = new Map<string, unknown>()) => ({
  vault: {
    getConfig: (key: string) => (key === "trashOption" ? trashOption : undefined),
    getAbstractFileByPath: (path: string) => files.get(path) ?? null,
  },
  fileManager: { trashFile: (f: TFile) => { calls.push(`trash ${f.basename}`); return Promise.resolve(true); } },
}) as unknown as App;

export const note = (name: string) => ({ basename: name, path: `${name}.md` }) as TFile;
