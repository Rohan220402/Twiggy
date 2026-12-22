// "What should I eat right now?" from the time of day in IST and the live weather in the user's city.
// Weather: Open-Meteo, then wttr.in (both free, no key), cached 15 min per city (failures 2 min); if both fail, time only.
// Rules map a moment to REAL dish names from the official dataset, then the normal search runs for this user, so every
// pick is a dish that exists, is open, and passes their diet and allergens. Nothing here can invent a dish.
import type { User } from "./auth.js";
import { searchRestaurants } from "./commerce.js";

export type Weather = { temp_c: number; condition: "rain" | "clear" | "cloudy" | "storm"; source: "open-meteo" | "wttr.in" };
const cache = new Map<string, { at: number; w: Weather | null }>();

export async function weatherAt(lat: number, lng: number): Promise<Weather | null> {
  const key = `${lat.toFixed(2)},${lng.toFixed(2)}`, hit = cache.get(key);
  // Successes are cached 15 min; failures only 2 min, so one slow response doesn't hide the weather for a quarter hour.
  if (hit && Date.now() - hit.at < (hit.w ? 15 : 2) * 60_000) return hit.w;
  // Open-Meteo first; on Render's shared IPs it can answer with an error body instead of data (seen live: no `current`),
  // so fall back to wttr.in (also free, no key). Either failing just means time-only suggestions.
  const w = (await openMeteo(lat, lng)) ?? (await wttr(lat, lng));
  cache.set(key, { at: Date.now(), w });
  return w;
}

async function openMeteo(lat: number, lng: number): Promise<Weather | null> {
  try {
    const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,precipitation,weather_code`,
      { signal: AbortSignal.timeout(4000) });
    const j = await r.json(), c = j?.current;
    if (!r.ok || !c) { console.warn(`[weather] open-meteo ${r.status}: ${JSON.stringify(j).slice(0, 160)}`); return null; }
    const code: number = c.weather_code; // WMO: 51-67 drizzle/rain, 80-82 showers, 95-99 thunderstorm
    return { temp_c: Math.round(c.temperature_2m), source: "open-meteo",
      condition: code >= 95 ? "storm" : (code >= 51 && code <= 67) || (code >= 80 && code <= 82) || c.precipitation > 0 ? "rain" : code >= 2 ? "cloudy" : "clear" };
  } catch (e) { console.warn(`[weather] open-meteo failed: ${(e as Error).message?.slice(0, 120)}`); return null; }
}

async function wttr(lat: number, lng: number): Promise<Weather | null> {
  try {
    const r = await fetch(`https://wttr.in/${lat},${lng}?format=j1`, { signal: AbortSignal.timeout(5000), headers: { "user-agent": "twiggy-genie" } });
    const c = (await r.json())?.current_condition?.[0];
    if (!r.ok || !c) { console.warn(`[weather] wttr.in ${r.status}`); return null; }
    const code = Number(c.weatherCode); // WWO codes: 200 / 386-395 thunder; 176, 263-321, 353-359 rain/drizzle
    return { temp_c: Math.round(Number(c.temp_C)), source: "wttr.in",
      condition: code === 200 || (code >= 386 && code <= 395) ? "storm" : code === 176 || (code >= 263 && code <= 321) || (code >= 353 && code <= 359) ? "rain" : code >= 116 ? "cloudy" : "clear" };
  } catch (e) { console.warn(`[weather] wttr.in failed: ${(e as Error).message?.slice(0, 120)}`); return null; }
}

export const istHour = (now = new Date()) => (now.getUTCHours() + now.getUTCMinutes() / 60 + 5.5) % 24;

// Pure rules (tested): weather first (it's the stronger signal), then the meal for this time of day.
export function moment(hour: number, w: Weather | null): { label: string; dishes: string[] } {
  const meal = hour >= 6 && hour < 11 ? { label: "breakfast", dishes: ["Idli Sambar", "Masala Dosa", "Rava Upma", "Aloo Paratha"] }
    : hour >= 11 && hour < 16 ? { label: "lunch", dishes: ["Veg Thali", "Veg Dum Biryani", "Hyderabadi Chicken Biryani", "Dal Makhani"] }
    : hour >= 16 && hour < 19 ? { label: "evening snack", dishes: ["Pani Puri", "Bhel Puri", "Vada Pav", "Dabeli"] }
    : hour >= 19 && hour < 23 ? { label: "dinner", dishes: ["Paneer Butter Masala", "Dal Makhani", "Butter Chicken", "Veg Dum Biryani"] }
    : { label: "late night", dishes: ["Chicken Kathi Roll", "Egg Fried Rice", "Chocolate Brownie", "Masala Dosa"] };
  if (w?.condition === "rain" || w?.condition === "storm") return { label: `rainy ${meal.label}`, dishes: ["Pav Bhaji", "Vada Pav", "Medu Vada", "Masala Dosa", ...meal.dishes] };
  if (w && w.temp_c >= 32) return { label: `hot ${meal.label}`, dishes: ["Fruit Custard", "Quinoa Salad", "Lemon Rice", "Rasmalai", ...meal.dishes] };
  if (w && w.temp_c <= 18) return { label: `chilly ${meal.label}`, dishes: ["Dal Makhani", "Rogan Josh", "Gulab Jamun", ...meal.dishes] };
  return meal;
}

const CITY_LATLNG: Record<string, [number, number]> = {
  Bengaluru: [12.9716, 77.5946], Mumbai: [19.076, 72.8777], Delhi: [28.6139, 77.209], Hyderabad: [17.385, 78.4867], Chennai: [13.0827, 80.2707], Pune: [18.5204, 73.8567],
};

export async function suggestForNow(u: User, now = new Date()) {
  const [lat, lng] = CITY_LATLNG[u.city] ?? [u.lat, u.lng];
  const w = await weatherAt(lat, lng);
  const m = moment(istHour(now), w);
  const picks = [];
  for (const dish of [...new Set(m.dishes)]) {
    if (picks.length >= 3) break;
    const best = (await searchRestaurants(u, { query: dish, limit: 1 })).results?.[0];
    const d = best?.matching_dishes?.[0];
    if (d) picks.push({ dish_id: d.id, dish: d.name, restaurant_id: best.id, restaurant: best.name, price: d.price, spice: d.spice, eta_minutes: d.eta_minutes });
  }
  // The themed list can be fully blocked by the profile (e.g. dairy allergy at dinner): top up with the best safe dishes nearby.
  if (picks.length < 3) for (const r of (await searchRestaurants(u, { limit: 5 })).results ?? []) {
    const d = r.matching_dishes[0];
    if (picks.length < 3 && d && !picks.some((p) => p.dish_id === d.id)) picks.push({ dish_id: d.id, dish: d.name, restaurant_id: r.id, restaurant: r.name, price: d.price, spice: d.spice, eta_minutes: d.eta_minutes });
  }
  const time = now.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });
  return { city: u.city, local_time: time, weather: w, moment: m.label, picks,
    why: `${m.label} in ${u.city} at ${time}${w ? `, ${w.temp_c}°C and ${w.condition}` : " (weather unavailable)"}` };
}
