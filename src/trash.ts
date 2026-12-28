import { App, Notice, TFile } from "obsidian";

/** Whether a note listed earlier may still be trashed. */
export type Recheck = (file: TFile) => "ok" | "no" | "indexing";

/** Says why a listed note was left alone. */
export function noticeNotTrashed(file: TFile, why: "no" | "indexing"): void {
  new Notice(why === "no"
    ? `${file.basename} no longer matches, so it was kept.`
    : "Still indexing links. Try again in a moment.");
}

/** True when "Deleted files" is "Permanently delete", so trashing cannot be undone. */
export function deletionIsPermanent(app: App): boolean {
  // Internal API: when it is missing or breaks, assume the default, which is a trash.
  const vault = app.vault as unknown as { getConfig?: (key: string) => unknown };
  try {
    return vault.getConfig?.("trashOption") === "none";
  } catch {
    return false;
  }
}

/** Moves a note to the trash. False (with a Notice) when it was not moved. */
export async function trashNote(app: App, file: TFile): Promise<boolean> {
  let trashed = false;
  try {
    // Returns nothing before Obsidian 1.15.1, so only `false` means failure.
    const result: unknown = await app.fileManager.trashFile(file);
    trashed = result !== false;
  } catch (error) {
    console.error("Trash Collection: unable to trash note", error);
  }
  if (!trashed) new Notice(`Couldn't trash ${file.basename}. Please try again.`);
  return trashed;
}
