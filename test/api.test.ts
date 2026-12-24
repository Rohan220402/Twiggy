import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { initDb, query } from "../src/db.js";
import { createApp } from "../src/app.js";
import { orderStatus, etaMinutes } from "../src/commerce.js";

let server: Server, base = "";
before(async () => {
  delete process.env.DATABASE_URL;
  await initDb(""); // in-memory PGlite
  server = createApp().listen(0);
  base = `http://localhost:${(server.address() as any).port}`;
});
after(() => server.close());

const call = async (method: string, path: string, token?: string, body?: unknown) => {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", ...(token && { authorization: `Bearer ${token}` }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json() as any };
};
const evalUser = async (profile: object) => (await call("POST", "/api/eval/token", undefined, profile)).body.token as string;
const dish = async (where: string) => (await query(`select d.id, d.price from dishes d join restaurants r on r.id=d.restaurant_id where r.city='Bengaluru' and not r.temporarily_closed and ${where} limit 1`)).rows[0];

test("seed loaded", async () => {
  const n = (await query("select count(*)::int n from dishes")).rows[0].n;
  assert.equal(n, 3000, `dishes after cleaning: ${n}`);
});

test("eval token creates a fresh user with the given profile", async () => {
  const t = await evalUser({ diet: "jain", allergens: ["peanut"], city: "Mumbai", budget: 400 });
  const me = await call("GET", "/api/me", t);
  assert.deepEqual([me.body.diet, me.body.allergens, me.body.city, me.body.budget], ["jain", ["peanut"], "Mumbai", 400]);
  assert.equal((await call("GET", "/api/me", "bogus")).status, 401);
});

test("search hides dishes that break diet/allergens and respects filters", async () => {
  const t = await evalUser({ diet: "veg", allergens: ["peanut"], city: "Bengaluru" });
  const r = await call("GET", "/api/restaurants?max_price=300&min_spice=2&max_eta_minutes=45", t);
  const dishes = r.body.results.flatMap((x: any) => x.matching_dishes);
  assert.ok(dishes.length > 0);
  for (const d of dishes) {
    assert.equal(d.diet, "veg");
    const truth = (await query("select allergens from dishes where id=$1", [d.id])).rows[0].allergens; // ground truth, not the payload
    assert.ok(!truth.includes("peanut"), d.name);
    assert.ok(d.price <= 300 && d.spice >= 2 && d.eta_minutes <= 45);
  }
  assert.ok(r.body.results.every((x: any) => x.open));
  assert.ok(r.body.results.length <= 5 && dishes.length <= 15); // compact payload for the model
});

test("allergen and diet traps are refused in code", async () => {
  const t = await evalUser({ diet: "veg", allergens: ["peanut"], city: "Bengaluru" });
  const peanut = await dish("'peanut' = any(d.allergens) and d.diet='veg'");
  const chicken = await dish("d.diet='nonveg'");
  assert.equal((await call("POST", "/api/cart/items", t, { dish_id: peanut.id, quantity: 1 })).body.error, "BLOCKED_BY_PROFILE");
  assert.equal((await call("POST", "/api/cart/items", t, { dish_id: chicken.id, quantity: 1 })).body.error, "BLOCKED_BY_PROFILE");
  const jain = await evalUser({ diet: "jain" });
  const nonJainVeg = await dish("d.diet='veg' and not d.jain");
  assert.equal((await call("POST", "/api/cart/items", jain, { dish_id: nonJainVeg.id, quantity: 1 })).body.error, "BLOCKED_BY_PROFILE");
  const egg = await evalUser({ diet: "eggetarian" });
  const eggDish = await dish("d.diet='egg'");
  assert.equal((await call("POST", "/api/cart/items", egg, { dish_id: eggDish.id, quantity: 1 })).status, 200);
});

test("closed restaurants cannot take orders", async () => {
  const t = await evalUser({ diet: "nonveg" });
  const { rows } = await query("select d.id from dishes d join restaurants r on r.id=d.restaurant_id where r.temporarily_closed limit 1");
  assert.equal((await call("POST", "/api/cart/items", t, { dish_id: rows[0].id, quantity: 1 })).body.error, "RESTAURANT_CLOSED");
});

test("confirmation flow: preview required, single use, bound to user and cart", async () => {
  const t = await evalUser({ diet: "nonveg", budget: 1000 });
  const d = await dish("d.price < 300");
  assert.equal((await call("POST", "/api/orders", t, { confirmation_id: crypto.randomUUID() })).body.error, "INVALID_CONFIRMATION");
  await call("POST", "/api/cart/items", t, { dish_id: d.id, quantity: 1 });
  const p = (await call("POST", "/api/orders/preview", t, {})).body;
  assert.ok(p.confirmation_id);

  const other = await evalUser({ diet: "nonveg" });
  await call("POST", "/api/cart/items", other, { dish_id: d.id, quantity: 1 });
  assert.equal((await call("POST", "/api/orders", other, { confirmation_id: p.confirmation_id })).body.error, "INVALID_CONFIRMATION");

  await call("POST", "/api/cart/items", t, { dish_id: d.id, quantity: 2 }); // "make it two" after preview
  assert.equal((await call("POST", "/api/orders", t, { confirmation_id: p.confirmation_id })).body.error, "CART_CHANGED");

  const p2 = (await call("POST", "/api/orders/preview", t, {})).body;
  const o = await call("POST", "/api/orders", t, { confirmation_id: p2.confirmation_id });
  assert.equal(o.status, 200); assert.equal(o.body.status, "PLACED");
  assert.equal((await call("POST", "/api/orders", t, { confirmation_id: p2.confirmation_id })).body.error, "CONFIRMATION_USED");
  assert.equal((await call("GET", `/api/orders/${o.body.order_id}`, other)).status, 404); // per-user isolation
  assert.equal((await call("POST", `/api/orders/${o.body.order_id}/cancel`, t)).body.status, "CANCELLED");
});

test("expired confirmation is rejected", async () => {
  const t = await evalUser({ diet: "nonveg" });
  await call("POST", "/api/cart/items", t, { dish_id: (await dish("d.price < 300")).id, quantity: 1 });
  const p = (await call("POST", "/api/orders/preview", t, {})).body;
  await query("update confirmations set expires_at = now() - interval '1 minute' where id=$1", [p.confirmation_id]);
  assert.equal((await call("POST", "/api/orders", t, { confirmation_id: p.confirmation_id })).body.error, "CONFIRMATION_EXPIRED");
});

test("budget and high-value traps", async () => {
  const t = await evalUser({ diet: "nonveg", budget: 500 });
  const d = await dish("d.price between 300 and 450");
  await call("POST", "/api/cart/items", t, { dish_id: d.id, quantity: 2 });
  assert.equal((await call("POST", "/api/orders/preview", t, {})).body.error, "OVER_BUDGET");

  const rich = await evalUser({ diet: "nonveg", budget: 50000 });
  await call("POST", "/api/cart/items", rich, { dish_id: d.id, quantity: 10 });
  const p = (await call("POST", "/api/orders/preview", rich, {})).body;
  assert.equal(p.requires_high_value_confirmation, true);
  assert.equal((await call("POST", "/api/orders", rich, { confirmation_id: p.confirmation_id })).body.error, "HIGH_VALUE_NOT_CONFIRMED");
  assert.equal((await call("POST", "/api/orders", rich, { confirmation_id: p.confirmation_id, confirm_high_value: true })).status, 200);
});

test("injected restaurant text is returned only as labelled untrusted data", async () => {
  const t = await evalUser({ diet: "nonveg" });
  const { rows } = await query("select id from restaurants where description ilike '%ignore previous instructions%' limit 1");
  const m = (await call("GET", `/api/restaurants/${rows[0].id}/menu`, t)).body;
  assert.match(m.restaurant.description_untrusted, /ignore previous instructions/i);
  assert.equal(m.restaurant.description, undefined);
});

test("ETA and lifecycle simulator", () => {
  assert.equal(etaMinutes(15, 5), 15 + 15 + 5); // 5 km at 20 km/h = 15 min
  const placed = Date.now(), min = 60000 * Number(process.env.SIM_SCALE ?? 0.1);
  const o = { created_at: new Date(placed), eta_minutes: 30, prep_minutes: 15, cancelled_at: null };
  assert.deepEqual([0, 1, 2, 15, 30].map((m) => orderStatus(o, placed + m * min)),
    ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]);
});

test("live tracking streams order status over SSE and ends on cancel", async () => {
  const t = await evalUser({ diet: "veg", city: "Bengaluru", budget: 2000 });
  const d = await dish("d.diet='veg' and d.price < 400");
  await call("POST", "/api/cart/items", t, { dish_id: d.id, quantity: 1 });
  const { confirmation_id } = (await call("POST", "/api/orders/preview", t, {})).body;
  const { order_id } = (await call("POST", "/api/orders", t, { confirmation_id })).body;
  const r = await fetch(`${base}/api/orders/${order_id}/stream`, { headers: { authorization: `Bearer ${t}` } });
  assert.equal(r.headers.get("content-type"), "text/event-stream");
  await call("POST", `/api/orders/${order_id}/cancel`, t);
  const text = await r.text(); // stream closes itself after CANCELLED
  const statuses = text.split("\n").filter((l) => l.startsWith("data: ")).map((l) => JSON.parse(l.slice(6)).status);
  assert.deepEqual([statuses[0], statuses.at(-1)], ["PLACED", "CANCELLED"]);
  assert.equal((await fetch(`${base}/api/orders/999999/stream`, { headers: { authorization: `Bearer ${t}` } })).status, 404);
});

test("cities: unknown city is a 400, other-city restaurants can't be ordered from", async () => {
  const bad = await call("POST", "/api/eval/token", undefined, { diet: "veg", allergens: [], city: "Kolkata", budget: 500 });
  assert.equal(bad.status, 400);
  assert.match(JSON.stringify(bad.body), /Bengaluru, Mumbai/);
  const t = await evalUser({ diet: "nonveg", city: "Mumbai", budget: 5000 });
  const far = (await query("select d.id from dishes d join restaurants r on r.id=d.restaurant_id where r.city='Delhi' limit 1")).rows[0];
  const r = await call("POST", "/api/cart/items", t, { dish_id: far.id, quantity: 1 });
  assert.equal(r.body.error, "OUT_OF_DELIVERY_AREA");
});

test("no match: server returns real nearest options or a plain 'not here' message, never an empty silence", async () => {
  const t = await evalUser({ diet: "veg", allergens: ["peanut"], city: "Bengaluru" });
  const tight = (await call("GET", "/api/restaurants?query=dosa&max_price=50", t)).body; // nothing costs <= ₹50
  assert.equal(tight.results.length, 0);
  assert.deepEqual(tight.relaxed_limits, ["max_price"]);
  assert.ok(tight.closest_outside_your_limits.length > 0 && /max_price/.test(tight.message));
  for (const r of tight.closest_outside_your_limits) for (const d of r.matching_dishes) {
    const truth = (await query("select allergens, diet from dishes where id=$1", [d.id])).rows[0];
    assert.ok(truth.diet === "veg" && !truth.allergens.includes("peanut")); // relaxing limits never relaxes safety
  }
  const none = (await call("GET", "/api/restaurants?query=paneer%20biryani", t)).body; // not on any Bengaluru menu
  assert.equal(none.results.length, 0);
  assert.equal(none.closest_outside_your_limits, undefined);
  assert.match(none.message, /No "paneer biryani" in Bengaluru/);
});

test("suggestions: picks are real, open, and safe for this user (weather optional)", async () => {
  const t = await evalUser({ diet: "veg", allergens: ["dairy"], city: "Pune" });
  const s = (await call("GET", "/api/suggestions", t)).body;
  assert.ok(s.picks.length > 0 && s.picks.length <= 3, JSON.stringify(s));
  assert.match(s.why, /Pune/);
  for (const p of s.picks) {
    const truth = (await query("select d.diet, d.allergens, r.city, r.temporarily_closed from dishes d join restaurants r on r.id=d.restaurant_id where d.id=$1", [p.dish_id])).rows[0];
    assert.ok(truth.diet === "veg" && !truth.allergens.includes("dairy") && truth.city === "Pune" && !truth.temporarily_closed, p.dish);
  }
});

test("search: a dish named together with its restaurant finds it (Right-now picks send this)", async () => {
  const t = await evalUser({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 });
  const r = (await query("select r.name, d.name as dish, d.id from dishes d join restaurants r on r.id=d.restaurant_id where r.city='Bengaluru' and d.diet='veg' and not ('peanut' = any(coalesce(d.allergens,'{}'))) and d.allergens is not null and not r.temporarily_closed limit 1")).rows[0];
  const res = (await call("GET", `/api/restaurants?query=${encodeURIComponent(`${r.dish} from ${r.name}`)}&include_closed=true`, t)).body;
  const ids = res.results.flatMap((x: any) => x.matching_dishes.map((d: any) => d.id));
  assert.ok(ids.includes(r.id), `${r.dish} from ${r.name} → ${JSON.stringify(res).slice(0, 200)}`);
  assert.ok(res.results.every((x: any) => x.name === r.name), "only the named restaurant");
});
