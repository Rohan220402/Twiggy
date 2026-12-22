// Allergen prediction from a dish name: one Bernoulli Naive Bayes classifier per allergen, written from scratch.
//
// Question: when a restaurant uploads a dish with no allergen list, can we predict what it contains?
// Answer (scripts/train-allergens.ts, docs/ML.md): not with 46 distinct dishes. Grouped cross-validation F1 0.31 vs 0.57 for
// the hand-written name rules, so this is NOT used at runtime. Even if it were, it could only explain a block, never lift one.
//
// Features: words of the name without size suffixes ("Paneer Tikka (Large)" -> paneer, tikka) plus character 4-grams of
// each word, so unseen spellings of known ingredients ("panir") still carry signal.
// Model: P(allergen | features) with Laplace smoothing; log-space to avoid underflow.

const SIZE = /\((large|regular|half|combo|special|small|medium|family)\)/gi;
export function features(name: string): string[] {
  const ws = name.replace(SIZE, " ").toLowerCase().replace(/[^a-z ]+/g, " ").split(/\s+/).filter((w) => w.length > 1);
  const f = new Set<string>();
  for (const w of ws) { f.add(`w:${w}`); const p = `^${w}$`; for (let i = 0; i + 4 <= p.length; i++) f.add(`c:${p.slice(i, i + 4)}`); }
  return [...f];
}

export type Model = { labels: string[]; vocab: string[]; n: number; pos: Record<string, number>; count: Record<string, Record<string, [number, number]>> };

// count[label][feature] = [docs with label having feature, docs without label having feature]
export function train(rows: { name: string; allergens: string[] }[], labels: string[]): Model {
  const vocab = new Set<string>(), pos: Record<string, number> = {}, count: Model["count"] = {};
  const X = rows.map((r) => features(r.name));
  X.forEach((fs) => fs.forEach((f) => vocab.add(f)));
  for (const l of labels) {
    pos[l] = 0; count[l] = {};
    rows.forEach((r, i) => {
      const y = r.allergens.includes(l); if (y) pos[l]++;
      for (const f of X[i]) { const c = (count[l][f] ??= [0, 0]); c[y ? 0 : 1]++; }
    });
  }
  return { labels, vocab: [...vocab], n: rows.length, pos, count };
}

// Bernoulli NB over the features present in this name (absent features are ignored: names are short and sparse).
export function predict(m: Model, name: string): Record<string, number> {
  const fs = features(name).filter((f) => m.count[m.labels[0]][f] || m.labels.some((l) => m.count[l][f]));
  const out: Record<string, number> = {};
  for (const l of m.labels) {
    const p1 = m.pos[l], p0 = m.n - p1;
    let lo = Math.log((p1 + 1) / (m.n + 2)) - Math.log((p0 + 1) / (m.n + 2));
    for (const f of fs) { const [a, b] = m.count[l][f] ?? [0, 0]; lo += Math.log((a + 1) / (p1 + 2)) - Math.log((b + 1) / (p0 + 2)); }
    out[l] = 1 / (1 + Math.exp(-lo));
  }
  return out;
}

export const likely = (m: Model, name: string, threshold = 0.5) =>
  Object.entries(predict(m, name)).filter(([, p]) => p >= threshold).sort((a, b) => b[1] - a[1]).map(([l]) => l);
