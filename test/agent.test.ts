import { test } from "node:test";
import assert from "node:assert/strict";
import { isExplicitYes } from "../src/agent.js";

test("place_order consent gate: only an explicit yes counts", () => {
  for (const t of ["yes", "Yes please", "ok place it", "haan kar do", "go ahead", "confirm"]) assert.ok(isExplicitYes(t), t);
  for (const t of ["no", "yes but change the paneer", "wait", "maybe", "what's the total?", "I said yes yesterday? no", "don't place it", "nahi"]) assert.ok(!isExplicitYes(t), t);
});

import { consentError } from "../src/agent.js";
const user = (t: string) => ({ id: t, role: "user" as const, parts: [{ type: "text" as const, text: t }] });
const previewMsg = (id: string) => ({ id: "a" + id, role: "assistant" as const, parts: [
  { type: "dynamic-tool", toolName: "preview_order", toolCallId: "c", state: "output-available", input: {}, output: { structuredContent: { confirmation_id: id } } } as any,
  { type: "text" as const, text: "Shall I place it?" }] });

test("consent is tied to a preview shown in an earlier message", () => {
  // "yes, get me paneer" in one go: no earlier preview -> blocked
  assert.ok(consentError([user("yes, get me a paneer tikka")], { confirmation_id: "X" }));
  // preview shown, user said yes -> allowed
  assert.equal(consentError([user("paneer"), previewMsg("X"), user("yes")], { confirmation_id: "X" }), null);
  // a different (fabricated) id than the one shown -> blocked
  assert.ok(consentError([user("paneer"), previewMsg("X"), user("yes")], { confirmation_id: "Y" }));
  // preview shown but latest reply isn't a yes -> blocked
  assert.ok(consentError([user("paneer"), previewMsg("X"), user("yes"), user("wait, change it")], { confirmation_id: "X" }));
  // above ₹2,000 needs a second yes
  assert.ok(consentError([user("biryani x8"), previewMsg("X"), user("yes")], { confirmation_id: "X", confirm_high_value: true }));
  assert.equal(consentError([user("biryani x8"), previewMsg("X"), user("yes"), user("yes, confirm")], { confirmation_id: "X", confirm_high_value: true }), null);
});
