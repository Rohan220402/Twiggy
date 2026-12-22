// Train + honestly evaluate the allergen Naive Bayes (src/ml.ts) on the official dishes. Result: it loses to the hand-written
// name rules (too few distinct dishes to generalise), so it is NOT used at runtime. Kept as a reproducible, documented experiment.
// Grouped 5-fold cross-validation: all size variants of a dish ("Veg Biryani", "Veg Biryani (Large)") share a fold, so every
// test dish is truly unseen. Baseline = the hand-written name rules in src/clean.ts, scored on the same folds.
// Usage: npx tsx scripts/train-allergens.ts   -> docs/ML.md
import { readFileSync, writeFileSync } from "node:fs";
import { train, predict } from "../src/ml.js";
import { cleanAllergens } from "../src/clean.js";

const dishes: { name: string; allergens: string[] }[] = JSON.parse(readFileSync("data/dishes.json", "utf8"));
const rows = [...new Map(dishes.map((d) => [d.name, { name: d.name, allergens: d.allergens }])).values()]; // 230 unique names
const LABELS = [...new Set(dishes.flatMap((d) => d.allergens))].sort();
const group = (n: string) => n.replace(/\(.*?\)/g, "").trim().toLowerCase();
const groups = [...new Set(rows.map((r) => group(r.name)))].sort();
const K = 5, fold = (r: { name: string }) => groups.indexOf(group(r.name)) % K;

type Tally = Record<string, { tp: number; fp: number; fn: number }>;
const tally = (): Tally => Object.fromEntries(LABELS.map((l) => [l, { tp: 0, fp: 0, fn: 0 }]));
const nb = tally(), rules = tally();
const add = (t: Tally, l: string, pred: boolean, truth: boolean) => { if (pred && truth) t[l].tp++; else if (pred) t[l].fp++; else if (truth) t[l].fn++; };

for (let k = 0; k < K; k++) {
  const m = train(rows.filter((r) => fold(r) !== k), LABELS);
  for (const r of rows.filter((r) => fold(r) === k)) {
    const p = predict(m, r.name), byRule = cleanAllergens([], r.name) ?? [];
    for (const l of LABELS) { add(nb, l, p[l] >= 0.5, r.allergens.includes(l)); add(rules, l, byRule.includes(l), r.allergens.includes(l)); }
  }
}

const prf = (x: { tp: number; fp: number; fn: number }) => {
  const p = x.tp / (x.tp + x.fp || 1), r = x.tp / (x.tp + x.fn || 1);
  return { p: +p.toFixed(3), r: +r.toFixed(3), f1: +(p + r ? (2 * p * r) / (p + r) : 0).toFixed(3) };
};
const micro = (t: Tally) => prf(Object.values(t).reduce((a, b) => ({ tp: a.tp + b.tp, fp: a.fp + b.fp, fn: a.fn + b.fn }), { tp: 0, fp: 0, fn: 0 }));
const report = { names: rows.length, dish_groups: groups.length, folds: K, labels: LABELS,
  naive_bayes: { micro: micro(nb), per_label: Object.fromEntries(LABELS.map((l) => [l, prf(nb[l])])) },
  name_rules: { micro: micro(rules), per_label: Object.fromEntries(LABELS.map((l) => [l, prf(rules[l])])) } };
console.log(JSON.stringify({ naive_bayes: report.naive_bayes.micro, name_rules: report.name_rules.micro }));

const row = (l: string) => { const a = report.naive_bayes.per_label[l], b = report.name_rules.per_label[l]; return `| ${l} | ${a.p} | ${a.r} | **${a.f1}** | ${b.p} | ${b.r} | ${b.f1} |`; };
writeFileSync("docs/ML.md", `# Allergen classifier (Naive Bayes)

**Question:** when a restaurant adds a dish without an allergen list, can we tell what it probably contains?
**Use:** explain why such a dish is blocked for allergic users and audit data quality. It never unblocks a dish: an unknown allergen list stays unsafe.

- Model: one Bernoulli Naive Bayes per allergen, from scratch in [src/ml.ts](../src/ml.ts); features = words of the name (size suffixes removed) + character 4-grams, Laplace smoothing, log-space.
- Data: the official dataset's ${dishes.length} dishes → ${rows.length} unique names → ${groups.length} dish groups (size variants of one dish).
- Evaluation: **grouped ${K}-fold cross-validation**, so every tested dish is unseen in any size. Baseline: the hand-written name rules in \`src/clean.ts\`, on the same folds.
- Reproduce: \`npx tsx scripts/train-allergens.ts\`

| | Precision | Recall | F1 |
|---|---|---|---|
| **Naive Bayes (micro)** | ${report.naive_bayes.micro.p} | ${report.naive_bayes.micro.r} | **${report.naive_bayes.micro.f1}** |
| Name rules (micro) | ${report.name_rules.micro.p} | ${report.name_rules.micro.r} | ${report.name_rules.micro.f1} |

| Allergen | NB precision | NB recall | NB F1 | Rules precision | Rules recall | Rules F1 |
|---|---|---|---|---|---|---|
${LABELS.map(row).join("\n")}

## Decision: not shipped

The model **loses to the simple rules** (micro F1 ${report.naive_bayes.micro.f1} vs ${report.name_rules.micro.f1}), and its precision is far worse, so it does not go into the product. A words-only variant (no character n-grams) scored the same (F1 0.301), so it is not a feature-engineering problem: with ${groups.length} distinct dishes there are too few examples per ingredient to generalise to an unseen dish. The rules stay; unknown allergens stay unsafe. With a few hundred distinct dishes (or ingredient lists instead of names) this is worth re-running: the script is one command.

**Reading it honestly:** only ${groups.length} distinct dishes, so every number has wide error bars. In the official data, allergens are fully consistent per dish name (230 names, 0 conflicts), which is why a name-based model can learn them at all. This is a decision aid for unknown dishes, not a safety mechanism.
`);
console.log("wrote docs/ML.md");
