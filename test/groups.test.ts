import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { initDb, query } from "../src/db.js";
import { createApp } from "../src/app.js";

let server: Server, base = "";
before(async () => { await initDb(""); server = createApp().listen(0); base = `http://localhost:${(server.address() as any).port}`; });
after(() => server.close());

const J = { "content-type": "application/json" };
const post = async (path: string, body: object, token?: string) => {
  const r = await fetch(base + path, { method: "POST", headers: { ...J, ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() as any };
};
const get = async (path: string, token?: string) => { const r = await fetch(base + path, { headers: token ? { authorization: `Bearer ${token}` } : {} }); return { status: r.status, body: await r.json() as any }; };

test("group link: friends add their own safe dishes to the host's cart; only the host orders", async () => {
  // a Bengaluru restaurant that has a veg peanut dish and a veg peanut-free dish
  const { rows: [r] } = await query(`select r.id from restaurants r where r.city='Bengaluru' and not r.temporarily_closed
    and exists (select 1 from dishes d where d.restaurant_id=r.id and d.diet='veg' and 'peanut' = any(d.allergens))
    and exists (select 1 from dishes d where d.restaurant_id=r.id and d.diet='veg' and d.jain and not ('peanut' = any(d.allergens)) and d.allergens is not null) limit 1`);
  const { rows: [peanut] } = await query(`select id from dishes where restaurant_id=$1 and diet='veg' and 'peanut' = any(allergens) limit 1`, [r.id]);
  const { rows: [safe] } = await query(`select id from dishes where restaurant_id=$1 and diet='veg' and jain and not ('peanut' = any(allergens)) and allergens is not null limit 1`, [r.id]);
  const { rows: [other] } = await query(`select id from dishes where restaurant_id<>$1 limit 1`, [r.id]);

  const host = (await post("/api/eval/token", { diet: "nonveg", city: "Bengaluru", budget: 5000, name: "Kabir" })).body.token;
  const link = await post("/api/groups", { restaurant_id: r.id }, host);
  assert.equal(link.status, 200); assert.match(link.body.path, /^\/join\/[\w-]{16}$/);
  const code = link.body.code;

  const asha = { name: "Asha", diet: "jain", allergens: ["peanuts"] };
  const view = await get(`/api/groups/${code}?name=Asha&diet=jain&allergens=peanuts`);
  assert.equal(view.body.host, "Kabir");
  assert.ok(view.body.dishes.find((d: any) => d.id === peanut.id && !d.orderable), "peanut dish shown as not orderable for Asha");

  assert.equal((await post(`/api/groups/${code}/items`, { ...asha, dish_id: peanut.id, quantity: 1 })).status, 422, "allergen blocked for the guest");
  assert.equal((await post(`/api/groups/${code}/items`, { ...asha, dish_id: other.id, quantity: 1 })).status, 422, "other restaurant refused");
  assert.equal((await post(`/api/groups/${code}/items`, { ...asha, dish_id: safe.id, quantity: 11 })).status, 400, "quantity capped");
  assert.equal((await post(`/api/groups/${code}/items`, { ...asha, name: "  ", dish_id: safe.id, quantity: 1 })).status, 400, "blank name refused");
  const ok = await post(`/api/groups/${code}/items`, { ...asha, dish_id: safe.id, quantity: 2 });
  assert.equal(ok.status, 200); assert.equal(ok.body.your_items[0].qty, 2);

  const cart = (await get("/api/cart", host)).body;
  assert.deepEqual(cart.items.map((i: any) => [i.dish_id, i.qty, i.for]), [[safe.id, 2, "Asha"]], "item is in the host's cart under Asha's name");

  // a guest change invalidates the host's earlier preview: the host always sees guest items before placing
  const p = await post("/api/orders/preview", {}, host);
  await post(`/api/groups/${code}/items`, { ...asha, dish_id: safe.id, quantity: 1 });
  assert.equal((await post("/api/orders", { confirmation_id: p.body.confirmation_id }, host)).status, 409, "CART_CHANGED");

  assert.equal((await get(`/api/groups/notarealcode123`)).status, 404, "unknown code");
  await query("update group_links set expires_at = now() - interval '1 minute' where code=$1", [code]);
  assert.equal((await get(`/api/groups/${code}`)).status, 404, "expired link");
});
