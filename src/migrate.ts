import {
  DEFAULT_SETTINGS,
  type ConditionMode, type FrontmatterCondition, type Pass2Action, type TrashCollectionSettings,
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

/** Turns stored data (any older shape, or nothing) into current settings. */
export function migrateSettings(stored: unknown): TrashCollectionSettings {
  const data = { ...((stored ?? {}) as StoredSettings) };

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
      ...(data.frontmatterConditions ?? []),
      ...data.frontmatterLinkRules.map((r): FrontmatterCondition => ({
        field: r.field,
        op: r.negate ? "not-contains" : "contains",
        value: r.link,
      })),
    ];
    delete data.frontmatterLinkRules;
  }

  // flaggedFrontmatterKeys: string[] → frontmatterConditions
  if (Array.isArray(data.flaggedFrontmatterKeys) && data.flaggedFrontmatterKeys.length > 0) {
    data.frontmatterConditions = [
      ...(data.frontmatterConditions ?? []),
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
  return Object.assign(defaults, data, { pass2Action: { ...defaults.pass2Action, ...data.pass2Action } });
}
