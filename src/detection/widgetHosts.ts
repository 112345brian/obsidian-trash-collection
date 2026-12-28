import type { App, TFile } from "obsidian";

// The block may sit in a callout, a quote or a list item.
const WIDGET = /^[ \t>]*(?:(?:[-*+]|\d+[.)])[ \t]+)?(?:`{3,}|~{3,})[ \t]*trash-collection(?![\w-])/m;
/** Section types that can contain a code block. */
const CAN_HOLD = new Set(["code", "callout", "blockquote", "list"]);

export function hasWidget(content: string): boolean {
  return WIDGET.test(content);
}

/**
 * Which notes hold the widget: a dashboard is often unlinked, and must not be
 * offered for trashing. The metadata cache does not say what language a code
 * block is, so those notes have to be read.
 */
export class WidgetHosts {
  private readonly known = new Map<string, { mtime: number; host: boolean }>();
  private readonly reading = new Map<string, Promise<void>>();
  private foundSomething = false;

  constructor(private readonly app: App, private readonly onRead: () => void) {}

  /** "unknown" starts a read; treat it as not safe to offer. */
  state(file: TFile): "host" | "clear" | "unknown" {
    const sections = this.app.metadataCache.getFileCache(file)?.sections;
    if (!sections?.some((s) => CAN_HOLD.has(s.type))) return "clear";
    const entry = this.known.get(file.path);
    if (entry && entry.mtime === file.stat.mtime) return entry.host ? "host" : "clear";
    this.read(file);
    return "unknown";
  }

  /** Resolves once every read started so far is done. */
  async settle(): Promise<void> {
    await Promise.all(this.reading.values());
  }

  private read(file: TFile) {
    if (this.reading.has(file.path)) return;
    const { mtime } = file.stat;
    const done = this.app.vault.cachedRead(file)
      .then(hasWidget, () => true) // unreadable: keep the note
      .then((host) => {
        this.known.set(file.path, { mtime, host });
        this.reading.delete(file.path);
        // One refresh for a batch of reads, so views don't redraw per note.
        this.foundSomething = true;
        if (this.reading.size === 0 && this.foundSomething) {
          this.foundSomething = false;
          this.onRead();
        }
      });
    this.reading.set(file.path, done);
  }
}
