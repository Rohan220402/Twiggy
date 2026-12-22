import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { moment } from "../src/suggest.js";

const names = new Set((JSON.parse(readFileSync("data/dishes.json", "utf8")) as { name: string }[]).map((d) => d.name.replace(/\s*\(.*\)/, "")));

test("moment: time of day picks the meal, weather comes first, and every suggested dish exists in the data", () => {
  assert.equal(moment(8, null).label, "breakfast");
  assert.equal(moment(13, null).label, "lunch");
  assert.equal(moment(17, null).label, "evening snack");
  assert.equal(moment(20.5, null).label, "dinner");
  assert.equal(moment(1, null).label, "late night");
  const rain = moment(18, { temp_c: 24, condition: "rain", source: "open-meteo" });
  assert.equal(rain.label, "rainy evening snack");
  assert.equal(rain.dishes[0], "Pav Bhaji");
  assert.match(moment(14, { temp_c: 36, condition: "clear", source: "open-meteo" }).label, /^hot/);
  assert.match(moment(21, { temp_c: 12, condition: "clear", source: "open-meteo" }).label, /^chilly/);
  for (const h of [1, 8, 13, 17, 21]) for (const w of [null, { temp_c: 24, condition: "rain" as const, source: "open-meteo" as const }, { temp_c: 36, condition: "clear" as const, source: "open-meteo" as const }, { temp_c: 12, condition: "clear" as const, source: "open-meteo" as const }])
    for (const d of moment(h, w).dishes) assert.ok(names.has(d), `"${d}" is not a dish in the official data`);
});
