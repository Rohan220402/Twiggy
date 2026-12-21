import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cleanDishes, cleanDiet, cleanSpice, cleanAllergens, cleanCity, cleanRestaurants } from "../src/clean.js";
import { dishBlockReason } from "../src/guardrails.js";

test("normalizes messy spellings", () => {
  assert.deepEqual(["bangalore", " BLR ", "bombay", "New Delhi", "madras", "Kolkata"].map(cleanCity), ["Bengaluru", "Bengaluru", "Mumbai", "Delhi", "Chennai", null]);
  assert.deepEqual(["Pure Veg", "Non-Veg", "NV", "contains egg"].map((d) => cleanDiet(d, "x")), ["veg", "nonveg", "nonveg", "egg"]);
  assert.deepEqual(["hot", "extra hot", 2.6, "9", null].map(cleanSpice), [2, 3, 3, 3, null]);
  assert.deepEqual(cleanAllergens("Peanuts, Milk", "Bhel"), ["dairy", "peanut"]);
});

test("unknown safety fields resolve to the unsafe side", () => {
  assert.equal(cleanDiet(null, "Mystery Thali"), "nonveg");
  assert.deepEqual(cleanAllergens([], "Paneer Tikka"), ["dairy"]); // implied by name even if declared empty
  assert.equal(cleanAllergens(null, "Dosa"), null);
  const unknown = { id: 1, name: "Dosa", diet: "veg" as const, jain: true, allergens: null, price: 90 };
  assert.match(dishBlockReason({ diet: "veg", allergens: ["peanut"] }, unknown)!, /no allergen information/);
  assert.equal(dishBlockReason({ diet: "veg", allergens: [] }, unknown), null);
});

test("drops duplicates, missing prices, outliers; Jain requires veg", () => {
  const base = { restaurant_id: 1, cuisine: "X", diet: "veg", jain: "yes", spice: "mild", allergens: [], prep_time: "12 mins", rating: null };
  const { rows, report } = cleanDishes([
    { ...base, id: 1, name: "Dal", price: "₹200" }, { ...base, id: 2, name: " dal ", price: "200.00" },
    { ...base, id: 3, name: "Roti", price: null }, { ...base, id: 4, name: "Gold Thali", price: 99999 },
    { ...base, id: 5, name: "Chicken Jain?", diet: "NV", price: 100 }, { ...base, id: 6, name: "Orphan", restaurant_id: 99, price: 50 },
  ], new Set([1]));
  assert.deepEqual(rows.map((r) => r.id), [1, 5]);
  assert.equal(rows[0].price, 200); assert.equal(rows[0].prep_time, 12); assert.equal(rows[0].spice, 0);
  assert.equal(rows[1].jain, false);
  assert.deepEqual([report.dropped_duplicate, report.dropped_no_price, report.dropped_price_outlier, report.dropped_orphan], [1, 1, 1, 1]);
  assert.equal(cleanRestaurants([{ id: 1, name: " ROYAL MEGHANA'S HOUSE ", city: "hyd", rating: "4.1/5", temporarily_closed: "no" }]).rows[0].name, "Royal Meghana's House");
});

test("price formats parse correctly (regression: 'Rs. 250' became 0.25)", () => {
  const base = { restaurant_id: 1, cuisine: "X", diet: "veg", jain: "no", spice: 1, allergens: [], prep_time: 10, rating: 4 };
  const { rows } = cleanDishes(["Rs. 250", "₹250", "250.00", 250].map((price, i) => ({ ...base, id: i, name: `veg momos (large) ${i}`, price })), new Set([1]));
  assert.deepEqual(rows.map((r) => r.price), [250, 250, 250, 250]);
  assert.equal(rows[0].name, "Veg Momos (Large) 0");
});

test("whole dataset cleans to sane values", () => {
  const r = cleanRestaurants(JSON.parse(readFileSync("data/restaurants.json", "utf8")));
  const { rows } = cleanDishes(JSON.parse(readFileSync("data/dishes.json", "utf8")), new Set(r.rows.map((x) => x.id)));
  for (const d of rows) {
    assert.ok(d.price >= 20 && d.price <= 5000, `${d.name}: price ${d.price}`);
    assert.ok(d.prep_time >= 1 && d.prep_time <= 90, `${d.name}: prep ${d.prep_time}`);
    assert.ok(d.rating >= 0 && d.rating <= 5, `${d.name}: rating ${d.rating}`);
  }
});

test("a dish declared 'nuts' blocks both peanut and tree-nut allergies", () => {
  assert.deepEqual(cleanAllergens("nuts", "Kaju Katli"), ["peanut", "tree_nut"]);
  assert.deepEqual(cleanAllergens("Nuts, dairy", "Halwa"), ["dairy", "peanut", "tree_nut"]);
});
