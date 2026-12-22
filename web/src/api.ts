// Tiny client for the Twiggy REST API. The token is the same bearer token an MCP client would use.
export const TOKEN_KEY = "genie.token";
export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t: string | null) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(path, { ...init, headers: { "content-type": "application/json", authorization: `Bearer ${getToken()}`, ...init.headers } });
  const body = await r.json().catch(() => ({}));
  if (r.status === 401) { setToken(null); location.reload(); }
  if (!r.ok) throw Object.assign(new Error(body.message ?? body.error ?? r.statusText), { code: body.error });
  return body as T;
}

export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";
export type Me = { name: string; diet: Diet; allergens: string[]; budget: number; city: string };
export type Cart = {
  restaurant: { id: string; name: string; cuisine: string; open: boolean } | null;
  items: { dish_id: string; name: string; qty: number; unit_price: number; line_total: number; for?: string; for_diet?: string }[];
  total: number; budget: number; over_budget: boolean; eta_minutes?: number; warnings: string[];
};
export type Order = { order_id: number; restaurant_name?: string; status: string; total: number; eta_minutes: number; minutes_remaining?: number;
  items: { name: string; qty: number; unit_price: number }[] };

export const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
