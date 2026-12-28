import type { App, EventRef } from "obsidian";

/** Internal, untyped parts of MetadataCache (seen in Obsidian 1.16.2). */
interface IndexingState {
  /** Set once every file has been queued. Before that an empty queue looks clean. */
  initialized?: boolean;
  isCacheClean?: () => boolean;
  onCleanCache?: (callback: () => void) => void;
}

const indexingState = (app: App) => app.metadataCache as unknown as IndexingState;

/** False when this Obsidian lacks the internals needed to know that indexing has finished. */
export function canDetectIndexing(app: App): boolean {
  const cache = indexingState(app);
  return typeof cache.initialized === "boolean" && typeof cache.isCacheClean === "function";
}

/**
 * True only when no file is waiting to be parsed or to have its links resolved.
 * Until then `resolvedLinks` is incomplete and linked notes look orphaned.
 * False whenever that cannot be established.
 */
export function isIndexingComplete(app: App): boolean {
  const cache = indexingState(app);
  if (cache.initialized !== true) return false;
  try {
    return cache.isCacheClean?.() === true;
  } catch {
    return false;
  }
}

/**
 * Calls `run` when indexing that restarted mid-session finishes. Returns false,
 * without calling it, if indexing has not started or cannot be watched.
 */
export function whenIndexingAgainComplete(app: App, run: () => void): boolean {
  const cache = indexingState(app);
  if (!canDetectIndexing(app) || cache.initialized !== true || typeof cache.onCleanCache !== "function") return false;
  cache.onCleanCache(run);
  return true;
}

/**
 * Runs `run` once, the first time indexing is complete. Call from `onload`.
 * `resolved` alone is not enough (it fires whenever the link queue empties, even
 * with files still being parsed), and neither is layout-ready.
 */
export function whenLinksResolved(app: App, register: (ref: EventRef) => void, run: () => void): void {
  let done = false;
  const check = () => {
    if (done || !isIndexingComplete(app)) return;
    done = true;
    run();
  };
  // "finished" (parsing done, untyped) covers the case where no links are left to resolve.
  register(app.metadataCache.on("resolved", check));
  register(app.metadataCache.on("finished" as "resolved", check));
  app.workspace.onLayoutReady(check);
}
