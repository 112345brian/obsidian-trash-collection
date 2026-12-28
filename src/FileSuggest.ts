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
    const q = query.toLowerCase().trim();
    if (!q) return [];
    const resolved = resolveAlias(this.shortcuts, q) ?? q;
    return this.app.vault
      .getMarkdownFiles()
      .filter((f) => f.basename.toLowerCase().includes(resolved.toLowerCase()))
      .sort((a, b) => a.basename.localeCompare(b.basename))
      .slice(0, 8);
  }

  renderSuggestion(file: TFile, el: HTMLElement) {
    el.createSpan({ text: file.basename });
    if (file.parent?.name && file.parent.name !== "/") {
      el.createSpan({ cls: "tc-suggest-path", text: ` · ${file.parent.name}` });
    }
  }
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
    el.createSpan({ text: file.basename });
    el.createSpan({ cls: "tc-suggest-path", text: ` · ${file.parent?.path ?? ""}` });
  }
}
