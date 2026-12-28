import {
  DEFAULT_SETTINGS,
  type ConditionGroup, type ConditionMode, type FrontmatterCondition, type Pass2Action, type TrashCollectionSettings,
} from "./defaults";

interface StoredSettings extends Omit<Partial<TrashCollectionSettings>, "pass2Action"> {
  pass2Action?: Partial<Pass2Action>;
  // shapes written by older versions
  frontmatterContainsLinks?: string[];
  frontmatterLinkRules?: { field: string; link: string; negate: boolean }[];
  flaggedFrontmatterKeys?: string[];
  frontmatterConditions?: FrontmatterCondition[];
  conditionMode?: ConditionMode;
}

// Stands in for a stored condition that cannot be read. It never matches, where
// dropping it would loosen an "all" group.
const BROKEN: FrontmatterCondition = { field: "any", op: "equals", value: "" };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const scalarString = (value: unknown): string | null =>
  typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? String(value) : null;

function toCondition(raw: unknown): FrontmatterCondition {
  if (!isObject(raw)) return { ...BROKEN };
  const cond = raw as unknown as FrontmatterCondition;
  // evalCondition refuses whatever else is wrong with it.
  return { ...cond, value: scalarString(cond.value) ?? "" };
}

function toGroups(raw: unknown): ConditionGroup[] {
  if (raw === null || raw === undefined) return [];
  const groups: unknown[] = Array.isArray(raw) ? raw : [null];
  return groups.map((group): ConditionGroup => {
    if (!isObject(group) || (group.conditions !== undefined && !Array.isArray(group.conditions))) {
      return { mode: "all", conditions: [{ ...BROKEN }] };
    }
    return {
      mode: group.mode === "any" ? "any" : "all",
      conditions: ((group.conditions ?? []) as unknown[]).map(toCondition),
    };
  });
}

// A lone string is read as a list of one, so an exclusion is not lost.
function stringList(raw: unknown): string[] {
  const list: unknown[] = Array.isArray(raw) ? raw : [typeof raw === "string" ? raw : null];
  return list.map(scalarString).filter((v) => v !== null);
}

function number(raw: unknown, fallback: number): number {
  const value = typeof raw === "number" || (typeof raw === "string" && raw.trim()) ? Number(raw) : NaN;
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

function oneOf<T extends string>(raw: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(raw as T) ? (raw as T) : fallback;
}

const bool = (raw: unknown, fallback: boolean): boolean => (typeof raw === "boolean" ? raw : fallback);

/** Replaces values of the wrong type, which would crash or offer too many notes. */
function sanitize(s: TrashCollectionSettings): TrashCollectionSettings {
  const d = structuredClone(DEFAULT_SETTINGS);
  const action = (isObject(s.pass2Action) ? s.pass2Action : {}) as Partial<Pass2Action>;
  return {
    ...s,
    orphanAge: number(s.orphanAge, d.orphanAge),
    orphanAgeUnit: oneOf(s.orphanAgeUnit, ["minutes", "hours", "days"], d.orphanAgeUnit),
    ageField: oneOf(s.ageField, ["frontmatter", "ctime", "mtime"], d.ageField),
    ageFrontmatterKey: typeof s.ageFrontmatterKey === "string" && s.ageFrontmatterKey ? s.ageFrontmatterKey : d.ageFrontmatterKey,
    // An unrecognised mode has always behaved as "all", the narrower of the two.
    conditionMode: oneOf<ConditionMode>(s.conditionMode, ["any", "all"], "all"),
    checkOrphan: bool(s.checkOrphan, d.checkOrphan),
    orphanRequiresNoOutgoing: bool(s.orphanRequiresNoOutgoing, d.orphanRequiresNoOutgoing),
    conditionGroups: toGroups(s.conditionGroups),
    excludeFolders: stringList(s.excludeFolders),
    excludeNotes: stringList(s.excludeNotes),
    excludeFrontmatterKeys: stringList(s.excludeFrontmatterKeys),
    excludeFrontmatterValues: stringList(s.excludeFrontmatterValues),
    notifyEnabled: bool(s.notifyEnabled, d.notifyEnabled),
    lastNotified: number(s.lastNotified, d.lastNotified),
    notifyIntervalDays: number(s.notifyIntervalDays, d.notifyIntervalDays),
    blockMaxItems: number(s.blockMaxItems, d.blockMaxItems),
    keepSnoozeDays: number(s.keepSnoozeDays, d.keepSnoozeDays),
    keptNotes: Object.fromEntries(
      Object.entries(isObject(s.keptNotes) ? s.keptNotes : {})
        .filter((e): e is [string, number] => typeof e[1] === "number" && Number.isFinite(e[1])),
    ),
    pass2Enabled: bool(s.pass2Enabled, d.pass2Enabled),
    pass2Action: {
      type: oneOf(action.type, ["replace-link", "add-frontmatter"], d.pass2Action.type),
      findLink: typeof action.findLink === "string" ? action.findLink : d.pass2Action.findLink,
      frontmatterKey: typeof action.frontmatterKey === "string" ? action.frontmatterKey : d.pass2Action.frontmatterKey,
    },
    shortcuts: Object.fromEntries(
      Object.entries(isObject(s.shortcuts) ? s.shortcuts : {}).filter(([, v]) => typeof v === "string"),
    ),
  };
}

/** Turns stored data (any older shape, or nothing) into current settings. */
export function migrateSettings(stored: unknown): TrashCollectionSettings {
  const data = { ...((isObject(stored) ? stored : {}) as StoredSettings) };

  // frontmatterContainsLinks: string[] → frontmatterConditions.
  // Reset conditionMode to "any": the old check was OR-combined into one boolean, so
  // expanding it into N conditions must use "any" to preserve the original semantics.
  if (Array.isArray(data.frontmatterContainsLinks) && !data.frontmatterConditions) {
    data.frontmatterConditions = data.frontmatterContainsLinks.map((link) => ({ field: "any", op: "contains", value: link }));
    delete data.frontmatterContainsLinks;
    data.conditionMode = "any";
  }

  // frontmatterLinkRules: {field, link, negate}[] → frontmatterConditions
  if (Array.isArray(data.frontmatterLinkRules)) {
    data.frontmatterConditions = [
      ...(Array.isArray(data.frontmatterConditions) ? data.frontmatterConditions : []),
      ...data.frontmatterLinkRules.map((r): FrontmatterCondition => (isObject(r) ? {
        field: r.field,
        op: r.negate ? "not-contains" : "contains",
        value: r.link,
      } : { ...BROKEN })),
    ];
    delete data.frontmatterLinkRules;
  }

  // flaggedFrontmatterKeys: string[] → frontmatterConditions
  if (Array.isArray(data.flaggedFrontmatterKeys) && data.flaggedFrontmatterKeys.length > 0) {
    data.frontmatterConditions = [
      ...(Array.isArray(data.frontmatterConditions) ? data.frontmatterConditions : []),
      ...data.flaggedFrontmatterKeys.map((key): FrontmatterCondition => ({ field: key, op: "equals", value: "true" })),
    ];
    delete data.flaggedFrontmatterKeys;
  }

  // flat frontmatterConditions → one group whose mode matches the old conditionMode.
  // Group mode equals top-level mode, so orphan + group combines as before.
  if (Array.isArray(data.frontmatterConditions) && !data.conditionGroups) {
    data.conditionGroups = data.frontmatterConditions.length > 0
      ? [{ mode: data.conditionMode ?? "any", conditions: data.frontmatterConditions }]
      : [];
    delete data.frontmatterConditions;
  }

  const defaults = structuredClone(DEFAULT_SETTINGS);
  return sanitize(Object.assign(defaults, data, { pass2Action: { ...defaults.pass2Action, ...data.pass2Action } }));
}
