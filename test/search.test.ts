import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { editDistance, TopK, FuzzyIndex, normalize } from "../src/search.js";

const dishes: { id: string; name: string; restaurant_id: string }[] = JSON.parse(readFileSync("data/dishes.json", "utf8"));
const cuisine = new Map((JSON.parse(readFileSync("data/restaurants.json", "utf8")) as any[]).map((r) => [r.id, r.cuisine]));
const index = new FuzzyIndex(dishes.map((d) => ({ id: d.id, text: `${d.name} ${cuisine.get(d.restaurant_id)}` })));
const nameOf = new Map(dishes.map((d) => [d.id, d.name]));
const base = (n: string) => normalize(n.replace(/\(.*?\)/g, "")); // "Veg Biryani (Large)" -> "veg biryani"

test("edit distance: insert, delete, substitute, adjacent swap", () => {
  assert.equal(editDistance("biryani", "biriyani"), 1);
  assert.equal(editDistance("paneer", "panner"), 1);
  assert.equal(editDistance("tikka", "tika"), 1);
  assert.equal(editDistance("dosa", "dsoa"), 1); // transposition counts once
  assert.equal(editDistance("", "abc"), 3);
});

test("TopK keeps the k best in order", () => {
  const t = new TopK<string>(3);
  [5, 1, 9, 3, 7, 2, 8].forEach((s) => t.push(s, `v${s}`));
  assert.deepEqual(t.sorted().map((x) => x.s), [9, 8, 7]);
});

test("real misspellings find the intended dish (SQL LIKE finds none of these)", () => {
  const cases: [string, RegExp][] = [
    ["biriyani", /biryani/i], ["panner tikka", /paneer/i], ["chole bature", /chole bhature/i], ["masla dosa", /masala dosa/i],
    ["chiken", /chicken/i], ["gulab jamoon", /gulab jamun/i], ["pav bhaaji", /pav bhaji/i], ["idly", /idli/i], ["manchurain", /manchurian/i],
  ];
  for (const [q, want] of cases) {
    const top = index.search(q, 5)[0];
    assert.ok(top && want.test(nameOf.get(top.id)!), `"${q}" -> ${top ? nameOf.get(top.id) : "nothing"}`);
    assert.ok(!dishes.some((d) => d.name.toLowerCase().includes(q)), `"${q}" should be a real typo`);
  }
});

test("benchmark: one typo in every dish name, recall@1 / @5 (reported in README)", () => {
  const names = [...new Set(dishes.map((d) => base(d.name)))];
  const typo = (w: string, i: number) => { // deterministic: drop, swap or double one inner letter
    const p = 1 + (i % Math.max(1, w.length - 2));
    return [w.slice(0, p) + w.slice(p + 1), w.slice(0, p) + w[p + 1] + w[p] + w.slice(p + 2), w.slice(0, p) + w[p] + w.slice(p)][i % 3];
  };
  let at1 = 0, at5 = 0, n = 0;
  names.forEach((name, i) => {
    const ws = name.split(" "), j = ws.reduce((b, w, k) => (w.length > ws[b].length ? k : b), 0);
    if (ws[j].length < 4) return;
    const q = ws.map((w, k) => (k === j ? typo(w, i) : w)).join(" ");
    const hits = index.search(q, 5).map((h) => base(nameOf.get(h.id)!));
    n++; if (hits[0] === name) at1++; if (hits.includes(name)) at5++;
  });
  console.log(`  fuzzy search benchmark: ${n} misspelled dish names, recall@1 ${(at1 / n).toFixed(3)}, recall@5 ${(at5 / n).toFixed(3)}`);
  assert.ok(at1 / n >= 0.85 && at5 / n >= 0.95, `recall@1 ${at1 / n}, @5 ${at5 / n}`);
});
