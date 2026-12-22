import { test } from "node:test";
import assert from "node:assert/strict";
import { train, predict, features } from "../src/ml.js";

test("Naive Bayes: features drop size suffixes, probabilities follow the training data", () => {
  assert.ok(features("Paneer Tikka (Large)").includes("w:paneer") && !features("Paneer Tikka (Large)").includes("w:large"));
  const m = train([
    { name: "Paneer Tikka", allergens: ["dairy"] }, { name: "Paneer Butter Masala", allergens: ["dairy"] },
    { name: "Aloo Gobi", allergens: [] }, { name: "Chana Masala", allergens: [] }, { name: "Garlic Naan", allergens: ["gluten"] },
  ], ["dairy", "gluten"]);
  const p = predict(m, "Kadai Paneer");
  assert.ok(p.dairy > 0.5 && p.gluten < 0.5, JSON.stringify(p));
  assert.ok(predict(m, "Aloo Jeera").dairy < 0.5);
});
