// "Pick the best dish" as code, not as the model's judgement call.
//
// Engineered features per candidate dish:
//   match   how well it matches the user's words (fuzzy search score, 1 when there was no text query)
//   rating  dish rating
//   eta     delivery minutes = prep + haversine distance / speed + handoff        (lower is better)
//   price   rupees                                                              (lower is better)
// Each feature is min-max scaled to [0, 1] across THIS result set (so "fast" means fast relative to the alternatives the
// user is actually choosing between), "lower is better" features are inverted, then a weighted sum gives rank_score.
// Min-max (not z-score) because the features are bounded, the sets are small, and a 0..1 score is easy to explain.

export const WEIGHTS = { match: 0.35, rating: 0.3, eta: 0.2, price: 0.15 } as const;
export type Features = { match: number; rating: number; eta: number; price: number };

export function minMax(xs: number[]): (x: number) => number {
  const lo = Math.min(...xs), hi = Math.max(...xs);
  return (x) => (hi === lo ? 1 : (x - lo) / (hi - lo)); // all equal: nobody is worse, everyone gets full marks
}

export function rankScores(items: Features[]): number[] {
  if (!items.length) return [];
  const s = {
    match: minMax(items.map((i) => i.match)), rating: minMax(items.map((i) => i.rating)),
    eta: minMax(items.map((i) => i.eta)), price: minMax(items.map((i) => i.price)),
  };
  return items.map((i) => +(WEIGHTS.match * s.match(i.match) + WEIGHTS.rating * s.rating(i.rating)
    + WEIGHTS.eta * (1 - s.eta(i.eta)) + WEIGHTS.price * (1 - s.price(i.price))).toFixed(3));
}
