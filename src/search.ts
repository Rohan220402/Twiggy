// Typo-tolerant dish search. Users (and models) write "biriyani", "panner tika", "chole bature"; SQL LIKE finds nothing.
//
//   index:  inverted index  trigram -> posting list of doc ids        (build O(total chars), lookup O(1) per gram)
//   recall: candidates = union of postings of the query's trigrams    (only docs sharing a trigram get scored)
//   score:  per query word, best similarity to any word of the doc, where
//           similarity = max(trigram Dice, 1 - DamerauLevenshtein / maxLen)   (handles both "biriyani" and "tika")
//           words are weighted by IDF, so a rare word ("bhature") matters more than a common one ("masala")
//   rank:   top-k with a binary min-heap                              (O(n log k) instead of sorting all n)
//
// Pure module: no DB, no I/O. Built once per process from the dish rows (3,000 docs, a few ms).

export const normalize = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
const STOP = new Set(["a", "an", "the", "some", "me", "i", "want", "get", "order", "please", "for", "with", "and", "of", "food", "dish", "something"]);
const words = (s: string) => normalize(s).split(" ").filter((w) => w && !STOP.has(w));
const trigrams = (w: string) => { const p = ` ${w} `, g = new Set<string>(); for (let i = 0; i + 3 <= p.length; i++) g.add(p.slice(i, i + 3)); return g; };

// Optimal-string-alignment Damerau-Levenshtein: insert, delete, substitute, swap two adjacent letters. O(|a|*|b|) DP.
export function editDistance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  return d[a.length][b.length];
}

const dice = (a: Set<string>, b: Set<string>) => { let n = 0; for (const g of a) if (b.has(g)) n++; return (2 * n) / (a.size + b.size); };
export function wordSimilarity(q: string, w: string) {
  if (q === w) return 1;
  if (w.startsWith(q) && q.length >= 4) return 0.95; // "chick" -> "chicken"
  return Math.max(dice(trigrams(q), trigrams(w)), 1 - editDistance(q, w) / Math.max(q.length, w.length));
}

// Fixed-capacity min-heap: keeps the k best scores seen so far; the root is the worst of them, evicted first.
export class TopK<T> {
  private h: { s: number; v: T }[] = [];
  constructor(private k: number) {}
  push(s: number, v: T) {
    if (this.h.length < this.k) { this.h.push({ s, v }); this.up(this.h.length - 1); }
    else if (s > this.h[0].s) { this.h[0] = { s, v }; this.down(0); }
  }
  sorted() { return [...this.h].sort((a, b) => b.s - a.s); }
  private up(i: number) { while (i > 0) { const p = (i - 1) >> 1; if (this.h[p].s <= this.h[i].s) break; [this.h[p], this.h[i]] = [this.h[i], this.h[p]]; i = p; } }
  private down(i: number) {
    for (;;) {
      const l = 2 * i + 1, r = l + 1; let m = i;
      if (l < this.h.length && this.h[l].s < this.h[m].s) m = l;
      if (r < this.h.length && this.h[r].s < this.h[m].s) m = r;
      if (m === i) return;
      [this.h[m], this.h[i]] = [this.h[i], this.h[m]]; i = m;
    }
  }
}

type Doc = { id: string; words: string[] };
export class FuzzyIndex {
  private docs: Doc[] = [];
  private postings = new Map<string, number[]>(); // trigram -> doc indexes
  private wordDf = new Map<string, number>();     // word -> number of docs containing it (for IDF)

  constructor(items: { id: string; text: string }[]) {
    for (const { id, text } of items) {
      const ws = [...new Set(words(text))], i = this.docs.push({ id, words: ws }) - 1;
      for (const w of ws) {
        this.wordDf.set(w, (this.wordDf.get(w) ?? 0) + 1);
        for (const g of trigrams(w)) { const p = this.postings.get(g); if (!p) this.postings.set(g, [i]); else if (p[p.length - 1] !== i) p.push(i); }
      }
    }
  }

  // IDF of a query word = IDF of the closest indexed word (a typo has df 0, but its intended word does not).
  private idf(q: string) {
    let best = 0, df = 1;
    for (const [w, n] of this.wordDf) { const s = wordSimilarity(q, w); if (s > best) { best = s; df = n; } }
    return Math.log(1 + this.docs.length / df);
  }

  search(query: string, k = 200, minScore = 0.72): { id: string; score: number }[] {
    const qs = [...new Set(words(query))];
    if (!qs.length) return [];
    const cand = new Set<number>();
    for (const q of qs) for (const g of trigrams(q)) for (const i of this.postings.get(g) ?? []) cand.add(i);
    const weights = qs.map((q) => this.idf(q)), total = weights.reduce((a, b) => a + b, 0);
    const top = new TopK<string>(k);
    for (const i of cand) {
      const d = this.docs[i];
      let s = 0;
      qs.forEach((q, j) => { let best = 0; for (const w of d.words) best = Math.max(best, wordSimilarity(q, w)); s += weights[j] * best; });
      s /= total;
      if (s >= minScore) top.push(s, d.id);
    }
    return top.sorted().map(({ s, v }) => ({ id: v, score: +s.toFixed(3) }));
  }
}
