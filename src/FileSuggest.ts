import { AbstractInputSuggest, App, TFile, TFolder } from "obsidian";

/** The note a shortcut alias stands for, matching the whole alias and ignoring case. */
export function resolveAlias(shortcuts: Record<string, string>, typed: string): string | null {
  const query = typed.trim().toLowerCase();
  if (!query) return null;
  // Own keys only: "constructor" is not a shortcut.
  const matches = Object.keys(shortcuts).filter((k) => k.trim().toLowerCase() === query);
  const key = matches.find((k) => k === typed.trim()) ?? matches[0];
  if (key === undefined) return null;
  const target = String(shortcuts[key]).trim().replace(/^\[\[(.*)\]\]$/, "$1").trim();
  return target || null;
}

export class FileSuggest extends AbstractInputSuggest<TFile> {
  private shortcuts: Record<string, string>;

  constructor(app: App, inputEl: HTMLInputElement, shortcuts: Record<string, string> = {}, private readonly exclude?: TFile) {
    super(app, inputEl);
    this.shortcuts = shortcuts;
  }

  getSuggestions(query: string): TFile[] {
    const typed = query.trim();
    if (!typed) return this.shortcutTargets();

    const alias = resolveAlias(this.shortcuts, typed);
    const aliased = alias === null ? null : this.lookup(alias);
    const q = (alias ?? typed).toLowerCase();
    const rank = (f: TFile) => {
      if (f === aliased) return 0;
      const name = f.basename.toLowerCase();
      if (name === q) return 1;
      return name.startsWith(q) ? 2 : 3;
    };
    return this.app.vault
      .getMarkdownFiles()
      .filter((f) => f !== this.exclude && (f === aliased || f.basename.toLowerCase().includes(q)))
      .sort((a, b) => rank(a) - rank(b) || a.basename.localeCompare(b.basename))
      .slice(0, 8);
  }

  private lookup(target: string): TFile | null {
    const file = this.app.metadataCache.getFirstLinkpathDest(target, this.exclude?.path ?? "");
    return file && file !== this.exclude ? file : null;
  }

  /** Offered before anything is typed: the notes the shortcuts stand for. */
  private shortcutTargets(): TFile[] {
    const files = Object.keys(this.shortcuts)
      .map((key) => {
        const target = resolveAlias(this.shortcuts, key);
        return target === null ? null : this.lookup(target);
      })
      .filter((f): f is TFile => f !== null);
    return [...new Set(files)].slice(0, 8);
  }

  renderSuggestion(file: TFile, el: HTMLElement) {
    renderNote(file, el);
  }
}

/** The note's name, with its folder unless it is in none. */
function renderNote(file: TFile, el: HTMLElement) {
  el.createSpan({ text: file.basename });
  const folder = file.parent?.path;
  if (folder && folder !== "/") el.createSpan({ cls: "tc-suggest-path", text: ` · ${folder}` });
}

export class FolderSuggest extends AbstractInputSuggest<TFolder> {
  getSuggestions(query: string): TFolder[] {
    const q = query.toLowerCase().trim();
    const folders: TFolder[] = [];
    this.app.vault.getAllLoadedFiles().forEach((f) => {
      if (f instanceof TFolder && f.path.toLowerCase().includes(q)) folders.push(f);
    });
    return folders.sort((a, b) => a.path.localeCompare(b.path)).slice(0, 10);
  }

  renderSuggestion(folder: TFolder, el: HTMLElement) {
    el.setText(folder.path === "/" ? "/" : folder.path + "/");
  }
}

export class NoteSuggest extends AbstractInputSuggest<TFile> {
  getSuggestions(query: string): TFile[] {
    const q = query.toLowerCase().trim();
    if (!q) return [];
    return this.app.vault
      .getMarkdownFiles()
      .filter((f) => f.path.toLowerCase().includes(q))
      .sort((a, b) => a.path.localeCompare(b.path))
      .slice(0, 10);
  }

  renderSuggestion(file: TFile, el: HTMLElement) {
    renderNote(file, el);
  }
}
