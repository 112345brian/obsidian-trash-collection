import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeCache } from "../../test/fake-metadata-cache";
import { isIndexingComplete, whenIndexingAgainComplete, whenLinksResolved } from "./startup";

function start(fake: ReturnType<typeof fakeCache>) {
  const state = { runs: 0 };
  whenLinksResolved(fake.app, () => {}, () => state.runs++);
  return state;
}

void test("an empty queue before indexing has started is not complete", () => {
  // Community plugins load before metadataCache.initialize(): nothing queued yet.
  const fake = fakeCache({ initialized: false, layoutReady: false });
  const state = start(fake);
  assert.equal(isIndexingComplete(fake.app), false);
  fake.layout();
  fake.fire("resolved");
  assert.equal(state.runs, 0);
});

void test("cold start: resolved while files are still parsing does not count", () => {
  const fake = fakeCache({ initialized: false, layoutReady: false });
  const state = start(fake);
  fake.cache.initialized = true;
  fake.cache.inProgressTaskCount = 2;
  fake.fire("resolved");
  fake.layout();
  assert.equal(state.runs, 0);
  fake.cache.inProgressTaskCount = 0;
  fake.fire("resolved");
  fake.fire("resolved");
  assert.equal(state.runs, 1);
});

void test("cold start: 'finished' is enough when no links were queued", () => {
  const fake = fakeCache({ initialized: false, layoutReady: false });
  const state = start(fake);
  fake.cache.initialized = true;
  fake.fire("finished");
  assert.equal(state.runs, 1);
});

void test("loaded after layout-ready while still indexing (lazy loaders): waits", () => {
  const fake = fakeCache({ layoutReady: true });
  fake.cache.queued = 3;
  const state = start(fake);
  assert.equal(state.runs, 0);
  fake.cache.queued = 0;
  fake.fire("resolved");
  assert.equal(state.runs, 1);
});

void test("enabled mid-session with a clean cache: runs at once", () => {
  assert.equal(start(fakeCache({ layoutReady: true })).runs, 1);
});

void test("without the internal APIs nothing is ever treated as complete", () => {
  for (const cache of [
    { isCacheClean: undefined },
    { initialized: undefined },
    { isCacheClean: () => { throw new TypeError("linkResolverQueue is null"); } },
  ]) {
    const fake = fakeCache({ layoutReady: true });
    Object.assign(fake.cache, cache);
    assert.equal(isIndexingComplete(fake.app), false);
    assert.equal(start(fake).runs, 0);
  }
});

void test("waiting again after indexing restarts", () => {
  const fake = fakeCache({ layoutReady: true });
  let runs = 0;
  fake.cache.inProgressTaskCount = 1;
  assert.equal(whenIndexingAgainComplete(fake.app, () => runs++), true);
  assert.equal(runs, 0);
  fake.cache.inProgressTaskCount = 0;
  fake.fire("finished");
  assert.equal(runs, 1);
  // Before indexing starts onCleanCache would run at once, which is wrong.
  fake.cache.initialized = false;
  assert.equal(whenIndexingAgainComplete(fake.app, () => runs++), false);
  assert.equal(runs, 1);
});
