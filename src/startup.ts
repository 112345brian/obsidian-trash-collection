import type { App, EventRef } from "obsidian";

/** How long to wait for `resolved` on a cold start before running anyway. */
export const RESOLVE_TIMEOUT_MS = 30_000;

/**
 * Runs `run` once, when link resolution is finished. Call from `onload`: on a
 * cold start `resolvedLinks` is incomplete at layout-ready, so linked notes
 * would look orphaned. When the plugin is enabled mid-session the cache is
 * already complete and `resolved` may not fire again.
 */
export function whenLinksResolved(
  app: App,
  register: (ref: EventRef) => void,
  run: () => void,
  defer: (cb: () => void) => void,
): void {
  if (app.workspace.layoutReady) {
    run();
    return;
  }
  let done = false;
  const once = () => {
    if (done) return;
    done = true;
    run();
  };
  register(app.metadataCache.on("resolved", once));
  app.workspace.onLayoutReady(() => defer(once));
}
