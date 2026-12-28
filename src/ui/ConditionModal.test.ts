import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCondition, describeRule } from "./ConditionModal";

void test("condition fields are validated and described", () => {
  assert.equal(typeof buildCondition("up", "contains", "  "), "string");
  assert.deepEqual(buildCondition(" ", "equals", " x "), { field: "any", op: "equals", value: "x" });
  assert.deepEqual(buildCondition("up", "is-empty", "stale"), { field: "up", op: "is-empty", value: "" });
  assert.equal(describeRule({ field: "any", op: "is-set", value: "" }), "Any property is filled in");
});
