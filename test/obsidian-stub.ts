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
/** Makes its button when labelled, so a fake element sees the text. */
export class ButtonComponent {
  private button?: { addEventListener(type: string, run: () => void): void };
  constructor(private readonly container: { createEl(tag: string, options: { text: string }): ButtonComponent['button'] }) {}
  setButtonText(text: string) { this.button = this.container.createEl('button', { text }); return this; }
  setDestructive() { return this; }
  onClick(run: () => void) { this.button?.addEventListener('click', run); return this; }
}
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

export function getFrontMatterInfo(): void {}
export function normalizePath(path: string): string {
  return path;
}
export function setIcon(): void {}
