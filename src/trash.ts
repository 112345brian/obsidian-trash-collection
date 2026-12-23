import { App, Notice, TFile } from "obsidian";

/** Moves a note to the trash. False (with a Notice) when it was not moved. */
export async function trashNote(app: App, file: TFile): Promise<boolean> {
  let trashed = false;
  try {
    trashed = await app.fileManager.trashFile(file);
  } catch (error) {
    console.error("Trash Collection: unable to trash note", error);
  }
  if (!trashed) new Notice(`Couldn't trash ${file.basename}. Please try again.`);
  return trashed;
}
