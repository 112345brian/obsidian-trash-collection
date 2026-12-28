import { test } from "node:test";
import assert from "node:assert/strict";
import { Modal } from "../../test/obsidian-stub";
import { appWith, note } from "../../test/fakes";
import { confirmText, confirmTrash } from "./ConfirmModal";

void test("the confirm dialog says when deletion is permanent", () => {
  assert.match(JSON.stringify(confirmText("a", true)), /cannot be undone/);
  assert.match(confirmText("a", true).button, /permanently/i);
  // "Trash" is the action; with the setting unreadable, no destination is named.
  assert.doesNotMatch(JSON.stringify(confirmText("a", false)), /permanent|undone|system|\.trash/i);
});

void test("the confirm ignores a click that arrives with the one that opened it", async () => {
  const buttons: Record<string, () => void> = {};
  let now = 1000;
  const realNow = Date.now;
  Date.now = () => now;
  Object.assign(globalThis, { window: { setTimeout: () => 0 } });
  Object.assign(Modal.prototype, {
    open(this: Record<string, unknown> & { onOpen(): void; onClose(): void }) {
      this.app = appWith("none");
      this.modalEl = { addClass: () => undefined };
      this.titleEl = { setText: () => undefined };
      this.contentEl = {
        createEl: () => undefined,
        createDiv: () => ({
          createEl: (_: string, o: { text: string }) => ({ addEventListener: (_t: string, run: () => void) => { buttons[o.text] = run; } }),
        }),
      };
      this.close = () => this.onClose();
      this.onOpen();
    },
  });
  try {
    let answer: boolean | undefined;
    const asked = confirmTrash(appWith("none"), note("a")).then((ok) => { answer = ok; });
    buttons["Delete permanently"]!();
    await Promise.resolve();
    assert.equal(answer, undefined);
    now += 1000;
    buttons["Delete permanently"]!();
    await asked;
    assert.equal(answer, true);
  } finally {
    Date.now = realNow;
  }
});

void test("the confirm says where a recoverable note goes, only when known", () => {
  assert.equal(confirmText("a", false, "system").button, "Trash");
  assert.match(confirmText("a", false, "system").body, /system trash.*\.trash folder/);
  assert.match(confirmText("a", false, "local").body, /\.trash folder in your vault/);
  for (const unknown of [undefined, "other", 3]) {
    assert.doesNotMatch(confirmText("a", false, unknown).body, /system trash|\.trash/);
  }
  assert.match(confirmText("a", true, "local").body, /cannot be undone/);
});
