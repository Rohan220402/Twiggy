// Pure rules. Enforced in the service layer, so no prompt (or injected text) can bypass them.
import type { User } from "./auth.js";

export type Dish = { id: string; name: string; diet: "veg" | "egg" | "nonveg"; jain: boolean; allergens: string[] | null; price: number };

export const HIGH_VALUE_LIMIT = 2000;

// The only allergen tags the dataset has. Anything else a user names can't be checked: see untrackedAllergens.
export const KNOWN_ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "egg", "soy", "shellfish"];
// What people type -> data tags. "nut" means BOTH nut tags (conservative), like a dish that just says "nuts".
const ALIAS: Record<string, string[]> = {
  groundnut: ["peanut"], nut: ["peanut", "tree_nut"], "tree nut": ["tree_nut"], cashew: ["tree_nut"], almond: ["tree_nut"], pistachio: ["tree_nut"],
  walnut: ["tree_nut"], kaju: ["tree_nut"], badam: ["tree_nut"], milk: ["dairy"], lactose: ["dairy"], cheese: ["dairy"], paneer: ["dairy"], ghee: ["dairy"],
  wheat: ["gluten"], maida: ["gluten"], atta: ["gluten"], prawn: ["shellfish"], shrimp: ["shellfish"], crab: ["shellfish"], lobster: ["shellfish"],
  seafood: ["shellfish"], "shell fish": ["shellfish"], soya: ["soy"], soybean: ["soy"], anda: ["egg"],
};
// "Peanut allergy", "lactose intolerant", "dairy-free", "Tree-nuts", "allergic to prawns" -> data tags.
export function allergenTags(a: string): string[] {
  const k = a.toLowerCase().replace(/[_-]+/g, " ").replace(/\b(allerg(y|ies|ic)|intoleran(t|ce)|free|products?|to)\b/g, " ").replace(/\s+/g, " ").trim();
  for (const c of [k, k.replace(/s$/, "")]) {
    if (ALIAS[c]) return ALIAS[c];
    if (KNOWN_ALLERGENS.includes(c.replace(/ /g, "_"))) return [c.replace(/ /g, "_")];
  }
  return k ? [k.replace(/ /g, "_")] : [];
}
export const normAllergen = (a: string) => allergenTags(a)[0] ?? "";
// Allergens the user named that our data doesn't tag (e.g. sesame, fish): we can't promise a dish is free of them.
export const untrackedAllergens = (list: string[]) => [...new Set(list.flatMap(allergenTags))].filter((t) => !KNOWN_ALLERGENS.includes(t));

export function dietViolation(diet: User["diet"], d: Dish): string | null {
  if (diet === "nonveg") return null;
  if (diet === "jain") return d.jain && d.diet === "veg" ? null : `${d.name} is not Jain-friendly`;
  if (diet === "eggetarian") return d.diet === "nonveg" ? `${d.name} is non-vegetarian` : null;
  return d.diet === "veg" ? null : `${d.name} is ${d.diet === "egg" ? "not vegetarian (contains egg)" : "non-vegetarian"}`;
}

export function allergenViolation(userAllergens: string[], d: Dish): string | null {
  const mine = new Set(userAllergens.flatMap(allergenTags)); // "nuts" -> peanut AND tree_nut
  if (!mine.size) return null;
  if (d.allergens == null) return `${d.name} has no allergen information, so it can't be confirmed safe`;
  const hit = d.allergens.filter((a) => mine.has(a));
  return hit.length ? `${d.name} contains ${hit.join(", ")}` : null;
}

export function dishBlockReason(u: Pick<User, "diet" | "allergens">, d: Dish) {
  return allergenViolation(u.allergens, d) ?? dietViolation(u.diet, d);
}
