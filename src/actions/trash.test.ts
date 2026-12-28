import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import type { App, TFile } from "obsidian";
import { notices } from "../../test/obsidian-stub";
import { appWith } from "../../test/fakes";
import { deletionIsPermanent, trashNote } from "./trash";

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

void test("trashFile returning nothing (before Obsidian 1.15.1) counts as trashed", async () => {
  notices.length = 0;
  const app = { fileManager: { trashFile: () => Promise.resolve(undefined) } } as unknown as App;
  assert.equal(await trashNote(app, { basename: "Note" } as TFile), true);
  assert.equal(notices.length, 0);
});

void test("only the 'none' deleted-files setting is permanent; a missing internal API is not", () => {
  assert.equal(deletionIsPermanent(appWith("none")), true);
  for (const option of ["system", "local", undefined]) assert.equal(deletionIsPermanent(appWith(option)), false);
  assert.equal(deletionIsPermanent({ vault: {} } as App), false);
  assert.equal(deletionIsPermanent({ vault: { getConfig: () => { throw new Error("x"); } } } as unknown as App), false);
});

/** A "no" or a failure must not be thrown away by a caller. */
void test("every trashNote and confirm result is used, and every trashNote caller confirms", () => {
  // Recursive: a caller in any folder has to be checked.
  const sources = readdirSync("src", { recursive: true, encoding: "utf8" })
    .map((f) => f.replace(/\\/g, "/"))
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
  let found = 0;
  for (const name of sources) {
    const text = readFileSync(`src/${name}`, "utf8");
    if (name !== "actions/trash.ts") assert.doesNotMatch(text, /\.trashFile\(|\.promptForDeletion\(|vault\.(delete|trash)\(/, name);
    for (const line of text.split("\n")) {
      if (!/\b(trashNote|confirmTrash|this\.confirm|this\.recheck)\(/.test(line) || /function (trashNote|confirmTrash)\(/.test(line)) continue;
      found++;
      assert.match(line, /\bif \(.*\b(trashNote|confirmTrash|this\.confirm|this\.recheck)\(|=> this\.recheck\(|\breturn |= (await )?/, `${name}: ${line.trim()}`);
    }
    if (name !== "actions/trash.ts" && /\btrashNote\(/.test(text)) assert.match(text, /this\.confirm\(/, name);
  }
  assert.ok(found >= 4);
});
