export type Pass2ActionType = "replace-link" | "add-frontmatter";
export type ConditionMode = "all" | "any";
export type AgeField = "frontmatter" | "ctime" | "mtime";
export type AgeUnit = "minutes" | "hours" | "days";
export type FrontmatterOp =
  | "contains"
  | "not-contains"
  | "equals"
  | "not-equals"
  | "is-set"
  | "is-empty";

export const OP_LABELS: Record<FrontmatterOp, string> = {
  "contains": "contains",
  "not-contains": "doesn't contain",
  "equals": "equals",
  "not-equals": "doesn't equal",
  "is-set": "is filled in",
  "is-empty": "is empty",
};

// Operators that test presence only — the value field is ignored for these.
export const VALUELESS_OPS: FrontmatterOp[] = ["is-set", "is-empty"];

export interface Pass2Action {
  type: Pass2ActionType;
  findLink: string;
  frontmatterKey: string;
}

export interface FrontmatterCondition {
  field: string;        // "any" or a specific frontmatter key like "up"
  op: FrontmatterOp;
  value: string;
}

// A group of conditions combined by its own mode. Groups let you mix OR and AND:
// e.g. group A (any) = "up is set OR area is set", group B (all) = "up ≠ Inbox AND up ≠ Trash".
export interface ConditionGroup {
  mode: ConditionMode;
  conditions: FrontmatterCondition[];
}

export interface TrashCollectionSettings {
  // Age
  orphanAge: number;
  orphanAgeUnit: AgeUnit;
  ageField: AgeField;
  ageFrontmatterKey: string;

  // Conditions
  conditionMode: ConditionMode;
  checkOrphan: boolean;
  orphanRequiresNoOutgoing: boolean;
  conditionGroups: ConditionGroup[];

  // Exclusions
  excludeFolders: string[];
  excludeNotes: string[];
  excludeFrontmatterKeys: string[];
  excludeFrontmatterValues: string[];

  // Notification
  notifyEnabled: boolean;
  lastNotified: number;
  notifyIntervalDays: number;

  // Widget
  blockMaxItems: number;

  // Kept notes are not offered again for this many days (0 = offer again at once).
  keepSnoozeDays: number;
  /** Note path → when it was kept (epoch ms). */
  keptNotes: Record<string, number>;

  // Pass 2
  pass2Enabled: boolean;
  pass2Action: Pass2Action;
  shortcuts: Record<string, string>;
}

export const DEFAULT_SETTINGS: TrashCollectionSettings = {
  orphanAge: 7,
  orphanAgeUnit: "days",
  ageField: "ctime",
  ageFrontmatterKey: "date-created",
  conditionMode: "any",
  checkOrphan: true,
  orphanRequiresNoOutgoing: true,
  conditionGroups: [],
  excludeFolders: [],
  excludeNotes: [],
  excludeFrontmatterKeys: [],
  excludeFrontmatterValues: [],
  notifyEnabled: true,
  lastNotified: 0,
  blockMaxItems: 0,
  notifyIntervalDays: 1,
  keepSnoozeDays: 30,
  keptNotes: {},
  pass2Enabled: false,
  pass2Action: {
    type: "replace-link",
    findLink: "[[Unique Notes]]",
    frontmatterKey: "up",
  },
  shortcuts: {},
};
