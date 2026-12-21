// Raw export -> clean rows. Rule: when a safety field is unknown, assume the unsafe value.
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

const SPICE: Record<string, number> = { mild: 0, medium: 1, hot: 2, "extra hot": 3 };
export function cleanSpice(v: unknown) {
  const n = num(v);
  if (n != null) return Math.max(0, Math.min(3, Math.round(n)));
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

export function cleanRestaurants(raw: any[]) {
  const report: Report = { input: raw.length, dropped_bad_city: 0, rating_imputed: 0 };
  const rows = [];
  for (const r of raw) {
    const city = cleanCity(r.city);
    if (!city) { report.dropped_bad_city++; continue; }
    let rating = num(r.rating);
    if (rating == null || rating > 5) { rating = 3.5; report.rating_imputed++; } // neutral prior
    rows.push({ id: r.id, name: title(r.name), city, cuisine: String(r.cuisine).trim(), lat: num(r.lat)!, lng: num(r.lng)!, rating,
      opens_at: num(r.opens_at) ?? 0, closes_at: num(r.closes_at) ?? 24, temporarily_closed: bool(r.temporarily_closed), description: String(r.description ?? "") });
  }
  report.output = rows.length;
  return { rows, report };
}

export function cleanDishes(raw: any[], restaurantIds: Set<number>) {
  const report: Report = { input: raw.length, dropped_duplicate: 0, dropped_no_price: 0, dropped_price_outlier: 0, dropped_orphan: 0,
    diet_inferred: 0, spice_imputed: 0, prep_imputed: 0, allergens_unknown: 0, rating_imputed: 0 };
  const seen = new Set<string>(), rows: any[] = [];
  const prepByCuisine: Record<string, number[]> = {};
  for (const d of raw) { const p = num(d.prep_time); if (p) (prepByCuisine[d.cuisine] ??= []).push(p); }
  const median = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1] ?? 15;

  for (const d of raw) {
    const name = title(String(d.name ?? ""));
    const price = num(d.price);
    const key = `${d.restaurant_id}|${name.toLowerCase()}|${price}`;
    if (seen.has(key)) { report.dropped_duplicate++; continue; }
    seen.add(key);
    if (!restaurantIds.has(d.restaurant_id)) { report.dropped_orphan++; continue; }
    if (price == null || price <= 0) { report.dropped_no_price++; continue; } // can't sell what has no price
    if (price > 5000) { report.dropped_price_outlier++; continue; }

    const diet = cleanDiet(d.diet, name);
    if (d.diet == null) report.diet_inferred++;
    let spice = cleanSpice(d.spice);
    if (spice == null) { spice = 1; report.spice_imputed++; }
    let prep = num(d.prep_time);
    if (!prep) { prep = median(prepByCuisine[d.cuisine] ?? []); report.prep_imputed++; }
    const allergens = cleanAllergens(d.allergens, name);
    if (allergens == null) report.allergens_unknown++;
    let rating = num(d.rating);
    if (rating == null) { rating = 3.5; report.rating_imputed++; }

    rows.push({ id: d.id, restaurant_id: d.restaurant_id, name, cuisine: String(d.cuisine).trim(), diet,
      jain: diet === "veg" && bool(d.jain), // Jain is a stricter veg: never Jain if not veg
      spice, allergens, price: Math.round(price), prep_time: Math.round(prep), rating });
  }
  report.output = rows.length;
  return { rows, report };
}
