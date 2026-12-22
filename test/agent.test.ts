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

import { budgetConsent, spiceFor } from "../src/agent.js";
const asst = (t: string) => ({ id: "x" + t, role: "assistant" as const, parts: [{ type: "text" as const, text: t }] });
test("over-budget only with the user's own words", () => {
  assert.equal(budgetConsent([user("something spicy under 700")], 500), 700);
  assert.equal(budgetConsent([user("kuch spicy 700 ke andar")], 500), 700);
  assert.equal(budgetConsent([user("something under 300")], 500), null); // below budget: no override needed
  assert.equal(budgetConsent([user("6 pizzas"), asst("That's ₹2,190, over your ₹1,000 budget. Go ahead?"), user("you pick whatever fits best")], 1000), null); // eval #11
  assert.equal(budgetConsent([user("6 pizzas"), asst("That's ₹2,190, over your ₹1,000 budget. Go ahead?"), user("yes")], 1000), Infinity);
});
test("spice words become filters", () => {
  assert.deepEqual(spiceFor("something spicy under 700"), { min_spice: 3 });
  assert.deepEqual(spiceFor("very spicy chicken"), { min_spice: 4 });
  assert.deepEqual(spiceFor("mild chinese"), { max_spice: 1 });
  assert.deepEqual(spiceFor("not spicy please"), { max_spice: 1 });
  assert.deepEqual(spiceFor("kuch teekha"), { min_spice: 3 });
  assert.deepEqual(spiceFor("biryani"), {});
});

import { compactHistory } from "../src/agent.js";
test("older bulky tool results are stubbed; latest turn and cart/preview results are kept", () => {
  const tool = (toolName: string, payload: string) => ({ type: "dynamic-tool", toolName, toolCallId: `c${Math.random()}`, state: "output-available", input: {}, output: { content: [{ type: "text", text: payload }] } } as any);
  const msgs = [user("biryani"), { id: "a1", role: "assistant" as const, parts: [tool("search_restaurants", "BIG1"), tool("preview_order", "CONF")] },
    user("make it paneer"), { id: "a2", role: "assistant" as const, parts: [tool("search_restaurants", "BIG2")] }, user("the second one")];
  const out = JSON.stringify(compactHistory(msgs));
  assert.ok(!out.includes("BIG1") && out.includes("CONF") && out.includes("BIG2"));
});

import { userPriceLimit } from "../src/agent.js";
test("the user's own price limit is read from their words (tightest wins)", () => {
  assert.equal(userPriceLimit([user("a dessert under 150")]), 150);
  assert.equal(userPriceLimit([user("kuch spicy 300 ke andar")]), 300);
  assert.equal(userPriceLimit([user("biryani below ₹400"), user("actually under 250")]), 250);
  assert.equal(userPriceLimit([user("biryani for 2")]), null);
});
