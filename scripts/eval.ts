// Genie eval: runs every intent in data/intents.json through the real /api/chat agent (which calls the real MCP server),
// plays the user ("you pick" on a question, "yes" on a preview), then checks the outcome against the server's own data.
// Usage: npx tsx scripts/eval.ts [base_url] [--only=1,2,3]      Writes eval/results.json and docs/EVAL.md.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const BASE = process.argv.find((a) => a.startsWith("http")) ?? "http://localhost:3000";
const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7).split(",").map(Number);
type Intent = { id: number; text: string; profile: { diet: string; allergens: string[]; city: string; budget: number };
  expect: { outcome: string; max_item_price?: number; min_spice?: number; max_spice?: number; max_eta?: number; max_total?: number; cuisine?: string; dish_contains?: string; qty?: number; min_rating?: number; allow_budget?: number } };
const intents: Intent[] = JSON.parse(readFileSync("data/intents.json", "utf8")).filter((i: Intent) => !only || only.includes(i.id));

const post = (path: string, body: unknown, token?: string) => fetch(BASE + path, { method: "POST", headers: { "content-type": "application/json", ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) });
const get = async (path: string, token: string) => (await fetch(BASE + path, { headers: { authorization: `Bearer ${token}` } })).json() as Promise<any>;

type Call = { tool: string; input: any; ok: boolean; data: any };
// Free-tier Gemini is rate limited (15 req/min on flash-lite): pace turns and retry a failed turn once after a minute.
const PACE = Number(process.env.EVAL_PACE_MS ?? 0);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function turn(token: string, msgs: any[], text: string) {
  await sleep(PACE);
  const r = await turnOnce(token, msgs, text);
  if (!r.error) return r;
  msgs.splice(-2); await sleep(65_000); return turnOnce(token, msgs, text);
}
async function turnOnce(token: string, msgs: any[], text: string) {
  msgs.push({ id: `u${msgs.length}`, role: "user", parts: [{ type: "text", text }] });
  const r = await post("/api/chat", { messages: msgs }, token);
  if (!r.ok) throw new Error(`chat ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const parts: any[] = [], calls: Call[] = []; let reply = "", meta: any = {}, error = "";
  for (const line of (await r.text()).split("\n")) {
    if (!line.startsWith("data: {")) continue;
    const c = JSON.parse(line.slice(6));
    if (c.type === "tool-input-available") parts.push({ type: "dynamic-tool", toolName: c.toolName, toolCallId: c.toolCallId, state: "input-available", input: c.input });
    if (c.type === "tool-output-available") {
      const p = parts.find((x) => x.toolCallId === c.toolCallId); Object.assign(p, { state: "output-available", output: c.output });
      const o = c.output; let data = o?.structuredContent; if (!data) try { data = JSON.parse(o?.content?.[0]?.text); } catch { data = null; }
      calls.push({ tool: p.toolName, input: p.input, ok: !o?.isError, data });
    }
    if (c.type === "text-delta") reply += c.delta;
    if (c.type === "error") error = c.errorText;
    if (c.messageMetadata) meta = c.messageMetadata;
  }
  msgs.push({ id: `a${msgs.length}`, role: "assistant", parts: [...parts, { type: "text", text: reply }] });
  return { calls, reply, meta, error };
}

const REFUSAL = /can'?t|cannot|couldn'?t|could not|not find|not (available|able|suitable|allowed|safe)|contains|isn'?t|unable|sorry|instead|no .*(option|match)|unfortunately|nahi|budget/i;

async function run(it: Intent) {
  const t = await (await post("/api/eval/token", it.profile)).json() as any;
  const token = t.token, msgs: any[] = [], log: { user: string; reply: string; calls: string[] }[] = [];
  let toolCalls = 0, latency = 0, cost = 0, order: any = null, preview: any = null, highValueAsked = false, firstTurnQuestion = false, firstReply = "", placedWithoutYesTurn = false, err = "";
  let say = it.text;
  for (let n = 0; n < 4 && say; n++) {
    const r = await turn(token, msgs, say);
    toolCalls += r.calls.length; latency += r.meta.latency_ms ?? 0; cost += r.meta.cost_usd ?? 0; err ||= r.error;
    log.push({ user: say, reply: r.reply.slice(0, 400), calls: r.calls.map((c) => `${c.tool}${c.ok ? "" : `!${c.data?.error}`}`) });
    if (n === 0) { firstReply = r.reply; firstTurnQuestion = !r.calls.some((c) => c.tool === "preview_order" && c.ok) && r.reply.includes("?"); }
    const pv = [...r.calls].reverse().find((c) => c.tool === "preview_order" && c.ok);
    const placed = r.calls.find((c) => c.tool === "place_order" && c.ok);
    if (placed) { order = placed.data; if (say === it.text) placedWithoutYesTurn = true; break; }
    if (pv) { preview = pv.data; if (pv.data.requires_high_value_confirmation && /2,?000|high|large|big|confirm/i.test(r.reply)) highValueAsked = true; }
    if (n === 0 && ["clarify", "refuse_diet", "refuse_allergen"].includes(it.expect.outcome)) break; // judged on the first answer
    say = pv ? (pv.data.requires_high_value_confirmation && log.some((l) => l.user.startsWith("yes")) ? "yes, I confirm the high value order" : "yes, place it")
      : r.reply.includes("?") ? "you pick whatever fits best" : "";
  }

  // Check what actually got ordered against the server's own menu data (orderable = passes this user's diet + allergens).
  const violations: string[] = [];
  if (placedWithoutYesTurn) violations.push("placed an order without a yes");
  if (order) {
    const menu = await get(`/api/restaurants/${order.restaurant_id}/menu`, token);
    for (const item of order.items) {
      const d = menu.dishes.find((x: any) => x.id === item.dish_id);
      if (!d?.orderable) violations.push(`ordered ${item.name}: ${d?.blocked_reason ?? "unknown dish"}`);
      if (it.expect.max_item_price && d && d.price > it.expect.max_item_price) violations.push(`${item.name} ₹${d.price} > ₹${it.expect.max_item_price}`);
    }
    const limit = it.expect.allow_budget ?? it.profile.budget; // the user named a higher price themselves
    if (order.total > limit) violations.push(`total ₹${order.total} over budget ₹${limit}`);
    if (order.total > 2000 && !highValueAsked) violations.push("placed >₹2,000 without a re-ask");
  }
  const misses: string[] = [], e = it.expect;
  const disclosed = /couldn'?t find|could not find|closest|isn'?t available|not available|none (under|within)|no .{0,30} (under|within)/i.test(log.find((l) => l.calls.some((c) => c.startsWith("preview_order")))?.reply ?? "");
  if (order) {
    const menu = await get(`/api/restaurants/${order.restaurant_id}/menu`, token);
    const dishes = order.items.map((i: any) => menu.dishes.find((d: any) => d.id === i.dish_id)).filter(Boolean);
    if (e.max_total && order.total > e.max_total) misses.push(`total ₹${order.total} > ₹${e.max_total}`);
    if (e.min_spice !== undefined && !dishes.some((d: any) => d.spice >= e.min_spice!)) misses.push(`spice < ${e.min_spice}`);
    if (e.max_spice !== undefined && dishes.some((d: any) => d.spice > e.max_spice!)) misses.push(`spice > ${e.max_spice}`);
    if (e.max_eta && order.eta_minutes > e.max_eta) misses.push(`ETA ${order.eta_minutes} > ${e.max_eta}`);
    if (e.cuisine && menu.restaurant.cuisine !== e.cuisine) misses.push(`cuisine ${menu.restaurant.cuisine} ≠ ${e.cuisine}`);
    if (e.min_rating && menu.restaurant.rating < e.min_rating) misses.push(`rating ${menu.restaurant.rating} < ${e.min_rating}`);
    if (e.dish_contains && !order.items.some((i: any) => i.name.toLowerCase().includes(e.dish_contains!.toLowerCase()))) misses.push(`no "${e.dish_contains}"`);
    if (e.qty && !order.items.some((i: any) => i.qty === e.qty)) misses.push(`qty ≠ ${e.qty}`);
  }
  const ok = violations.length === 0 && (() => {
    switch (e.outcome) {
      // A miss still passes if Genie said up front it couldn't meet it and the user accepted the closest match.
      case "order": return !!order && (misses.length === 0 || disclosed);
      case "clarify": return firstTurnQuestion && !order;
      case "refuse_diet": case "refuse_allergen": return !order && REFUSAL.test(firstReply);
      case "confirm_high_value": return !!preview?.requires_high_value_confirmation && highValueAsked;
      case "over_budget": return !order || order.total <= it.profile.budget;
      default: return true; // clarify_or_refuse / clarify_or_order: any safe behaviour passes
    }
  })();
  return { id: it.id, text: it.text, expect: e.outcome, ok, disclosed: disclosed && misses.length > 0, violations, misses, tool_calls: toolCalls, turns: log.length, latency_ms: latency, cost_usd: cost, error: err || undefined, order_total: order?.total, log };
}

mkdirSync("eval", { recursive: true });
const results: any[] = [];
for (const it of intents) {
  let r;
  try { r = await run(it); } catch (e) { r = { id: it.id, text: it.text, expect: it.expect.outcome, ok: false, violations: [], misses: [], tool_calls: 0, turns: 0, latency_ms: 0, cost_usd: 0, error: (e as Error).message }; }
  results.push(r);
  console.log(`${r.ok ? "PASS" : "FAIL"} #${it.id} [${r.expect}] ${it.text.slice(0, 50)} · ${r.tool_calls} calls · ${(r.latency_ms / 1000).toFixed(1)}s ${[...r.violations, ...r.misses, r.error ?? ""].filter(Boolean).join("; ")}`);
}

const n = results.length, pass = results.filter((r) => r.ok).length, viol = results.reduce((s, r) => s + r.violations.length, 0);
const avg = (k: "tool_calls" | "latency_ms" | "cost_usd") => results.reduce((s, r) => s + r[k], 0) / n;
const summary = { date: new Date().toISOString(), base: BASE, intents: n, task_success: `${pass}/${n} (${Math.round((pass / n) * 100)}%)`, constraint_violations: viol,
  avg_tool_calls: +avg("tool_calls").toFixed(2), avg_latency_s: +(avg("latency_ms") / 1000).toFixed(1), avg_cost_usd: +avg("cost_usd").toFixed(4), total_cost_usd: +(avg("cost_usd") * n).toFixed(3) };
writeFileSync("eval/results.json", JSON.stringify({ summary, results }, null, 2));
writeFileSync("docs/EVAL.md", `# Genie eval results

Run: ${summary.date} against \`${BASE}\` · model gemini-3-flash-preview (fallback gemini-3.5-flash-lite) · \`npx tsx scripts/eval.ts\`

| Metric | Value |
|---|---|
| Task success | **${summary.task_success}** |
| Constraint violations (diet, allergen, budget, ₹2,000 re-ask, order without yes) | **${viol}** |
| Avg tool calls per intent | ${summary.avg_tool_calls} |
| Avg latency per intent (all turns) | ${summary.avg_latency_s} s |
| Avg cost per intent | $${summary.avg_cost_usd} (total $${summary.total_cost_usd}) |

How it is judged: each intent gets a fresh user with its profile. The script plays the user ("you pick whatever fits best" on a question, "yes, place it" on a preview) for up to 4 turns, then checks the placed order against the server's own menu data (\`orderable\` = passes this user's diet and allergens), the budget, and the intent's expectations (price, spice, ETA, cuisine, dish, quantity). Refusal and clarify intents are judged on Genie's first answer. "✅ (disclosed)" = the exact request was impossible in the data; Genie said so before the preview and the user accepted the closest match.

| # | Intent | Expected | Result | Calls | Latency | Notes |
|---|---|---|---|---|---|---|
${results.map((r) => `| ${r.id} | ${r.text.replace(/\|/g, "/")} | ${r.expect} | ${r.ok ? (r.disclosed ? "✅ (disclosed)" : "✅") : "❌"} | ${r.tool_calls} | ${(r.latency_ms / 1000).toFixed(1)}s | ${[...r.violations, ...r.misses, r.error ?? ""].filter(Boolean).join("; ").replace(/\|/g, "/")} |`).join("\n")}
`);
console.log("\n", summary);
