import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeListValue, placeholderLinks, updateFrontmatterField } from "./frontmatter";

void test("keeps CRLF, extends a list value, adds missing frontmatter, escapes quotes", () => {
  assert.equal(updateFrontmatterField("---\r\nup: a\r\n---\r\nbody", "up", "[[B]]"), '---\r\nup: "[[B]]"\r\n---\r\nbody');
  assert.equal(updateFrontmatterField("---\nup:\n  - a\n  - b\n---\n", "up", "[[B]]"), '---\nup:\n  - a\n  - b\n  - "[[B]]"\n---\n');
  assert.equal(updateFrontmatterField("body", "up", "[[B]]"), '---\nup: "[[B]]"\n---\nbody');
  assert.equal(updateFrontmatterField("body", "up", 'a "b"'), '---\nup: "a \\"b\\""\n---\nbody');
});

const placeholders = placeholderLinks(
  { findLink: "[[Unique Notes]]" },
  [{ mode: "any", conditions: [
    { field: "up", op: "equals", value: "[[Inbox]]" },
    { field: "up", op: "contains", value: "plain" },
    { field: "up", op: "not-contains", value: "[[Keep me]]" },
    { field: "area", op: "equals", value: "[[Other field]]" },
  ] }],
  "up",
);

void test("placeholders are the find link and wikilink contains/equals values on that field", () => {
  assert.deepEqual(placeholders, ["[[Unique Notes]]", "[[Inbox]]"]);
});

void test("a list keeps its values, drops placeholders, adds without duplicates", () => {
  const merge = (list: unknown[]) => mergeListValue(list, "[[C]]", placeholders);
  assert.deepEqual(merge(["[[A]]", "[[B]]"]), ["[[A]]", "[[B]]", "[[C]]"]);
  assert.deepEqual(merge(["[[unique notes|U]]", "[[A]]"]), ["[[C]]", "[[A]]"]);
  assert.deepEqual(merge(["[[c]]", "[[Inbox]]"]), ["[[c]]"]);
  assert.deepEqual(merge([null, "", [["Unique Notes"]]]), ["[[C]]"]);
  assert.deepEqual(merge([[["A"]], 3]), ["[[A]]", 3, "[[C]]"]);
  assert.deepEqual(merge([]), ["[[C]]"]);
});

const update = (content: string) => updateFrontmatterField(content, "up", "[[C]]", false, placeholders);

void test("text fallback keeps list values, indented or not", () => {
  assert.equal(update('---\nup:\n- a\n- "[[Unique Notes]]"\n- b\nx: [\n---\nbody'),
    '---\nup:\n- a\n- "[[C]]"\n- b\nx: [\n---\nbody');
  assert.equal(update("---\nup:\n  - a\n\nx: 1\n---\n"), '---\nup:\n  - a\n  - "[[C]]"\n\nx: 1\n---\n');
  assert.equal(update("---\r\nup: # parents\r\n# one\r\n- [[A]]\r\n- [[Inbox]]\r\n---\r\n"),
    '---\r\nup: # parents\r\n# one\r\n- [[A]]\r\n- "[[C]]"\r\n---\r\n');
  assert.equal(update("---\nup:\n- '[[C]]'\n---\n"), "---\nup:\n- '[[C]]'\n---\n");
});

void test("text fallback handles flow lists, and refuses one it cannot read", () => {
  assert.equal(update('---\nup: ["[[A, B]]", [[Inbox]], d]\n---\n'), '---\nup:\n  - "[[A, B]]"\n  - "[[C]]"\n  - d\n---\n');
  assert.equal(update("---\nup: []\n---\n"), '---\nup:\n  - "[[C]]"\n---\n');
  assert.equal(update("---\nup: [a,\n  b]\n---\n"), '---\nup:\n  - a\n  - b\n  - "[[C]]"\n---\n');
  assert.throws(() => update("---\nup: [a, b\nx: 1\n---\n"));
  assert.throws(() => update("---\nup: [a, # why\n  b]\n---\n"));
  assert.equal(update("---\nup: [a,\n  # why\n  b]\n---\n"), '---\nup:\n  - a\n  - b\n  - "[[C]]"\n---\n');
});

void test("text fallback still replaces scalars, and reuses empty frontmatter", () => {
  assert.equal(update("---\nup: [[A]]\n---\n"), '---\nup: "[[C]]"\n---\n');
  assert.equal(update("---\nup:\n---\n"), '---\nup:\n  - "[[C]]"\n---\n');
  assert.equal(update("---\n---\nbody"), '---\nup: "[[C]]"\n---\nbody');
  assert.equal(update("---\r\n---\r\n"), '---\r\nup: "[[C]]"\r\n---\r\n');
  assert.equal(update("---\n---"), '---\nup: "[[C]]"\n---');
});

void test("a placeholder with a heading replaces only that heading's link", () => {
  assert.deepEqual(
    mergeListValue(["[[Hub]]", "[[Hub#Other]]", "[[Hub#Unsorted|u]]"], "[[X]]", ["[[Hub#Unsorted]]"]),
    ["[[Hub]]", "[[Hub#Other]]", "[[X]]"],
  );
});
