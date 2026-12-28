import type { App, TFile } from "obsidian";
import type { TrashCollectionSettings } from "../settings/defaults";
import { propertyValues } from "./conditions";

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
