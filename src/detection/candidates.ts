import { App, TFile } from "obsidian";
import {
  DEFAULT_SETTINGS, OP_LABELS, VALUELESS_OPS,
  type ConditionGroup, type FrontmatterCondition, type TrashCollectionSettings,
} from "../settings/defaults";
import { isSnoozed } from "../settings/snooze";
import {
  activeGroups, combineResults, evalCondition, evalGroup, frontmatterValueStrings, propertyValues, wikilinkTarget,
} from "./conditions";
import { getAge } from "./dates";

const UNIT_MS: Record<string, number> = {
  minutes: 60_000,
  hours: 3_600_000,
  days: 86_400_000,
};

// How an exclusion key can say yes: a checkbox, or text or a list typed by hand.
function isTruthy(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(isTruthy);
  return value === true || (typeof value === "string" && /^(true|yes)$/i.test(value.trim()));
}

/** Every string in the frontmatter, at any depth. */
function exclusionStrings(fm: Record<string, unknown>): string[] {
  return Object.entries(fm)
    // Older Obsidian versions put the block's own offsets under "position".
    .filter(([k, v]) => !(k === "position" && typeof v === "object" && v !== null && "start" in v && "end" in v))
    .flatMap(([, v]) => frontmatterValueStrings(v));
}

/** An excluded link also covers its unquoted, aliased and heading forms. */
function matchesExclusion(value: string, excluded: string): boolean {
  if (value.includes(excluded)) return true;
  const target = wikilinkTarget(excluded)?.toLowerCase();
  return target !== undefined && (wikilinkTarget(value) ?? value).toLowerCase() === target;
}

function getOutgoingLinkPaths(app: App, file: TFile): Set<string> {
  const { metadataCache } = app;
  const outgoing = new Set(Object.keys(metadataCache.resolvedLinks[file.path] ?? {}));
  const fileCache = metadataCache.getFileCache(file);

  for (const link of fileCache?.frontmatterLinks ?? []) {
    const dest = metadataCache.getFirstLinkpathDest(link.link, file.path);
    if (dest) outgoing.add(dest.path);
  }

  return outgoing;
}

function describeCondition(cond: FrontmatterCondition): string {
  const field = cond.field === "any" ? "a property" : cond.field;
  return `${field} ${OP_LABELS[cond.op]}${VALUELESS_OPS.includes(cond.op) ? "" : ` ${cond.value}`}`;
}

function describeGroup(group: ConditionGroup, fm: Record<string, unknown> | undefined): string {
  return group.conditions.filter((c) => evalCondition(c, fm)).map(describeCondition).join(" and ");
}

export function getCandidates(app: App, settings: TrashCollectionSettings): TFile[] {
  const match = createMatcher(app, settings);
  return app.vault.getMarkdownFiles().filter((file) => !isSnoozed(settings, file.path) && match(file) !== null);
}

/** Why a note is offered, in the user's own terms. Empty when it is not. */
export function flagReasons(app: App, file: TFile, settings: TrashCollectionSettings): string[] {
  return createMatcher(app, settings)(file) ?? [];
}

/** A test giving a note's reasons for being offered, or null when it is not. */
function createMatcher(app: App, settings: TrashCollectionSettings): (file: TFile) => string[] | null {
  const { metadataCache } = app;
  // NaN or a negative cutoff would pass every note.
  const age = Number.isFinite(settings.orphanAge) && settings.orphanAge >= 0 ? settings.orphanAge : DEFAULT_SETTINGS.orphanAge;
  const unitMs = UNIT_MS[settings.orphanAgeUnit];
  const ageCutoffMs = age * (typeof unitMs === "number" ? unitMs : 86_400_000);

  // Precompute link sets only when the orphan check is enabled.
  const linked = new Set<string>();
  const placeholderPaths = new Set<string>();
  if (settings.checkOrphan) {
    for (const cache of Object.values(metadataCache.resolvedLinks)) {
      for (const path of Object.keys(cache)) linked.add(path);
    }
  }

  if (settings.checkOrphan && settings.orphanRequiresNoOutgoing) {
    for (const group of settings.conditionGroups) {
      for (const cond of group.conditions) {
        // Only a value written as a wikilink names a placeholder. A bare word
        // such as "project" must not hide the links to project.md.
        const linkText = cond.op === "contains" && typeof cond.value === "string" ? wikilinkTarget(cond.value) : null;
        if (linkText) {
          const dest = metadataCache.getFirstLinkpathDest(linkText, "");
          if (dest) placeholderPaths.add(dest.path);
        }
      }
    }
  }

  // Empty groups contribute nothing — dropping them keeps a half-built group in
  // the settings UI from flagging (mode "all" → vacuously true) or suppressing
  // (mode "any" → false) every note.
  const groups = activeGroups(settings.conditionGroups);

  const excludesByFrontmatter = settings.excludeFrontmatterKeys.length > 0 || settings.excludeFrontmatterValues.length > 0;

  return (file) => {
    // Exclusions
    if (settings.excludeNotes.includes(file.path)) return null;
    // "/" is the vault root: notes that are in no folder.
    if (settings.excludeFolders.some((prefix) => prefix === "/" ? !file.path.includes("/") : file.path.startsWith(prefix))) return null;

    const fileCache = metadataCache.getFileCache(file);
    const fm = fileCache?.frontmatter;
    // Not indexed yet, or invalid YAML: an exclusion may be in there unread.
    if (excludesByFrontmatter && (!fileCache || (!fm && fileCache.sections?.[0]?.type === "yaml"))) return null;

    if (settings.excludeFrontmatterKeys.some((key) => propertyValues(fm, key).some(isTruthy))) return null;
    if (settings.excludeFrontmatterValues.length > 0 && fm) {
      const fmValues = exclusionStrings(fm);
      if (settings.excludeFrontmatterValues.some((val) => fmValues.some((v) => matchesExclusion(v, val)))) return null;
    }

    // Age gate
    if (getAge(app, file, settings) < ageCutoffMs) return null;

    let orphan: boolean | null = null;
    if (settings.checkOrphan) {
      const noIncoming = !linked.has(file.path);
      if (settings.orphanRequiresNoOutgoing) {
        const outgoing = getOutgoingLinkPaths(app, file);
        const meaningfulOutgoing = [...outgoing].filter((p) => !placeholderPaths.has(p));
        orphan = noIncoming && meaningfulOutgoing.length === 0;
      } else {
        orphan = noIncoming;
      }
    }

    const groupResults = groups.map((group) => evalGroup(group, fm));

    // No orphan check and no active groups → nothing to match on → not a candidate.
    if (!combineResults(settings.conditionMode, orphan, groupResults)) return null;

    const reasons = groups.filter((_, i) => groupResults[i]).map((group) => describeGroup(group, fm));
    if (orphan) reasons.unshift(settings.orphanRequiresNoOutgoing ? "No links to or from it" : "Nothing links to it");
    return reasons;
  };
}
