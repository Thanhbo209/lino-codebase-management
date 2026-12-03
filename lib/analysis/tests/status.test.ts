import assert from "node:assert/strict";
import test from "node:test";
import { isCoveragePartial } from "../status";

test("marks coverage partial at five percent unresolved imports", () => {
  assert.equal(isCoveragePartial(20, 1), true);
  assert.equal(isCoveragePartial(101, 5), false);
  assert.equal(isCoveragePartial(0, 0), false);
});
