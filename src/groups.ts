// Group orders from a shared link. The host makes a link for one restaurant; friends open it (no account), say who they
// are (name, diet, allergies) and add their own dishes. Each guest item goes through the normal addToCart guardrails with
// the GUEST's profile and lands in the HOST's cart. Guests can't preview or place: only the host can, after their own yes,
// and a guest's change invalidates any earlier preview (cart hash), so the host always sees guest items before ordering.
// The unguessable code is the capability (96 random bits, expires in 3 hours).
import { randomBytes } from "node:crypto";
import { query } from "./db.js";
import type { User } from "./auth.js";
import { AppError, addToCart, getMenu, viewCart, type Person } from "./commerce.js";

const TTL_MIN = 180, MAX_GUEST_ITEMS = 30, MAX_QTY = 10;

export async function createGroupLink(u: User, restaurantId?: string) {
  const rid = restaurantId ?? (await viewCart(u)).restaurant?.id;
  if (!rid) throw new AppError("NO_RESTAURANT", "Pick a restaurant first (add a dish to the cart or pass restaurant_id), then make the link.");
  const menu = await getMenu(u, rid); // 404s for an unknown restaurant
  const { rows } = await query("select city from restaurants where id=$1", [rid]);
  if (rows[0].city !== u.city) throw new AppError("OUT_OF_DELIVERY_AREA", `${menu.restaurant.name} is in ${rows[0].city}; you're in ${u.city}.`, 422);
  if (!menu.restaurant.open) throw new AppError("RESTAURANT_CLOSED", "This restaurant is closed right now.", 409);
  const code = randomBytes(12).toString("base64url");
  await query(`insert into group_links (code, user_id, restaurant_id, expires_at) values ($1,$2,$3, now() + interval '${TTL_MIN} minutes')`, [code, u.id, rid]);
  return { code, path: `/join/${code}`, restaurant: { id: rid, name: menu.restaurant.name }, expires_in_minutes: TTL_MIN,
    note: "Share the link. Friends add their own dishes (checked against their own diet and allergies); you see them in your cart and place the order." };
}

async function group(code: string) {
  const { rows } = await query("select g.restaurant_id, g.expires_at, u.* from group_links g join users u on u.id=g.user_id where g.code=$1", [code]);
  if (!rows[0] || new Date(rows[0].expires_at) < new Date()) throw new AppError("GROUP_NOT_FOUND", "This group link is invalid or has expired. Ask for a new one.", 404);
  const { restaurant_id, expires_at, ...host } = rows[0];
  return { host: host as User, restaurantId: restaurant_id as string };
}

const mine = async (code: string, name: string) => {
  const { host } = await group(code);
  return (await viewCart(host)).items.filter((i: any) => i.for === name);
};

// What a guest sees: the host's first name, the restaurant, and its menu judged against THE GUEST's diet and allergies.
export async function groupView(code: string, guest?: Person) {
  const { host, restaurantId } = await group(code);
  const menu = await getMenu(guest ? { ...host, diet: guest.diet, allergens: guest.allergens ?? [] } : host, restaurantId);
  return { host: host.name.split(" ")[0] || "Your friend", restaurant: menu.restaurant, dishes: guest ? menu.dishes : [],
    your_items: guest ? await mine(code, guest.name) : [] };
}

export async function addGuestItem(code: string, guest: Person, dishId: string, quantity: number) {
  const { host, restaurantId } = await group(code);
  if (quantity > MAX_QTY) throw new AppError("BAD_QUANTITY", `At most ${MAX_QTY} of one dish per person.`);
  const { rows } = await query("select restaurant_id from dishes where id=$1", [dishId]);
  if (rows[0] && rows[0].restaurant_id !== restaurantId) throw new AppError("WRONG_RESTAURANT", "That dish isn't from this group's restaurant.", 422);
  const { rows: n } = await query("select count(*)::int n from cart_items where user_id=$1 and person<>''", [host.id]);
  if (quantity > 0 && n[0].n >= MAX_GUEST_ITEMS) throw new AppError("GROUP_FULL", "This group order is full.", 409);
  await addToCart(host, dishId, quantity, false, guest); // guest's diet/allergens, host's city; never empties the host's cart
  return { your_items: await mine(code, guest.name.replace(/\s+/g, " ").trim().slice(0, 40)) };
}
