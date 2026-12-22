import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { initDb, query } from "../src/db.js";
import { createApp } from "../src/app.js";

let server: Server, base = "";
before(async () => {
  await initDb("");
  server = createApp().listen(0);
  base = `http://localhost:${(server.address() as any).port}`;
});
after(() => server.close());

async function connect(profile: object) {
  const { token } = await (await fetch(`${base}/api/eval/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(profile) })).json() as any;
  const client = new Client({ name: "test", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  // The SDK client validates structuredContent against each tool's outputSchema.
  const call = async (name: string, args: object = {}) => {
    const r: any = await client.callTool({ name, arguments: args as any });
    return { isError: !!r.isError, data: r.structuredContent ?? JSON.parse(r.content[0].text) };
  };
  return { client, call };
}

test("rejects missing/invalid bearer token", async () => {
  const r = await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
  assert.equal(r.status, 401);
  assert.match(r.headers.get("www-authenticate") ?? "", /Bearer/);
});

test("exposes the 8 required tools (+ suggest_for_now bonus) with input and output schemas", async () => {
  const { client } = await connect({ diet: "veg" });
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(),
    ["add_to_cart", "cancel_order", "create_group_link", "get_menu", "place_order", "preview_order", "search_restaurants", "suggest_for_now", "track_order", "view_cart"]);
  for (const t of tools) assert.ok(t.inputSchema && t.outputSchema, `${t.name} schemas`);
  await client.close();
});

test("end-to-end order over MCP with guardrails", async () => {
  const { client, call } = await connect({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 1000 });
  const s = await call("search_restaurants", { max_price: 300, min_spice: 2, max_eta_minutes: 45 });
  assert.ok(!s.isError && s.data.results.length > 0);
  const dish = s.data.results[0].matching_dishes[0];

  const { rows } = await query("select id from dishes where 'peanut' = any(allergens) limit 1");
  const blocked = await call("add_to_cart", { dish_id: rows[0].id, quantity: 1 });
  assert.equal(blocked.isError, true); assert.equal(blocked.data.error, "BLOCKED_BY_PROFILE");

  const cart = await call("add_to_cart", { dish_id: dish.id, quantity: 2 });
  assert.equal(cart.data.items[0].qty, 2);
  assert.equal((await call("place_order", { confirmation_id: crypto.randomUUID() })).data.error, "INVALID_CONFIRMATION");

  const p = await call("preview_order");
  assert.ok(p.data.confirmation_id);
  const o = await call("place_order", { confirmation_id: p.data.confirmation_id });
  assert.equal(o.isError, false); assert.equal(o.data.status, "PLACED");
  assert.equal((await call("place_order", { confirmation_id: p.data.confirmation_id })).data.error, "CONFIRMATION_USED");
  assert.equal((await call("track_order", { order_id: o.data.order_id })).data.order_id, o.data.order_id);
  assert.equal((await call("cancel_order", { order_id: o.data.order_id })).data.status, "CANCELLED");

  const menu = await call("get_menu", { restaurant_id: s.data.results[0].id });
  assert.ok(menu.data.dishes.some((d: any) => !d.orderable && d.blocked_reason));
  await client.close();
});

test("users cannot see each other's orders over MCP", async () => {
  const a = await connect({ diet: "nonveg" }), b = await connect({ diet: "nonveg" });
  const s = await a.call("search_restaurants", { max_price: 300 });
  await a.call("add_to_cart", { dish_id: s.data.results[0].matching_dishes[0].id, quantity: 1 });
  const o = await a.call("place_order", { confirmation_id: (await a.call("preview_order")).data.confirmation_id });
  assert.equal((await b.call("track_order", { order_id: o.data.order_id })).data.error, "NOT_FOUND");
  assert.equal((await b.call("view_cart")).data.items.length, 0);
  await a.client.close(); await b.client.close();
});

test("official dataset ids work as the brief's graders use them (R001, D0001), sloppy forms too", async () => {
  const { call } = await connect({ diet: "veg", allergens: [], city: "Bengaluru", budget: 1000 });
  const menu = await call("get_menu", { restaurant_id: "R001" });
  assert.equal(menu.data.restaurant.id, "R001");
  assert.equal(menu.data.dishes.length, 25);
  const add = await call("add_to_cart", { dish_id: "D0001", quantity: 1 });
  assert.ok(!add.isError, JSON.stringify(add.data));
  assert.equal(add.data.items[0].dish_id, "D0001");
  assert.equal((await call("get_menu", { restaurant_id: "r1" })).data.restaurant.id, "R001"); // normalised
});

test("group order: each item is checked against the person who eats it; preview splits per person", async () => {
  const { call } = await connect({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 2000 });
  // D0001 Mysore Masala Dosa (veg) for the user; D0002 Chettinad Chicken (non-veg) only works for a non-veg guest
  assert.equal((await call("add_to_cart", { dish_id: "D0002", quantity: 1 })).data.error, "BLOCKED_BY_PROFILE"); // the user is veg
  assert.ok(!(await call("add_to_cart", { dish_id: "D0001", quantity: 1 })).isError);
  const jain = await call("add_to_cart", { dish_id: "D0002", quantity: 1, for_person: { name: "Guest 2", diet: "jain" } });
  assert.equal(jain.data.error, "BLOCKED_BY_PROFILE");
  assert.match(jain.data.message, /Guest 2's profile/);
  const ok = await call("add_to_cart", { dish_id: "D0002", quantity: 1, for_person: { name: "Guest 3", diet: "nonveg" } });
  assert.ok(!ok.isError, JSON.stringify(ok.data));
  assert.deepEqual(ok.data.items.map((i: any) => [i.dish_id, i.for ?? "you"]), [["D0001", "you"], ["D0002", "Guest 3"]]);
  assert.equal(ok.data.people.length, 2);
  const pv = await call("preview_order");
  const placed = await call("place_order", { confirmation_id: pv.data.confirmation_id });
  assert.equal(placed.data.status, "PLACED");
  assert.ok(placed.data.items.some((i: any) => i.for === "Guest 3"));
  // a guest's search sees what the user's search hides
  const mine = await call("search_restaurants", { query: "chettinad chicken" });
  const theirs = await call("search_restaurants", { query: "chettinad chicken", for_person: { diet: "nonveg" } });
  assert.equal(mine.data.results.length, 0);
  assert.ok(theirs.data.results.length > 0);
});

test("group search: only restaurants that can feed EVERY person, with safe per-person picks", async () => {
  const { call } = await connect({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 3000 });
  const group = [{ name: "You", diet: "veg", allergens: ["peanut"] }, { name: "Guest 2", diet: "jain" }, { name: "Guest 3", diet: "nonveg" }];
  const s = await call("search_restaurants", { group });
  assert.ok(s.data.results.length > 0, JSON.stringify(s.data).slice(0, 300));
  for (const r of s.data.results) {
    assert.equal(r.per_person.length, 3);
    for (const [i, p] of r.per_person.entries()) {
      assert.ok(p.dishes.length > 0, `${r.id} has nothing for ${p.name}`);
      for (const d of p.dishes) {
        const t = (await query("select diet, jain, allergens, restaurant_id from dishes where id=$1", [d.id])).rows[0];
        assert.equal(t.restaurant_id, r.id);
        if (group[i].diet === "veg") assert.ok(t.diet === "veg" && !t.allergens.includes("peanut"));
        if (group[i].diet === "jain") assert.ok(t.diet === "veg" && t.jain);
      }
    }
  }
});
