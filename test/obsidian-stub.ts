/** Minimal runtime stand-in for the `obsidian` package, which ships types only. */
export class TFile {
  path: string;
  basename: string;
  extension = 'md';
  constructor(path = '') {
    this.path = path;
    this.basename = path.split('/').pop()?.replace(/\.md$/, '') ?? '';
  }
}

export const notices: string[] = [];

export class Notice {
  constructor(message: string) {
    notices.push(message);
  }
}

/** UI classes that are imported but never constructed by the tests. */
export class AbstractInputSuggest {}
export class Component {}
export class Events {}
export class MarkdownRenderChild {}
export class Modal {}
export class Plugin {}
export class PluginSettingTab {}
export class Setting {}
export class TFolder {}
export const MarkdownRenderer = {};

export function debounce<T>(callback: T): T {
  return callback;
}

export function getFrontMatterInfo(content: string): { exists: boolean; frontmatter: string; contentStart: number } {
  const block = /^---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)/.exec(content);
  return { exists: block !== null, frontmatter: block?.[1] ?? '', contentStart: block?.[0].length ?? 0 };
}

/** Only tells a mapping from anything else, which is all the tests need. */
export function parseYaml(yaml: string): unknown {
  return /^[^\n:]+:(\s|$)/.test(yaml) ? {} : yaml;
}
export function normalizePath(path: string): string {
  return path;
}
export function setIcon(): void {}
