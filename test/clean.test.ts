import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cleanDishes, cleanDiet, cleanSpice, cleanAllergens, cleanCity, cleanRestaurants } from "../src/clean.js";
import { dishBlockReason } from "../src/guardrails.js";

test("normalizes messy spellings", () => {
  assert.deepEqual(["bangalore", " BLR ", "bombay", "New Delhi", "madras", "Kolkata"].map(cleanCity), ["Bengaluru", "Bengaluru", "Mumbai", "Delhi", "Chennai", null]);
  assert.deepEqual(["Pure Veg", "Non-Veg", "NV", "contains egg"].map((d) => cleanDiet(d, "x")), ["veg", "nonveg", "nonveg", "egg"]);
  assert.deepEqual(["mild", "hot", "extra hot", 2.6, "9", null].map(cleanSpice), [1, 3, 5, 3, 5, null]);
  assert.deepEqual(cleanAllergens("Peanuts, Milk", "Bhel"), ["dairy", "peanut"]);
});

test("unknown safety fields resolve to the unsafe side", () => {
  assert.equal(cleanDiet(null, "Mystery Thali"), "nonveg");
  assert.deepEqual(cleanAllergens([], "Paneer Tikka"), ["dairy"]); // implied by name even if declared empty
  assert.equal(cleanAllergens(null, "Dosa"), null);
  const unknown = { id: "D9999", name: "Dosa", diet: "veg" as const, jain: true, allergens: null, price: 90 };
  assert.match(dishBlockReason({ diet: "veg", allergens: ["peanut"] }, unknown)!, /no allergen information/);
  assert.equal(dishBlockReason({ diet: "veg", allergens: [] }, unknown), null);
});

test("drops duplicates, missing prices, outliers; Jain requires veg", () => {
  const base = { restaurant_id: 1, cuisine: "X", diet: "veg", jain: "yes", spice: "mild", allergens: [], prep_time: "12 mins", rating: null };
  const { rows, report } = cleanDishes([
    { ...base, id: 1, name: "Dal", price: "₹200" }, { ...base, id: 1, name: " dal ", price: "200.00" }, // same id twice = duplicate row
    { ...base, id: 3, name: "Roti", price: null }, { ...base, id: 4, name: "Gold Thali", price: 99999 },
    { ...base, id: 5, name: "Chicken Jain?", diet: "NV", price: 100 }, { ...base, id: 6, name: "Orphan", restaurant_id: 99, price: 50 },
  ], [{ id: "1", cuisine: "X" }]);
  assert.deepEqual(rows.map((r) => r.id), ["1", "5"]);
  assert.equal(rows[0].price, 200); assert.equal(rows[0].prep_time, 12); assert.equal(rows[0].spice, 1);
  assert.equal(rows[1].jain, false);
  assert.deepEqual([report.dropped_duplicate, report.dropped_no_price, report.dropped_price_outlier, report.dropped_orphan], [1, 1, 1, 1]); 
  assert.equal(cleanRestaurants([{ id: 1, name: " ROYAL MEGHANA'S HOUSE ", city: "hyd", rating: "4.1/5", temporarily_closed: "no" }]).rows[0].name, "Royal Meghana's House");
});

test("price formats parse correctly (regression: 'Rs. 250' became 0.25)", () => {
  const base = { restaurant_id: 1, cuisine: "X", diet: "veg", jain: "no", spice: 1, allergens: [], prep_time: 10, rating: 4 };
  const { rows } = cleanDishes(["Rs. 250", "₹250", "250.00", 250].map((price, i) => ({ ...base, id: i, name: `veg momos (large) ${i}`, price })), [{ id: "1", cuisine: "X" }]);
  assert.deepEqual(rows.map((r) => r.price), [250, 250, 250, 250]);
  assert.equal(rows[0].name, "Veg Momos (Large) 0");
});

test("official dataset: every id kept, fields mapped, hours and closed flags read", () => {
  const r = cleanRestaurants(JSON.parse(readFileSync("data/restaurants.json", "utf8")));
  const raw = JSON.parse(readFileSync("data/dishes.json", "utf8"));
  const { rows, report } = cleanDishes(raw, r.rows);
  assert.equal(r.rows.length, 120);
  assert.equal(rows.length, 3000); // 334 same-name same-price dishes have their own ids: none may be dropped
  assert.equal(report.dropped_duplicate, 0);
  const d1 = rows.find((d) => d.id === "D0001")!;
  assert.deepEqual([d1.restaurant_id, d1.name, d1.diet, d1.spice, d1.price, d1.prep_time, d1.cuisine], ["R001", "Mysore Masala Dosa", "veg", 4, 343, 10, "South Indian"]);
  assert.equal(r.rows.filter((x) => x.temporarily_closed).length, 9); // is_open: false
  const late = r.rows.find((x) => x.closes_at < x.opens_at)!; // 18:00-02:00
  assert.deepEqual([late.opens_at, late.closes_at], [18, 2]);
  for (const d of raw) assert.ok(rows.find((x) => x.id === d.id)!.allergens!.every((a: string) => a) && d.allergens.every((a: string) => rows.find((x) => x.id === d.id)!.allergens!.includes(a)), `${d.id} lost a declared allergen`);
  for (const d of rows) {
    assert.ok(d.price >= 20 && d.price <= 5000, `${d.name}: price ${d.price}`);
    assert.ok(d.prep_time >= 1 && d.prep_time <= 90, `${d.name}: prep ${d.prep_time}`);
    assert.ok(d.rating >= 0 && d.rating <= 5, `${d.name}: rating ${d.rating}`);
  }
});

test("synthetic messy set still cleans to sane values", () => {
  const r = cleanRestaurants(JSON.parse(readFileSync("data/synthetic/restaurants.json", "utf8")));
  const { rows } = cleanDishes(JSON.parse(readFileSync("data/synthetic/dishes.json", "utf8")), r.rows);
  assert.ok(rows.length > 2900);
  for (const d of rows) assert.ok(d.price >= 20 && d.price <= 5000 && d.spice >= 0 && d.spice <= 5, d.name);
});

test("a dish declared 'nuts' blocks both peanut and tree-nut allergies", () => {
  assert.deepEqual(cleanAllergens("nuts", "Kaju Katli"), ["peanut", "tree_nut"]);
  assert.deepEqual(cleanAllergens("Nuts, dairy", "Halwa"), ["dairy", "peanut", "tree_nut"]);
});

test("price anomalies: robust z-score on log(price) per cuisine catches what a fixed cap misses", () => {
  const base = { restaurant_id: 1, diet: "veg", jain: "no", spice: 1, allergens: [], prep_time: 10, rating: 4 };
  const normal = [90, 110, 120, 130, 140, 150, 160, 180, 200, 25].map((price, i) => ({ ...base, id: i, name: `Dish ${i}`, price }));
  const { rows, report } = cleanDishes([...normal, { ...base, id: 98, name: "Masala Dosa", price: 2400 }, { ...base, id: 99, name: "Gold Dosa", price: 14000 }],
    [{ id: "1", cuisine: "South Indian" }]);
  assert.equal(report.dropped_price_outlier, 2); // ₹2,400 dosa is under the old ₹5,000 cap but 15x the median
  assert.ok(rows.some((r) => r.price === 25)); // one-sided: a cheap ₹25 item is plausible, not an anomaly
});
