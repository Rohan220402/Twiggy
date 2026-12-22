// Group order by link (bonus): a friend opens /join/<code>, says who they are, and adds their own dishes.
// No account. The server checks every dish against THIS person's diet and allergies; the host places the order.
import { useEffect, useState } from "react";
import { motion } from "motion/react";
import { toast } from "sonner";
import { Minus, Plus, Users } from "lucide-react";
import { inr, type Diet } from "./api";

type Dish = { id: string; name: string; price: number; spice: number; diet: string; rating: number; eta_minutes: number; orderable: boolean; blocked_reason?: string };
type Item = { dish_id: string; name: string; qty: number; line_total: number };
type View = { host: string; restaurant: { name: string; cuisine: string; open: boolean }; dishes: Dish[]; your_items: Item[] };
type Me = { name: string; diet: Diet; allergens: string[] };

const ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "egg", "soy", "shellfish"];
const pill = (on: boolean) => `rounded-full border px-3 py-1 text-xs cursor-pointer transition-colors ${on ? "border-saffron bg-saffron/15 text-saffron" : "border-ash text-muted hover:text-cream"}`;

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, { ...init, headers: { "content-type": "application/json" } });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(b.message ?? b.error ?? r.statusText);
  return b as T;
}

export default function Join({ code }: { code: string }) {
  const key = `genie.join.${code}`;
  const [me, setMe] = useState<Me | null>(() => JSON.parse(localStorage.getItem(key) ?? "null"));
  const [draft, setDraft] = useState<Me>({ name: "", diet: "veg", allergens: [] });
  const [v, setV] = useState<View | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const qs = (m: Me) => `?${new URLSearchParams({ name: m.name, diet: m.diet, allergens: m.allergens.join(",") })}`;
  useEffect(() => { call<View>(`/api/groups/${code}${me ? qs(me) : ""}`).then(setV).catch((e) => setErr(e.message)); }, [code, me]);

  async function setQty(d: Dish, qty: number) {
    setBusy(d.id);
    try {
      const r = await call<{ your_items: Item[] }>(`/api/groups/${code}/items`, { method: "POST", body: JSON.stringify({ ...me, dish_id: d.id, quantity: qty }) });
      setV((x) => x && { ...x, your_items: r.your_items });
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(null); }
  }

  if (err) return <Shell><p className="text-chili">{err}</p></Shell>;
  if (!v) return <Shell><p className="text-muted">Opening the group order…</p></Shell>;

  if (!me) return (
    <Shell>
      <h1 className="font-display text-4xl leading-tight">{v.host} is ordering from <span className="italic text-saffron">{v.restaurant.name}</span>.</h1>
      <p className="text-muted mt-3">Add what you'd like. Tell us your diet and allergies: the server only lets you add dishes that are safe for <em>you</em>.</p>
      <form onSubmit={(e) => { e.preventDefault(); if (!draft.name.trim()) return; localStorage.setItem(key, JSON.stringify(draft)); setMe(draft); }}
        className="mt-8 rounded-2xl border border-ash bg-char/70 p-5 space-y-4">
        <input autoFocus required maxLength={40} placeholder="Your name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} aria-label="Your name"
          className="w-full rounded-xl bg-ink border border-ash px-3 py-2.5 text-cream outline-none focus:border-saffron/60 placeholder:text-muted/60" />
        <div><div className="text-xs font-mono text-muted mb-2">DIET</div><div className="flex flex-wrap gap-1.5">
          {(["veg", "jain", "eggetarian", "nonveg"] as const).map((d) => <button type="button" key={d} onClick={() => setDraft({ ...draft, diet: d })} className={pill(draft.diet === d)}>{d}</button>)}</div></div>
        <div><div className="text-xs font-mono text-muted mb-2">ALLERGIES</div><div className="flex flex-wrap gap-1.5">
          {ALLERGENS.map((a) => { const on = draft.allergens.includes(a); return <button type="button" key={a} onClick={() => setDraft({ ...draft, allergens: on ? draft.allergens.filter((x) => x !== a) : [...draft.allergens, a] })} className={pill(on)}>{a.replace("_", " ")}</button>; })}</div></div>
        <button className="w-full rounded-xl bg-saffron text-ink font-medium py-2.5 cursor-pointer">See the menu</button>
      </form>
    </Shell>
  );

  const qty = (id: string) => v.your_items.find((i) => i.dish_id === id)?.qty ?? 0;
  const safe = v.dishes.filter((d) => d.orderable), hidden = v.dishes.length - safe.length;
  const total = v.your_items.reduce((s, i) => s + i.line_total, 0);
  return (
    <Shell>
      <p className="font-mono text-xs uppercase tracking-widest text-saffron flex items-center gap-2"><Users size={14} /> {v.host}'s group order</p>
      <h1 className="font-display text-3xl mt-2">{v.restaurant.name} <span className="text-muted text-base font-sans">· {v.restaurant.cuisine}</span></h1>
      <p className="text-sm text-muted mt-1">
        Hi {me.name} ({me.diet}{me.allergens.length ? `, no ${me.allergens.join(", ").replace(/_/g, " ")}` : ""}). {v.host} places the order and sees your dishes with your name.{" "}
        <button onClick={() => { localStorage.removeItem(key); setDraft({ name: "", diet: "veg", allergens: [] }); setMe(null); }} className="underline cursor-pointer">Not you?</button>
      </p>
      {!v.restaurant.open && <p className="text-chili text-sm mt-3">This restaurant is closed right now.</p>}

      {v.your_items.length > 0 && (
        <motion.div layout className="mt-6 rounded-2xl border border-saffron/30 bg-saffron/5 p-4 text-sm">
          <div className="font-mono text-[11px] uppercase tracking-widest text-saffron mb-2">Your picks</div>
          {v.your_items.map((i) => <div key={i.dish_id} className="flex justify-between"><span>{i.qty}× {i.name}</span><span className="tnum">{inr(i.line_total)}</span></div>)}
          <div className="flex justify-between border-t border-ash mt-2 pt-2 font-medium"><span>Your share</span><span className="tnum">{inr(total)}</span></div>
        </motion.div>)}

      <ul className="mt-6 divide-y divide-ash">
        {safe.map((d) => (
          <li key={d.id} className="py-3 flex items-center gap-3">
            <div className="flex-1 min-w-0">
              <div className="truncate">{d.name}</div>
              <div className="text-[11px] text-muted tnum">{inr(d.price)} · ★ {d.rating} · {d.eta_minutes} min{d.spice >= 3 ? " · spicy" : ""}</div>
            </div>
            {qty(d.id) ? (
              <div className="flex items-center gap-2">
                <button aria-label={`One less ${d.name}`} disabled={busy === d.id} onClick={() => setQty(d, qty(d.id) - 1)} className="size-8 grid place-items-center rounded-lg bg-ash cursor-pointer"><Minus size={14} /></button>
                <span className="w-5 text-center tnum">{qty(d.id)}</span>
                <button aria-label={`One more ${d.name}`} disabled={busy === d.id || qty(d.id) >= 10} onClick={() => setQty(d, qty(d.id) + 1)} className="size-8 grid place-items-center rounded-lg bg-ash cursor-pointer disabled:opacity-30"><Plus size={14} /></button>
              </div>
            ) : (
              <button disabled={busy === d.id || !v.restaurant.open} onClick={() => setQty(d, 1)} className="rounded-lg border border-ash px-3 py-1.5 text-sm hover:border-saffron/60 cursor-pointer disabled:opacity-40">Add</button>
            )}
          </li>))}
      </ul>
      {!safe.length && v.dishes.length > 0 && (
        <p className="mt-6 rounded-2xl border border-turmeric/40 bg-turmeric/5 p-4 text-sm">
          Nothing on this menu is safe for you. Tell {v.host}: Genie can find a place that works for everyone ("group order for us").
        </p>)}
      {hidden > 0 && safe.length > 0 && <p className="text-xs text-muted mt-3">{hidden} dish{hidden > 1 ? "es" : ""} hidden: not safe for your diet or allergies.</p>}
    </Shell>
  );
}

const Shell = ({ children }: { children: React.ReactNode }) => (
  <main className="glow min-h-dvh px-5 py-12"><div className="max-w-xl mx-auto">
    <a href="/" className="font-display text-xl"><span className="text-saffron italic">Genie</span> <span className="text-muted text-sm font-sans">by Twiggy</span></a>
    <div className="mt-8">{children}</div>
  </div></main>
);
