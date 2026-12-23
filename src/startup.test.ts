import { test } from "node:test";
import assert from "node:assert/strict";
import type { App } from "obsidian";
import { whenLinksResolved } from "./startup";

function fakeApp(layoutReady: boolean) {
  const resolved: (() => void)[] = [];
  const ready: (() => void)[] = [];
  const app = {
    workspace: { layoutReady, onLayoutReady: (cb: () => void) => { if (layoutReady) cb(); else ready.push(cb); } },
    metadataCache: { on: (_: string, cb: () => void) => { resolved.push(cb); return {}; } },
  };
  return { app: app as unknown as App, resolve: () => resolved.forEach((f) => f()), layout: () => ready.forEach((f) => f()) };
}

void test("cold start: waits for the first resolved event, then runs only once", () => {
  const fake = fakeApp(false);
  let runs = 0;
  whenLinksResolved(fake.app, () => {}, () => runs++, () => {});
  fake.layout();
  assert.equal(runs, 0);
  fake.resolve();
  fake.resolve();
  assert.equal(runs, 1);
});

void test("cold start: a fallback runs it if resolved never arrives", () => {
  const fake = fakeApp(false);
  let runs = 0;
  let fallback = () => {};
  whenLinksResolved(fake.app, () => {}, () => runs++, (cb) => { fallback = cb; });
  fake.layout();
  fallback();
  fake.resolve();
  assert.equal(runs, 1);
});

void test("enabled mid-session: runs at once", () => {
  let runs = 0;
  whenLinksResolved(fakeApp(true).app, () => {}, () => runs++, () => {});
  assert.equal(runs, 1);
});
