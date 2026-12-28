import { test } from "node:test";
import assert from "node:assert/strict";
import { attachSwipe, swipeDirection } from "./swipe";

void test("swipe needs a clearly horizontal move", () => {
  assert.equal(swipeDirection(-120, 10), "left");
  assert.equal(swipeDirection(120, -20), "right");
  assert.equal(swipeDirection(-120, 90), null);
  assert.equal(swipeDirection(-100, -200), null);
  assert.equal(swipeDirection(-60, 0), null);
});

type Listener = (e: unknown) => void;

function swipeTarget() {
  const listeners: Record<string, Listener> = {};
  const calls: string[] = [];
  const card = { addEventListener: (type: string, run: Listener) => { listeners[type] = run; }, matches: () => false, parentElement: null, scrollWidth: 0, clientWidth: 0 };
  attachSwipe(card as unknown as HTMLElement, () => calls.push("right"), () => calls.push("left"));
  const touch = (x: number, y = 0) => ({ clientX: x, clientY: y });
  const start = (target: unknown = card, fingers = 1) =>
    listeners.touchstart!({ target, touches: Array.from({ length: fingers }, () => touch(200)) });
  const end = (x = 0, y = 0, remaining = 0) =>
    listeners.touchend!({ touches: Array.from({ length: remaining }, () => touch(0)), changedTouches: [touch(x, y)] });
  return { card, calls, listeners, start, end, touch };
}

void test("swipe: one finger, not cancelled, not on controls or scrollable content", () => {
  const { card, calls, listeners, start, end, touch } = swipeTarget();
  start(); end(0);
  assert.deepEqual(calls, ["left"]);
  calls.length = 0;

  end(0); // no start
  start(card, 2); end(0);
  start(); listeners.touchmove!({ touches: [touch(1), touch(2)] }); end(0);
  start(); end(0, 0, 1);
  start(); listeners.touchcancel!({}); end(0);
  const link = { matches: (s: string) => /(^|,\s*)a(,|$)/.test(s), parentElement: card, scrollWidth: 0, clientWidth: 0 };
  start(link); end(0);
  const wide = { matches: () => false, parentElement: card, scrollWidth: 900, clientWidth: 300 };
  const inner = { matches: () => false, parentElement: wide, scrollWidth: 0, clientWidth: 0 };
  Object.assign(globalThis, { window: { getComputedStyle: (n: unknown) => ({ overflowX: n === wide ? "auto" : "visible" }) } });
  start(inner); end(0);
  assert.deepEqual(calls, []);
});
