import type { TrashCollectionSettings } from "./defaults";

/**
 * Points path exclusions at the new path after `oldPath` (a file or folder) was
 * renamed or moved. Returns whether anything changed.
 */
export function renameExclusions(
  settings: TrashCollectionSettings,
  oldPath: string,
  newPath: string,
): boolean {
  // The trailing slash keeps "Keep" from matching "Keep2".
  const inside = `${oldPath}/`;
  const move = (path: string) =>
    path.startsWith(inside) ? `${newPath}/${path.slice(inside.length)}` : path;

  const notes = settings.excludeNotes.map((note) => (note === oldPath ? newPath : move(note)));
  // "/" (notes in no folder) never matches: the vault root cannot be renamed.
  const folders = settings.excludeFolders.flatMap((folder) =>
    // A hand-written entry without a slash also covers siblings, so keep it.
    folder === oldPath ? [folder, `${newPath}/`] : [move(folder)],
  );

  const changed = (before: string[], after: string[]) =>
    before.length !== after.length || before.some((value, i) => value !== after[i]);
  const kept = Object.entries(settings.keptNotes)
    .map(([note, at]): [string, number] => [note === oldPath ? newPath : move(note), at]);
  const keptMoved = kept.some(([note]) => !Object.prototype.hasOwnProperty.call(settings.keptNotes, note));

  if (!keptMoved && !changed(settings.excludeNotes, notes) && !changed(settings.excludeFolders, folders)) return false;
  settings.keptNotes = Object.fromEntries(kept);
  settings.excludeNotes = [...new Set(notes)];
  settings.excludeFolders = [...new Set(folders)];
  return true;
}
