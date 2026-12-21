// One query() for both: real Postgres (DATABASE_URL, e.g. Neon) or embedded PGlite for local dev/tests.
import { readFileSync } from "node:fs";
import { cleanRestaurants, cleanDishes } from "./clean.js";

export type Q = (sql: string, params?: unknown[]) => Promise<{ rows: any[] }>;
export let query: Q;
export let tx: <T>(fn: (q: Q) => Promise<T>) => Promise<T>; // all-or-nothing

export async function initDb(url = process.env.DATABASE_URL) {
  if (url) {
    const { default: pg } = await import("pg");
    const local = /localhost|127\.0\.0\.1/.test(url);
    // TLS with certificate verification for hosted DBs (Neon); sslmode in the URL would override this, so strip it.
    const pool = new pg.Pool({ connectionString: url.replace(/([?&])sslmode=[^&]*&?/, "$1").replace(/[?&]$/, ""), ssl: local ? undefined : { rejectUnauthorized: true } });
    query = (sql, p) => pool.query(sql, p as any[]);
    tx = async (fn) => {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const out = await fn((sql, p) => client.query(sql, p as any[]));
        await client.query("commit");
        return out;
      } catch (e) { await client.query("rollback"); throw e; } finally { client.release(); }
    };
  } else {
    const { PGlite } = await import("@electric-sql/pglite");
    const db = new PGlite(process.env.PGLITE_DIR); // undefined => in-memory
    query = (sql, p) => db.query(sql, p as any[]);
    tx = (fn) => db.transaction((t) => fn((sql, p) => t.query(sql, p as any[])));
  }
  for (const stmt of SCHEMA.split(";").filter((s) => s.trim())) await query(stmt);
  await seed();
}

const SCHEMA = `
create table if not exists users (
  id serial primary key, email text unique not null, password_hash text not null, name text not null default '',
  address text not null default '', city text not null default 'Bengaluru', lat double precision, lng double precision,
  diet text not null default 'nonveg' check (diet in ('veg','jain','eggetarian','nonveg')),
  allergens text[] not null default '{}', budget int not null default 500 check (budget > 0),
  created_at timestamptz not null default now());
create table if not exists tokens (token_hash text primary key, user_id int not null references users on delete cascade, expires_at timestamptz not null);
create table if not exists restaurants (
  id int primary key, name text not null, city text not null, cuisine text not null, lat double precision not null, lng double precision not null,
  rating real not null, opens_at int not null, closes_at int not null, temporarily_closed boolean not null default false, description text not null);
create table if not exists dishes (
  id int primary key, restaurant_id int not null references restaurants, name text not null, cuisine text not null,
  diet text not null check (diet in ('veg','egg','nonveg')), jain boolean not null, spice int not null, allergens text[], -- null = unknown
  price int not null, prep_time int not null, rating real not null);
create index if not exists dishes_restaurant on dishes(restaurant_id);
create table if not exists cart_items (
  user_id int not null references users on delete cascade, dish_id int not null references dishes, qty int not null check (qty between 1 and 50),
  primary key (user_id, dish_id));
create table if not exists confirmations (
  id text primary key, user_id int not null references users on delete cascade, cart_hash text not null, total int not null,
  expires_at timestamptz not null, used boolean not null default false);
create table if not exists orders (
  id serial primary key, user_id int not null references users on delete cascade, restaurant_id int not null references restaurants,
  items jsonb not null, total int not null, eta_minutes int not null, prep_minutes int not null default 0, cancelled_at timestamptz, created_at timestamptz not null default now());
create index if not exists orders_user on orders(user_id)`;

// Upsert on every boot: the cleaned data is deterministic, so a cleaning fix (e.g. the "nuts" allergen) reaches prod on redeploy.
async function seed() {
  const r = cleanRestaurants(JSON.parse(readFileSync("data/restaurants.json", "utf8")));
  const d = cleanDishes(JSON.parse(readFileSync("data/dishes.json", "utf8")), new Set(r.rows.map((x) => x.id)));
  for (const [t, rows] of [["restaurants", r.rows], ["dishes", d.rows]] as const)
    await query(`insert into ${t} select * from jsonb_populate_recordset(null::${t}, $1::jsonb)
      on conflict (id) do update set ${Object.keys(rows[0]).filter((k) => k !== "id").map((k) => `${k}=excluded.${k}`).join(", ")}`, [JSON.stringify(rows)]);
  if (process.env.NODE_ENV !== "test") console.log("seed cleaning report", { restaurants: r.report, dishes: d.report });
}
