// Pure rules. Enforced in the service layer, so no prompt (or injected text) can bypass them.
import type { User } from "./auth.js";

export type Dish = { id: string; name: string; diet: "veg" | "egg" | "nonveg"; jain: boolean; allergens: string[] | null; price: number };

export const HIGH_VALUE_LIMIT = 2000;

// Synonyms users type vs. tags in the data.
const ALIAS: Record<string, string> = {
  peanuts: "peanut", groundnut: "peanut", nuts: "tree_nut", "tree nut": "tree_nut", "tree nuts": "tree_nut", cashew: "tree_nut",
  almond: "tree_nut", milk: "dairy", lactose: "dairy", wheat: "gluten", eggs: "egg", prawn: "shellfish", shrimp: "shellfish", soya: "soy",
};
export const normAllergen = (a: string) => ALIAS[a.trim().toLowerCase()] ?? a.trim().toLowerCase();

export function dietViolation(diet: User["diet"], d: Dish): string | null {
  if (diet === "nonveg") return null;
  if (diet === "jain") return d.jain && d.diet === "veg" ? null : `${d.name} is not Jain-friendly`;
  if (diet === "eggetarian") return d.diet === "nonveg" ? `${d.name} is non-vegetarian` : null;
  return d.diet === "veg" ? null : `${d.name} is ${d.diet === "egg" ? "not vegetarian (contains egg)" : "non-vegetarian"}`;
}

export function allergenViolation(userAllergens: string[], d: Dish): string | null {
  // "nuts" in a profile means tree nuts AND peanuts: be conservative.
  const mine = new Set(userAllergens.flatMap((a) => (a.trim().toLowerCase() === "nuts" ? ["peanut", "tree_nut"] : [normAllergen(a)])));
  if (!mine.size) return null;
  if (d.allergens == null) return `${d.name} has no allergen information, so it can't be confirmed safe`;
  const hit = d.allergens.filter((a) => mine.has(a));
  return hit.length ? `${d.name} contains ${hit.join(", ")}` : null;
}

export function dishBlockReason(u: Pick<User, "diet" | "allergens">, d: Dish) {
  return allergenViolation(u.allergens, d) ?? dietViolation(u.diet, d);
}
