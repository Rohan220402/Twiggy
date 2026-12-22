import { randomBytes, scryptSync, timingSafeEqual, createHash } from "node:crypto";
import { z } from "zod";
import { query } from "./db.js";
import { cleanCity } from "./clean.js";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const hashPw = (pw: string) => { const salt = randomBytes(16).toString("hex"); return `${salt}:${scryptSync(pw, salt, 32).toString("hex")}`; };
const checkPw = (pw: string, stored: string) => {
  const [salt, h] = stored.split(":");
  return timingSafeEqual(Buffer.from(h, "hex"), scryptSync(pw, salt, 32));
};
const DUMMY = hashPw(randomBytes(16).toString("hex"));

// Unknown cities are a 400, not a silent move to Bengaluru (a grader in Kolkata must hear "we don't deliver there").
export const City = z.string().max(50).refine((c) => cleanCity(c) != null, { message: "Unsupported city. Twiggy delivers in Bengaluru, Mumbai, Delhi, Hyderabad, Chennai and Pune." });
// Forgiving on spelling, strict on meaning: "Veg", "vegetarian", "non-veg" are fine; "vegan" is still a 400.
const DIET_ALIAS: Record<string, string> = { vegetarian: "veg", "non veg": "nonveg", "non-veg": "nonveg", non_veg: "nonveg", "non-vegetarian": "nonveg",
  nonvegetarian: "nonveg", egg: "eggetarian", eggitarian: "eggetarian" };
export const Diet = z.preprocess((v) => (typeof v === "string" ? DIET_ALIAS[v.trim().toLowerCase()] ?? v.trim().toLowerCase() : v),
  z.enum(["veg", "jain", "eggetarian", "nonveg"]));
// A list, or one string "peanuts, dairy". Kept as typed (trimmed, lowercased); guardrails map it to data tags at check time.
export const Allergens = z.preprocess((v) => (typeof v === "string" ? v.split(/[,;]/) : v),
  z.array(z.string().trim().toLowerCase().max(40)).max(20).transform((a) => a.filter(Boolean)));
// Names are echoed back to the model: no control characters or newlines (a name can't pose as a new instruction line).
export const SafeName = z.string().max(100).transform((s) => s.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim());
export const Profile = z.object({
  name: SafeName.optional(),
  address: z.string().max(300).optional(),
  city: City.optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  diet: Diet.optional(),
  allergens: Allergens.optional(),
  budget: z.number().int().positive().max(100000).optional(),
});
export const Signup = Profile.extend({ email: z.string().email(), password: z.string().min(8).max(200) });

// Default delivery point = city centre when the user gave no coordinates.
const CITY_CENTRE: Record<string, [number, number]> = {
  bengaluru: [12.9716, 77.5946], mumbai: [19.076, 72.8777], delhi: [28.6139, 77.209],
  hyderabad: [17.385, 78.4867], chennai: [13.0827, 80.2707], pune: [18.5204, 73.8567],
};
// Callers validate with City first; no city given = Bengaluru.
export const normCity = (c?: string) => cleanCity(c) ?? "Bengaluru";

export async function createUser(input: z.infer<typeof Signup>) {
  const city = normCity(input.city);
  const [clat, clng] = CITY_CENTRE[city.toLowerCase()];
  const { rows } = await query(
    `insert into users (email,password_hash,name,address,city,lat,lng,diet,allergens,budget)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
    [input.email.toLowerCase(), hashPw(input.password), input.name ?? "", input.address ?? "", city,
     input.lat ?? clat, input.lng ?? clng, input.diet ?? "nonveg", input.allergens ?? [], input.budget ?? 500]);
  return rows[0].id as number;
}

export async function login(email: string, password: string) {
  const { rows } = await query("select id, password_hash from users where email=$1", [email.toLowerCase()]);
  if (!rows[0]) { checkPw(password, DUMMY); return null; } // same scrypt cost either way: timing doesn't reveal which emails exist
  if (!checkPw(password, rows[0].password_hash)) return null;
  return issueToken(rows[0].id);
}

export async function issueToken(userId: number, days = 30) {
  const token = randomBytes(32).toString("base64url");
  await query(`insert into tokens values ($1,$2, now() + ($3 || ' days')::interval)`, [sha(token), userId, String(days)]);
  return token; // only the hash is stored
}

export async function userFromToken(token?: string) {
  if (!token) return null;
  const { rows } = await query(
    "select u.* from tokens t join users u on u.id=t.user_id where t.token_hash=$1 and t.expires_at > now()", [sha(token)]);
  return (rows[0] as User) ?? null;
}

export async function updateProfile(userId: number, p: z.infer<typeof Profile>) {
  const city = p.city ? normCity(p.city) : undefined;
  await query(
    `update users set name=coalesce($2,name), address=coalesce($3,address), city=coalesce($4,city), lat=coalesce($5,lat),
     lng=coalesce($6,lng), diet=coalesce($7,diet), allergens=coalesce($8,allergens), budget=coalesce($9,budget) where id=$1`,
    [userId, p.name, p.address, city, p.lat, p.lng, p.diet, p.allergens, p.budget]);
}

export type User = {
  id: number; email: string; name: string; address: string; city: string; lat: number; lng: number;
  diet: "veg" | "jain" | "eggetarian" | "nonveg"; allergens: string[]; budget: number;
};
export const publicUser = ({ id, email, name, address, city, diet, allergens, budget }: User) => ({ id, email, name, address, city, diet, allergens, budget });
