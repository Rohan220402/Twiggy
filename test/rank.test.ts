import { test } from "node:test";
import assert from "node:assert/strict";
import { minMax, rankScores } from "../src/rank.js";

test("min-max scaling maps to [0,1]; equal values all get full marks", () => {
  const f = minMax([10, 20, 30]);
  assert.deepEqual([f(10), f(20), f(30)], [0, 0.5, 1]);
  assert.equal(minMax([5, 5])(5), 1);
});

test("rank_score prefers better match, rating, speed and price, in that order of weight", () => {
  const [a, b] = rankScores([{ match: 1, rating: 4.5, eta: 30, price: 200 }, { match: 1, rating: 3.5, eta: 30, price: 200 }]);
  assert.ok(a > b); // only rating differs
  const [fast, slow] = rankScores([{ match: 1, rating: 4, eta: 25, price: 300 }, { match: 1, rating: 4, eta: 50, price: 300 }]);
  assert.ok(fast > slow);
  const [exact, fuzzy] = rankScores([{ match: 1, rating: 3.8, eta: 40, price: 250 }, { match: 0.75, rating: 4.2, eta: 40, price: 250 }]);
  assert.ok(exact > fuzzy); // match (0.35) outweighs rating (0.30) at the extremes
  for (const s of rankScores([{ match: 1, rating: 5, eta: 10, price: 100 }, { match: 0, rating: 3, eta: 60, price: 700 }])) assert.ok(s >= 0 && s <= 1);
});
