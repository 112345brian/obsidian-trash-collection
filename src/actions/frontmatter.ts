import { wikilinkTarget } from "../detection/conditions";
import type { ConditionGroup, Pass2Action } from "../settings/defaults";

/** Links that mean "not categorized yet" for `key`, so a new value replaces them. */
export function placeholderLinks(
  action: Pick<Pass2Action, "findLink">,
  groups: ConditionGroup[],
  key: string,
): string[] {
  const conditionLinks = groups
    .flatMap((g) => g.conditions)
    .filter((c) => c.field.toLowerCase() === key.toLowerCase() && (c.op === "contains" || c.op === "equals") && wikilinkTarget(c.value) !== null)
    .map((c) => c.value);
  return [action.findLink, ...conditionLinks].filter((link) => link.trim() !== "");
}

/** Equal text, or two links to the same note. Plain text is not a link. */
function sameLink(a: string, b: string): boolean {
  const targetA = wikilinkTarget(a.trim());
  const targetB = wikilinkTarget(b.trim());
  if (targetA === null || targetB === null) return a.trim() === b.trim();
  // "[[Hub#Unsorted]]" is a different placeholder from "[[Hub]]"; an alias is not.
  const heading = (link: string) => /#[^\]|]*/.exec(link)?.[0].trim().toLowerCase() ?? "";
  return targetA.trim().toLowerCase() === targetB.trim().toLowerCase() && heading(a) === heading(b);
}

/** An unquoted `[[Note]]` parses as a nested list; turn it back into the link. */
function asLink(entry: unknown): unknown {
  if (!Array.isArray(entry) || entry.length !== 1) return entry;
  return isBareLink(entry[0]) ? `[[${String((entry[0] as unknown[])[0])}]]` : entry;
}

/** What YAML makes of an unquoted `[[Note]]`. */
function isBareLink(value: unknown): boolean {
  return Array.isArray(value) && value.length === 1 && typeof value[0] === "string";
}

/** A real list, as opposed to a single unquoted link. */
export function isList(value: unknown): value is unknown[] {
  if (!Array.isArray(value)) return false;
  const only: unknown = value[0];
  return !(value.length === 1 && isBareLink(only));
}

/** The list with `value` added once, taking the place of the first placeholder. Other entries stay. */
export function mergeListValue(current: unknown[], value: string, placeholders: string[]): unknown[] {
  const merged: unknown[] = [];
  let at = -1;
  for (const entry of current.map(asLink)) {
    if (entry === null || entry === undefined || entry === "") continue;
    if (typeof entry === "string" && placeholders.some((p) => sameLink(entry, p))) {
      if (at === -1) at = merged.length;
    } else {
      merged.push(entry);
    }
  }
  if (!merged.some((e) => typeof e === "string" && sameLink(e, value))) {
    merged.splice(at === -1 ? merged.length : at, 0, value);
  }
  return merged;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function getLineEnding(content: string): string {
  return content.includes("\r\n") ? "\r\n" : "\n";
}

function quoteYamlString(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function formatFieldLines(key: string, value: string, asList: boolean): string[] {
  const quoted = quoteYamlString(value);
  return asList ? [`${key}:`, `  - ${quoted}`] : [`${key}: ${quoted}`];
}

function findFrontmatter(content: string): {
  opening: string;
  yaml: string;
  closing: string;
  body: string;
} | null {
  const match = content.match(/^(\uFEFF?---[ \t]*\r?\n)((?:[\s\S]*?\r?\n)??)(---[ \t]*(?:\r?\n|$))/);
  if (!match) return null;
  const newline = match[2]!.match(/\r?\n$/)?.[0] ?? "";
  return {
    opening: match[1]!,
    yaml: match[2]!.slice(0, match[2]!.length - newline.length),
    closing: match[3]!,
    body: content.slice(match[0].length),
  };
}

const isBlankOrComment = (line: string) => /^\s*(#.*)?$/.test(line);

/** The lines belonging to `key`, including a block list written without indentation. */
function findKeyBlock(lines: string[], key: string): {
  start: number;
  end: number;
  inline: string;
} | null {
  const keyRe = new RegExp(`^(["']?)${escapeRegExp(key)}\\1\\s*:(.*)$`, "i");
  const start = lines.findIndex((line) => keyRe.test(line));
  if (start === -1) return null;

  const rest = (lines[start]!.match(keyRe)?.[2] ?? "").trim();
  const inline = rest.startsWith("#") ? "" : rest;
  let end = start + 1;
  for (let i = end; i < lines.length; i++) {
    const line = lines[i]!;
    if (/^[ \t]/.test(line) && line.trim() !== "") end = i + 1;
    else if (!inline && /^-(\s|$)/.test(line)) end = i + 1;
    else if (!isBlankOrComment(line)) break;
  }

  return { start, end, inline };
}

function decodeScalar(raw: string): string {
  const text = raw.trim();
  const double = text.match(/^"((?:[^"\\]|\\.)*)"\s*(#.*)?$/);
  if (double) return double[1]!.replace(/\\(.)/g, "$1");
  const single = text.match(/^'((?:[^']|'')*)'\s*(#.*)?$/);
  if (single) return single[1]!.replace(/''/g, "'");
  return text.replace(/\s+#.*$/, "");
}

/** The items of a `[a, b]` list as written, or null if it cannot be read safely. */
function splitFlowList(text: string): string[] | null {
  const source = text.trim();
  const items: string[] = [];
  let item = "";
  let quote = "";
  let depth = 0;
  for (let i = 0; i < source.length; i++) {
    const char = source[i]!;
    if (quote) {
      if (char === "\\" && quote === '"') { item += char + (source[++i] ?? ""); continue; }
      if (char === quote) quote = "";
    } else if ((char === '"' || char === "'") && item.trim() === "") {
      quote = char;
    } else if (char === "[" || char === "{") {
      if (depth++ === 0) continue;
    } else if (char === "]" || char === "}") {
      if (--depth === 0) {
        if (i !== source.length - 1 && !/^\s+#/.test(source.slice(i + 1))) return null;
        return [...items, item].map((s) => s.trim()).filter((s) => s !== "");
      }
    } else if (char === "," && depth === 1) {
      items.push(item);
      item = "";
      continue;
    }
    item += char;
  }
  return null;
}

/** New lines for a key that already holds a list, or null when it does not. */
function extendList(
  lines: string[],
  inline: string,
  key: string,
  value: string,
  placeholders: string[],
): string[] | null {
  const [keyLine, ...rest] = lines as [string, ...string[]];
  // `[[Note]]` on the key line is a single link, not a list.
  const continuation = inline ? rest.filter((l) => !isBlankOrComment(l)).map((l) => l.trim()) : [];
  const flow = [inline, ...continuation].join(" ").trim();
  let preamble: string[] = [];
  let items: string[][] = [];
  let indent = "  ";

  if (flow.startsWith("[") && !/^\[\[[^[\]]*\]\](\s+#.*)?$/.test(flow)) {
    const parts = splitFlowList(flow);
    if (!parts || parts.some((part) => part.startsWith("#"))) throw new Error(`Cannot read the list in "${key}"`);
    items = parts.map((part) => [`${indent}- ${part}`]);
  } else {
    if (inline) return null;
    const first = rest.find((line) => !isBlankOrComment(line))?.match(/^([ \t]*)-(\s|$)/);
    if (!first) return null;
    indent = first[1]!;
    const itemStart = new RegExp(`^${indent}-(\\s|$)`);
    for (const line of rest) {
      if (itemStart.test(line)) items.push([line]);
      else if (items.length) items[items.length - 1]!.push(line);
      else preamble.push(line);
    }
  }

  const textOf = (item: string[]) => decodeScalar(item[0]!.slice(item[0]!.indexOf("-") + 1));
  let present = false;
  let at = -1;
  const kept: string[] = [];
  for (const item of items) {
    const text = textOf(item);
    const nested = item.slice(1).some((line) => !isBlankOrComment(line));
    if (!nested && (text === "" || placeholders.some((p) => sameLink(text, p)))) {
      if (text !== "" && at === -1) at = kept.length;
      // Comments and blank lines under a dropped item stay.
      kept.push(...item.slice(1));
      continue;
    }
    if (!nested && sameLink(text, value)) present = true;
    kept.push(...item);
  }
  if (!present) kept.splice(at === -1 ? kept.length : at, 0, `${indent}- ${quoteYamlString(value)}`);

  return [inline ? `${key}:` : keyLine, ...preamble, ...kept];
}

function updateYamlField(
  yaml: string,
  key: string,
  value: string,
  preferList: boolean,
  newline: string,
  placeholders: string[],
): string {
  const lines = yaml.length > 0 ? yaml.split(/\r?\n/) : [];
  const block = findKeyBlock(lines, key);

  if (!block) {
    const fieldLines = formatFieldLines(key, value, preferList);
    return [...lines.filter((line, index) => line.length > 0 || index < lines.length - 1), ...fieldLines].join(newline);
  }

  const current = lines.slice(block.start, block.end);
  // Keep the note's own spelling: "Up" and "up" are one property.
  const spelled = current[0]!.replace(/^["']/, "").slice(0, key.length);
  const extended = extendList(current, block.inline, spelled, value, placeholders);
  const asList = preferList || current.length > 1 || !block.inline;
  lines.splice(block.start, current.length, ...(extended ?? formatFieldLines(spelled, value, asList)));
  return lines.join(newline);
}

export function updateFrontmatterField(
  content: string,
  key: string,
  value: string,
  preferList = false,
  placeholders: string[] = [],
): string {
  const newline = getLineEnding(content);
  const frontmatter = findFrontmatter(content);

  if (!frontmatter) {
    return `---${newline}${formatFieldLines(key, value, preferList).join(newline)}${newline}---${newline}${content}`;
  }

  const yaml = updateYamlField(frontmatter.yaml, key, value, preferList, newline, placeholders);
  return `${frontmatter.opening}${yaml}${newline}${frontmatter.closing}${frontmatter.body}`;
}
