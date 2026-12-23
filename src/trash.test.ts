import { test } from "node:test";
import assert from "node:assert/strict";
import type { App, TFile } from "obsidian";
import { notices } from "../test/obsidian-stub";
import { trashNote } from "./trash";

const file = { basename: "Note" } as TFile;
const app = (trashFile: () => Promise<boolean>) => ({ fileManager: { trashFile } }) as unknown as App;

void test("trashNote: true when the file was trashed", async () => {
  assert.equal(await trashNote(app(() => Promise.resolve(true)), file), true);
});

void test("trashNote: false and a Notice when trashFile returns false", async () => {
  notices.length = 0;
  assert.equal(await trashNote(app(() => Promise.resolve(false)), file), false);
  assert.equal(notices.length, 1);
});

void test("trashNote: false and a Notice when trashFile throws", async () => {
  notices.length = 0;
  assert.equal(await trashNote(app(() => Promise.reject(new Error("locked"))), file), false);
  assert.equal(notices.length, 1);
});
