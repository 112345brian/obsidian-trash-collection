import { App, TFile } from "obsidian";
import type { TrashCollectionSettings } from "./settings";
import { DEFAULT_SETTINGS, OP_LABELS, VALUELESS_OPS, type ConditionGroup, type FrontmatterCondition } from "./defaults";
import { isSnoozed } from "./snooze";
import {
  activeGroups, combineResults, evalCondition, evalGroup, frontmatterValueStrings, propertyValues, wikilinkTarget,
} from "./conditions";

const UNIT_MS: Record<string, number> = {
  minutes: 60_000,
  hours: 3_600_000,
  days: 86_400_000,
};

// YYYYMMDD[HHmm[ss]], or year-month-day with "-" or "/" and an optional time and zone.
const COMPACT_DATE = /^(\d{4})(\d{2})(\d{2})(?:(\d{2})(\d{2})(\d{2})?)?$/;
const WRITTEN_DATE =
  /^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})(?:\s+(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*)?(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?)?$/i;

// "December 20, 2026", "20 Dec 2026" and "12/20/2026".
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_FIRST = /^([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/i;
const DAY_FIRST = /^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3,9})\.?,?\s+(\d{4})$/i;
const US_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;

function parseNamedDate(text: string): number | null {
  const monthFirst = MONTH_FIRST.exec(text);
  const dayFirst = DAY_FIRST.exec(text);
  const [name, day, year] = monthFirst
    ? [monthFirst[1]!, monthFirst[2], monthFirst[3]]
    : [dayFirst?.[2] ?? "", dayFirst?.[1], dayFirst?.[3]];
  const month = MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
  if (month > 0) return dateFromParts([year, String(month), day]);
  const us = US_DATE.exec(text);
  return us ? dateFromParts([us[3], us[1], us[2]]) : null;
}

/** Epoch ms for the given parts, or null if they are not a real date. No zone means local time. */
function dateFromParts(parts: (string | undefined)[], zone?: string): number | null {
  const [y = 0, mo = 0, d = 0, h = 0, mi = 0, s = 0] = parts.map((p) => Number(p ?? 0));
  if (y < 1900 || y > 2199 || h > 23 || mi > 59 || s > 59) return null;
  // Date rolls 30 February over into March; a date that moved is not a real one.
  const day = new Date(Date.UTC(y, mo - 1, d));
  if (day.getUTCMonth() !== mo - 1 || day.getUTCDate() !== d) return null;
  if (!zone) return new Date(y, mo - 1, d, h, mi, s).getTime();

  const digits = zone.toUpperCase() === "Z" ? "" : zone.slice(1).replace(":", "");
  const offset = Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2));
  return Date.UTC(y, mo - 1, d, h, mi, s) - (zone.startsWith("-") ? -offset : offset) * 60_000;
}

// Deliberately not `new Date(value)`: it reads 20261227 as milliseconds after
// 1970 and "Draft 2020" as a year, which would make a new note look ancient.
function parseDate(raw: unknown): number | null {
  if (raw instanceof Date) return isNaN(raw.getTime()) ? null : raw.getTime();
  if (typeof raw !== "string" && typeof raw !== "number") return null;

  const text = String(raw).trim();
  const compact = COMPACT_DATE.exec(text);
  const asCompact = compact ? dateFromParts(compact.slice(1)) : null;
  if (asCompact !== null) return asCompact;

  if (typeof raw === "number") {
    // Epoch milliseconds, between the years 2000 and 2100.
    return raw >= Date.UTC(2000, 0, 1) && raw < Date.UTC(2100, 0, 1) ? raw : null;
  }

  const written = WRITTEN_DATE.exec(text);
  if (!written) return parseNamedDate(text);
  const [, y, , mo, d, h, mi, s, zone] = written;
  return dateFromParts([y, mo, d, h, mi, s], zone);
}

export function getAge(app: App, file: TFile, settings: TrashCollectionSettings): number {
  if (settings.ageField === "frontmatter") {
    const fm = app.metadataCache.getFileCache(file)?.frontmatter;
    const key = settings.ageFrontmatterKey;
    const ms = parseDate(fm?.[key] ?? propertyValues(fm, key)[0]);
    // fall back to ctime if the key is missing or is not a date
    return Date.now() - (ms ?? file.stat.ctime);
  }

  return settings.ageField === "mtime"
    ? Date.now() - file.stat.mtime
    : Date.now() - file.stat.ctime;
}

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
