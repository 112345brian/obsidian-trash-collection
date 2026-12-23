import { test } from "node:test";
import assert from "node:assert/strict";
import { updateFrontmatterField } from "./frontmatter";

void test("keeps CRLF, replaces a list value, adds missing frontmatter, escapes quotes", () => {
  assert.equal(updateFrontmatterField("---\r\nup: a\r\n---\r\nbody", "up", "[[B]]"), '---\r\nup: "[[B]]"\r\n---\r\nbody');
  assert.equal(updateFrontmatterField("---\nup:\n  - a\n  - b\n---\n", "up", "[[B]]"), '---\nup:\n  - "[[B]]"\n---\n');
  assert.equal(updateFrontmatterField("body", "up", "[[B]]"), '---\nup: "[[B]]"\n---\nbody');
  assert.equal(updateFrontmatterField("body", "up", 'a "b"'), '---\nup: "a \\"b\\""\n---\nbody');
});
