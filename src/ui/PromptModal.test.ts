import { test } from "node:test";
import assert from "node:assert/strict";
import { promptError } from "./PromptModal";

void test("the prompt names the empty field and runs the caller's check", () => {
  const fields = [{ label: "Shortcut" }, { label: "Note" }];
  assert.match(promptError(fields, ["a", ""])!, /Note/);
  assert.equal(promptError(fields, ["a", "b"]), null);
  assert.equal(promptError(fields, ["a", "b"], { validate: () => "no" }), "no");
});
