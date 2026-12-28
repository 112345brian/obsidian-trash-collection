import type { App } from "obsidian";

/** A metadataCache with Obsidian 1.16's internal clean-cache behaviour. */
export function fakeCache({ initialized = true, layoutReady = true } = {}) {
  const listeners: Record<string, (() => void)[]> = {};
  const ready: (() => void)[] = [];
  const waiting: (() => void)[] = [];
  const cache = {
    initialized: initialized as boolean | undefined,
    inProgressTaskCount: 0,
    queued: 0,
    resolvedLinks: {} as Record<string, Record<string, number>>,
    getFileCache: () => ({}),
    getFirstLinkpathDest: () => null,
    on: (name: string, cb: () => void) => { (listeners[name] ??= []).push(cb); return {}; },
    isCacheClean(): boolean { return this.inProgressTaskCount === 0 && this.queued === 0; },
    onCleanCache(cb: () => void) { if (this.isCacheClean()) cb(); else waiting.push(cb); },
  };
  const app = {
    workspace: { layoutReady, onLayoutReady: (cb: () => void) => { if (layoutReady) cb(); else ready.push(cb); } },
    metadataCache: cache,
  };
  return {
    app: app as unknown as App,
    cache,
    fire(name: "resolved" | "finished") {
      while (waiting.length > 0 && cache.isCacheClean()) waiting.shift()!();
      (listeners[name] ?? []).forEach((f) => f());
    },
    layout: () => ready.forEach((f) => f()),
  };
}
