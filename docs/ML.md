# Allergen classifier (Naive Bayes)

**Question:** when a restaurant adds a dish without an allergen list, can we tell what it probably contains?
**Use:** explain why such a dish is blocked for allergic users and audit data quality. It never unblocks a dish: an unknown allergen list stays unsafe.

- Model: one Bernoulli Naive Bayes per allergen, from scratch in [src/ml.ts](../src/ml.ts); features = words of the name (size suffixes removed) + character 4-grams, Laplace smoothing, log-space.
- Data: the official dataset's 3000 dishes → 230 unique names → 46 dish groups (size variants of one dish).
- Evaluation: **grouped 5-fold cross-validation**, so every tested dish is unseen in any size. Baseline: the hand-written name rules in `src/clean.ts`, on the same folds.
- Reproduce: `npx tsx scripts/train-allergens.ts`

| | Precision | Recall | F1 |
|---|---|---|---|
| **Naive Bayes (micro)** | 0.253 | 0.388 | **0.306** |
| Name rules (micro) | 0.952 | 0.408 | 0.571 |

| Allergen | NB precision | NB recall | NB F1 | Rules precision | Rules recall | Rules F1 |
|---|---|---|---|---|---|---|
| dairy | 0.417 | 0.357 | **0.385** | 1 | 0.5 | 0.667 |
| egg | 0.167 | 0.5 | **0.25** | 1 | 0.5 | 0.667 |
| gluten | 0.714 | 0.417 | **0.526** | 0.857 | 0.5 | 0.632 |
| peanut | 0.111 | 0.167 | **0.133** | 1 | 0.167 | 0.286 |
| shellfish | 0.1 | 0.5 | **0.167** | 1 | 0.5 | 0.667 |
| soy | 0.308 | 0.667 | **0.421** | 1 | 0.5 | 0.667 |
| tree_nut | 0.083 | 0.2 | **0.118** | 0 | 0 | 0 |

## Decision: not shipped

The model **loses to the simple rules** (micro F1 0.306 vs 0.571), and its precision is far worse, so it does not go into the product. A words-only variant (no character n-grams) scored the same (F1 0.301), so it is not a feature-engineering problem: with 46 distinct dishes there are too few examples per ingredient to generalise to an unseen dish. The rules stay; unknown allergens stay unsafe. With a few hundred distinct dishes (or ingredient lists instead of names) this is worth re-running: the script is one command.

**Reading it honestly:** only 46 distinct dishes, so every number has wide error bars. In the official data, allergens are fully consistent per dish name (230 names, 0 conflicts), which is why a name-based model can learn them at all. This is a decision aid for unknown dishes, not a safety mechanism.
