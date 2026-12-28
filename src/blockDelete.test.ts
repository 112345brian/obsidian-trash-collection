import { test } from "node:test";
import assert from "node:assert/strict";
import type { TFile } from "obsidian";
import { TrashCollectionBlock } from "./TrashCollectionBlock";

/** promptForDeletion can delete permanently without asking, and take attachments. */
void test("the block's trash button asks first and never takes attachments", async () => {
  const calls: string[] = [];
  let answer = false;
  const block = Object.create(TrashCollectionBlock.prototype) as TrashCollectionBlock;
  Object.assign(block, {
    app: {
      fileManager: {
        promptForDeletion: () => { calls.push("prompt"); return Promise.resolve(true); },
        trashFile: () => { calls.push("trash"); return Promise.resolve(true); },
      },
    },
    confirm: () => Promise.resolve(answer),
    recheck: () => "ok",
    render: () => calls.push("render"),
  });
  const press = (block as unknown as { deleteWithPrompt(file: TFile): Promise<void> }).deleteWithPrompt.bind(block);

  await press({ basename: "a" } as TFile);
  assert.deepEqual(calls, []);
  answer = true;
  await press({ basename: "a" } as TFile);
  assert.deepEqual(calls, ["trash", "render"]);
});
