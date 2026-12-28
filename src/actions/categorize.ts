import { App, Notice, TFile, getFrontMatterInfo, parseYaml } from "obsidian";
import type { TrashCollectionSettings } from "../settings/defaults";
import { isList, mergeListValue, placeholderLinks, updateFrontmatterField } from "./frontmatter";

/** The property's name as the note spells it: Obsidian ignores case. */
function matchingKey(fm: Record<string, unknown> | undefined, name: string): string {
  const keys = Object.keys(fm ?? {});
  return keys.find((k) => k === name) ?? keys.find((k) => k.toLowerCase() === name.toLowerCase()) ?? name;
}

/** False (with a Notice) when there was nothing to change. */
export async function applyPass2Action(
  app: App,
  settings: TrashCollectionSettings,
  file: TFile,
  wikilink: string,
  showProblem: (message: string) => void,
): Promise<boolean> {
  const { pass2Action } = settings;

  const replacing = pass2Action.type === "replace-link";
  // A blank setting would change nothing, or replace every run of spaces.
  if ((replacing ? pass2Action.findLink : pass2Action.frontmatterKey)?.trim() === "") {
    new Notice("Linking isn't set up in the Trash Collection settings; nothing was changed.");
    return false;
  }
  if (!replacing) {
    return applyFrontmatterAction(app, settings, file, wikilink, showProblem);
  }
  let found = false;
  await app.vault.process(file, (content) => {
    found = content.includes(pass2Action.findLink);
    return content.split(pass2Action.findLink).join(wikilink);
  });
  if (!found) {
    const message = `${pass2Action.findLink} is not in ${file.basename}; nothing was changed. Skip it or fix the note.`;
    new Notice(message);
    showProblem(message);
  }
  return found;
}

/**
 * Text between two horizontal rules reads as frontmatter, and writing a
 * property would replace it.
 */
async function startsWithProse(app: App, file: TFile): Promise<boolean> {
  const info = getFrontMatterInfo(await app.vault.read(file));
  if (!info.exists) return false;
  let parsed: unknown;
  try {
    parsed = parseYaml(info.frontmatter);
  } catch {
    return false; // broken YAML is for the text repair
  }
  return parsed !== null && parsed !== undefined && (typeof parsed !== "object" || Array.isArray(parsed));
}

/** False (with a Notice) when the note was left alone. */
async function applyFrontmatterAction(
  app: App,
  settings: TrashCollectionSettings,
  file: TFile,
  wikilink: string,
  showProblem: (message: string) => void,
): Promise<boolean> {
  const name = settings.pass2Action.frontmatterKey.trim();
  if (!name) return true;
  if (await startsWithProse(app, file)) {
    const message = `${file.basename} starts with text between two rules, not properties; nothing was changed.`;
    new Notice(message);
    showProblem(message);
    return false;
  }

  const cached = app.metadataCache.getFileCache(file)?.frontmatter;
  const key = matchingKey(cached, name);
  const cacheValue: unknown = cached?.[key];
  const preferList = isList(cacheValue);
  const placeholders = placeholderLinks(settings.pass2Action, settings.conditionGroups, key);

  try {
    await app.fileManager.processFrontMatter(file, (frontmatter: Record<string, unknown>) => {
      const actual = matchingKey(frontmatter, key);
      const current = Object.prototype.hasOwnProperty.call(frontmatter, actual) ? frontmatter[actual] : undefined;
      if (isList(current)) frontmatter[actual] = mergeListValue(current, wikilink, placeholders);
      else frontmatter[actual] = current == null && preferList ? [wikilink] : wikilink;
    });
    return true;
  } catch (error) {
    console.warn("Trash Collection: repairing frontmatter with text fallback", error);
  }

  await app.vault.process(file, (content) =>
    updateFrontmatterField(content, key, wikilink, preferList, placeholders));
  return true;
}
