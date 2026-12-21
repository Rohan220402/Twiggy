import { test } from "node:test";
import assert from "node:assert/strict";
import { isExplicitYes } from "../src/agent.js";

test("place_order consent gate: only an explicit yes counts", () => {
  for (const t of ["yes", "Yes please", "ok place it", "haan kar do", "go ahead", "confirm"]) assert.ok(isExplicitYes(t), t);
  for (const t of ["no", "yes but change the paneer", "wait", "maybe", "what's the total?", "I said yes yesterday? no", "don't place it", "nahi"]) assert.ok(!isExplicitYes(t), t);
});
