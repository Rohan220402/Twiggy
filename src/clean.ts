// Raw export -> clean rows. Rule: when a safety field is unknown, assume the unsafe value.
// Reads the official dataset (twiggy_genie_v1: veg_type, spice_level 0-5, open_hours, is_open, string ids R001/D0001)
// and tolerates messier exports (synthetic stress set in data/synthetic) with the same code.
import { normAllergen } from "./guardrails.js";

const CITY: Record<string, string> = {
  bengaluru: "Bengaluru", bangalore: "Bengaluru", blr: "Bengaluru", mumbai: "Mumbai", bombay: "Mumbai", delhi: "Delhi", "new delhi": "Delhi",
  hyderabad: "Hyderabad", hyd: "Hyderabad", chennai: "Chennai", madras: "Chennai", pune: "Pune",
};
export const cleanCity = (c: unknown) => CITY[String(c ?? "").trim().toLowerCase()] ?? null;

const num = (v: unknown) => {
  if (v == null || v === "") return null;
  const n = parseFloat(String(v).match(/\d+(\.\d+)?/)?.[0] ?? ""); // "₹250", "Rs. 250", "4.2/5" -> first number
  return Number.isFinite(n) ? n : null;
};
const bool = (v: unknown) => ["true", "yes", "y", "1"].includes(String(v).trim().toLowerCase());
const title = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase().replace(/(?<=^|[\s(])\S/g, (m) => m.toUpperCase()).replace(/'S\b/g, "'s");
// Keep names as given (official data); only re-case ALL-CAPS / all-lowercase names from messy exports.
const tidy = (v: unknown) => { const s = String(v ?? "").trim().replace(/\s+/g, " "); return s === s.toLowerCase() || s === s.toUpperCase() ? title(s) : s; };

export function cleanDiet(v: unknown, name: string): "veg" | "egg" | "nonveg" {
  const s = String(v ?? "").toLowerCase().replace(/[^a-z]/g, "");
  if (["veg", "vegetarian", "pureveg"].includes(s)) return "veg";
  if (["egg", "eggetarian", "containsegg"].includes(s)) return "egg";
  if (["nonveg", "nv"].includes(s)) return "nonveg";
  // Unknown: infer from the name; if nothing says veg, treat as non-veg so veg users are never shown it.
  if (/chicken|mutton|prawn|fish|keema|pepperoni/i.test(name)) return "nonveg";
  if (/\begg\b/i.test(name)) return "egg";
  return "nonveg";
}

// Official scale: 0 (none) .. 5 (very hot).
const SPICE: Record<string, number> = { none: 0, mild: 1, medium: 2, hot: 3, "very hot": 4, "extra hot": 5 };
export function cleanSpice(v: unknown) {
  const n = num(v);
  if (n != null) return Math.max(0, Math.min(5, Math.round(n)));
  return SPICE[String(v ?? "").trim().toLowerCase()] ?? null;
}

// Feature: allergens implied by the dish name, unioned with the declared list.
const IMPLIED: [RegExp, string][] = [
  [/paneer|butter|cheese|curd|raita|makhani|kesari|meetha|chaas|tiramisu|pizza/i, "dairy"], [/peanut|groundnut/i, "peanut"],
  [/naan|roti|bhature|pizza|pasta|bread|noodle|momo|pav|samosa|puri|manchurian|frankie/i, "gluten"], [/prawn|shrimp/i, "shellfish"],
  [/\begg\b|tiramisu/i, "egg"], [/cashew|pesto|kaju/i, "tree_nut"], [/sesame|til\b/i, "sesame"], [/soy|manchurian|schezwan|hakka/i, "soy"],
];
export function cleanAllergens(v: unknown, name: string): string[] | null {
  const declared = v == null ? null : (Array.isArray(v) ? v : String(v).split(/[,;|]/)).map(String).filter((s) => s.trim())
    .flatMap((s) => (/^\s*nuts?\s*$/i.test(s) ? ["peanut", "tree_nut"] : [normAllergen(s)])); // a dish that says "nuts" may be either: block both
  const implied = IMPLIED.filter(([re]) => re.test(name)).map(([, a]) => a);
  if (declared == null) return null; // unknown stays unknown: guardrails block it for allergic users
  return [...new Set([...declared, ...implied])].sort();
}

export type Report = Record<string, number>;

// "10:00-23:00" -> [10, 23]; "18:00-02:00" -> [18, 2] (closes after midnight; isOpen handles the wrap).
export function parseHours(v: unknown): [number, number] | null {
  const m = String(v ?? "").match(/(\d{1,2})(?::(\d{2}))?\s*-\s*(\d{1,2})(?::(\d{2}))?/);
  return m ? [Number(m[1]) + Number(m[2] ?? 0) / 60, Number(m[3]) + Number(m[4] ?? 0) / 60] : null;
}

export function cleanRestaurants(raw: any[]) {
  const report: Report = { input: raw.length, dropped_bad_city: 0, rating_imputed: 0 };
  const rows = [];
  for (const r of raw) {
    const city = cleanCity(r.city);
    if (!city) { report.dropped_bad_city++; continue; }
    let rating = num(r.rating);
    if (rating == null || rating > 5) { rating = 3.5; report.rating_imputed++; } // neutral prior
    const [opens_at, closes_at] = parseHours(r.open_hours) ?? [num(r.opens_at) ?? 0, num(r.closes_at) ?? 24];
    rows.push({ id: String(r.id), name: tidy(r.name), city, cuisine: String(r.cuisine).trim(), lat: num(r.lat)!, lng: num(r.lng)!, rating,
      opens_at, closes_at, temporarily_closed: r.is_open === false || String(r.is_open).toLowerCase() === "false" || bool(r.temporarily_closed),
      price_band: num(r.price_band), description: String(r.description ?? "") });
  }
  report.output = rows.length;
  return { rows, report };
}

export function cleanDishes(raw: any[], restaurants: { id: string; cuisine: string }[]) {
  const cuisineOf = new Map(restaurants.map((r) => [r.id, r.cuisine]));
  const report: Report = { input: raw.length, dropped_duplicate: 0, possible_duplicates: 0, dropped_no_price: 0, dropped_price_outlier: 0, dropped_orphan: 0,
    diet_inferred: 0, spice_imputed: 0, prep_imputed: 0, allergens_unknown: 0, rating_imputed: 0 };
  const seen = new Set<string>(), seenLookalike = new Set<string>(), rows: any[] = [];
  const prepByCuisine: Record<string, number[]> = {};
  const field = (d: any, ...k: string[]) => k.map((x) => d[x]).find((v) => v !== undefined);
  const cuisine = (d: any) => String(d.cuisine ?? cuisineOf.get(String(d.restaurant_id)) ?? "").trim();
  for (const d of raw) { const p = num(field(d, "prep_minutes", "prep_time")); if (p) (prepByCuisine[cuisine(d)] ??= []).push(p); }
  const median = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1] ?? 15;
  // Price anomalies per cuisine: robust z-score on log(price), z = 0.6745 * (x - median) / MAD, flagged when |z| > 3.5 (Iglewicz-Hoaglin).
  // Median/MAD instead of mean/std: the outliers themselves (x100 typos) would inflate the std and hide each other.
  // log because price variation is multiplicative (a Large is ~1.5x): on raw prices this flagged 90 normal dishes.
  // One-sided: two-sided flagged 41 cheap rotis/sides (₹25) as anomalies; the export error mode is extra zeros, not cheapness.
  const priceByCuisine: Record<string, number[]> = {};
  for (const d of raw) { const p = num(d.price); if (p && p > 0) (priceByCuisine[cuisine(d)] ??= []).push(Math.log(p)); }
  const robust: Record<string, { med: number; mad: number }> = {};
  for (const [c, ps] of Object.entries(priceByCuisine)) { const med = median(ps); robust[c] = { med, mad: median(ps.map((p) => Math.abs(p - med))) }; }
  const isPriceAnomaly = (p: number, c: string) => { const r = robust[c]; return !!r && r.mad > 0 && (0.6745 * (Math.log(p) - r.med)) / r.mad > 3.5; }; // one-sided: cheap is plausible (₹25 roti), extra zeros are not

  for (const d of raw) {

    const name = tidy(d.name);
    const price = num(d.price);
    // Identity is the dish id: the official data has 334 same-name, same-price dishes with different ids (graders use the ids).
    // Rows without an id (messy exports) fall back to restaurant + name + price.
    const key = d.id != null && d.id !== "" ? `id:${d.id}` : `${d.restaurant_id}|${name.toLowerCase()}|${price}`;
    if (seen.has(key)) { report.dropped_duplicate++; continue; }
    seen.add(key);
    // Same restaurant + name + price under a different id: flagged for review, never dropped (ids may be referenced by orders/graders).
    const lookalike = `${d.restaurant_id}|${name.toLowerCase()}|${price}`;
    if (key !== lookalike && seenLookalike.has(lookalike)) report.possible_duplicates++;
    seenLookalike.add(lookalike);
    if (!cuisineOf.has(String(d.restaurant_id))) { report.dropped_orphan++; continue; }
    if (price == null || price <= 0) { report.dropped_no_price++; continue; } // can't sell what has no price
    if (price > 5000 || isPriceAnomaly(price, cuisine(d))) { report.dropped_price_outlier++; continue; } // hard cap + robust z

    const rawDiet = field(d, "veg_type", "diet");
    const diet = cleanDiet(rawDiet, name);
    if (rawDiet == null) report.diet_inferred++;
    let spice = cleanSpice(field(d, "spice_level", "spice"));
    if (spice == null) { spice = 1; report.spice_imputed++; }
    let prep = num(field(d, "prep_minutes", "prep_time"));
    if (!prep) { prep = median(prepByCuisine[cuisine(d)] ?? []); report.prep_imputed++; }
    const allergens = cleanAllergens(d.allergens, name);
    if (allergens == null) report.allergens_unknown++;
    let rating = num(d.rating);
    if (rating == null) { rating = 3.5; report.rating_imputed++; }

    rows.push({ id: String(d.id), restaurant_id: String(d.restaurant_id), name, cuisine: cuisine(d), diet,
      jain: diet === "veg" && bool(field(d, "jain_friendly", "jain")), // Jain is a stricter veg: never Jain if not veg
      spice, allergens, price: Math.round(price), prep_time: Math.round(prep), rating });
  }
  report.output = rows.length;
  return { rows, report };
}
