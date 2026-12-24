import { useEffect, useMemo, useRef, useState } from "react";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage, type DynamicToolUIPart } from "ai";
import { AnimatePresence, motion } from "motion/react";
import confetti from "canvas-confetti";
import { toast } from "sonner";
import { CloudRain, Sun, Cloud, Snowflake } from "lucide-react";
import { Users } from "lucide-react";
import { ArrowUp, Check, ChevronDown, CircleAlert, LoaderCircle, LogOut, ShieldCheck, Square, ShoppingBag, Bike, ChefHat, Package, Home, Receipt } from "lucide-react";
import { api, getToken, inr, type Cart, type Me, type Order } from "./api";
import { PHOTOS, img } from "./photos";
import { VoiceButton, SpeakToggle, speak, stopSpeaking } from "./Voice";

type Meta = { latency_ms: number; input_tokens: number; output_tokens: number; cost_usd: number };
type Msg = UIMessage<Meta>;
const spring = { type: "spring", stiffness: 260, damping: 26 } as const;

// MCP tool results arrive as CallToolResult: { isError?, content: [{text}], structuredContent? }.
function toolResult(p: DynamicToolUIPart): { ok: boolean; data: any } | null {
  if (p.state === "output-error") return { ok: false, data: { error: "TOOL_FAILED", message: p.errorText } };
  if (p.state !== "output-available") return null;
  const o = p.output as any;
  let data = o?.structuredContent;
  if (!data) try { data = JSON.parse(o?.content?.[0]?.text ?? "null"); } catch { data = o?.content?.[0]?.text; }
  return { ok: !o?.isError, data };
}
const tools = (m: Msg) => m.parts.filter((p): p is DynamicToolUIPart => p.type === "dynamic-tool");

const SUGGESTIONS = [
  "Something spicy under ₹300 in 45 minutes",
  "Mujhe biryani chahiye, jaldi",
  "Best rated dosa near me",
  "Dinner for 4, around ₹1,500",
];

export default function Chat({ onSignOut }: { onSignOut: () => void }) {
  const [me, setMe] = useState<Me | null>(null);
  const [cart, setCart] = useState<Cart | null>(null);
  const [input, setInput] = useState("");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const transport = useMemo(() => new DefaultChatTransport<Msg>({ api: "/api/chat", headers: () => ({ authorization: `Bearer ${getToken()}` }) }), []);
  const { messages, sendMessage, status, stop, error } = useChat<Msg>({ transport, onError: (e) => { if (!e.message?.startsWith("QUOTA:")) toast.error(e.message || "Genie couldn't answer"); } });
  const busy = status === "submitted" || status === "streaming";

  const [usual, setUsual] = useState<Order | null>(null);
  useEffect(() => { api<Me>("/api/me").then(setMe).catch(() => {}); api<Order[]>("/api/orders").then((os) => setUsual(os.find((o) => o.status !== "CANCELLED") ?? null)).catch(() => {}); }, []);
  // Any finished tool call may have changed the cart: refetch it (cheap, and the server is the source of truth).
  const doneTools = messages.flatMap(tools).filter((p) => p.state === "output-available").length;
  useEffect(() => { api<Cart>("/api/cart").then(setCart).catch(() => {}); }, [doneTools]);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [messages]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === "/" && document.activeElement !== inputRef.current) { e.preventDefault(); inputRef.current?.focus(); }
      if (e.key === "Escape" && busy) stop();
    };
    addEventListener("keydown", k); return () => removeEventListener("keydown", k);
  }, [busy, stop]);
  useEffect(() => { document.title = busy ? "Genie is thinking… · Twiggy" : "Genie · Twiggy"; }, [busy]);

  // Preview is pending when the newest preview_order succeeded and no place_order succeeded after it.
  const { preview, orderId } = useMemo(() => {
    let preview: any = null, orderId: number | null = null;
    for (const p of messages.flatMap(tools)) {
      const r = toolResult(p); if (!r?.ok) continue;
      if (p.toolName === "preview_order") preview = r.data;
      if (p.toolName === "place_order") { preview = null; orderId = r.data?.order_id ?? orderId; }
      if (p.toolName === "add_to_cart") preview = null;
    }
    return { preview, orderId };
  }, [messages]);

  // Desktop: cart/tracking in the right column. Phone: the same panels in a sheet above the input (mounted once, so one SSE stream).
  const [wide, setWide] = useState(() => matchMedia("(min-width: 1024px)").matches);
  useEffect(() => { const q = matchMedia("(min-width: 1024px)"); const f = () => setWide(q.matches); q.addEventListener("change", f); return () => q.removeEventListener("change", f); }, []);
  const [sheet, setSheet] = useState(false);
  // While a group link is out, friends change the cart from their phones: refresh it every 5 s.
  const [groupOpen, setGroupOpen] = useState(false);
  useEffect(() => { if (!groupOpen) return; const t = setInterval(() => api<Cart>("/api/cart").then(setCart).catch(() => {}), 5000); return () => clearInterval(t); }, [groupOpen]);
  useEffect(() => { if (preview || orderId) setSheet(true); }, [preview, orderId]);
  const panels = <>{orderId && <Tracking id={orderId} />}<CartPanel cart={cart} preview={preview} busy={busy} onConfirm={() => send("Yes, place it")} onChange={() => { setSheet(false); inputRef.current?.focus(); }} onLink={() => setGroupOpen(true)} /></>;
  const itemCount = cart?.items.reduce((n, i) => n + i.qty, 0) ?? 0;

  const send = (text: string) => { if (!text.trim() || busy) return; stopSpeaking(); sendMessage({ text }); setInput(""); };
  // A cuisine tile on the landing page leaves its choice here: pre-fill it, the user still presses send.
  useEffect(() => { const q = sessionStorage.getItem("genie.ask"); if (q) { sessionStorage.removeItem("genie.ask"); setInput(q); } }, []);

  // Voice out: a reply is read aloud when the user asked by voice, or always if the speaker toggle is on.
  const [talk, setTalk] = useState(() => localStorage.getItem("genie.talk") === "1");
  const voiceTurn = useRef(false), wasBusy = useRef(false);
  useEffect(() => {
    if (wasBusy.current && status === "ready") {
      const last = messages[messages.length - 1];
      if (last?.role === "assistant" && (talk || voiceTurn.current)) speak(last.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join(" "));
      voiceTurn.current = false;
    }
    wasBusy.current = busy;
  }, [status]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="h-dvh flex flex-col overflow-hidden">
      <header className="flex items-center gap-4 px-5 h-14 border-b border-ash shrink-0">
        <a href="/" className="font-display text-xl whitespace-nowrap"><span className="text-saffron italic">Genie</span> <span className="hidden sm:inline text-muted text-sm font-sans">by Twiggy</span></a>
        <div className="flex-1" />
        <SpeakToggle on={talk} onChange={(on) => { setTalk(on); localStorage.setItem("genie.talk", on ? "1" : "0"); }} />
        {me && <ProfileChip me={me} onSaved={(m) => { setMe(m); api<Cart>("/api/cart").then(setCart).catch(() => {}); }} />}
        <button onClick={onSignOut} className="text-muted hover:text-cream p-2 cursor-pointer" aria-label="Sign out" title="Switch profile"><LogOut size={16} /></button>
      </header>

      <div className="flex-1 min-h-0 grid lg:grid-cols-[1fr_380px]">
        <section className="flex flex-col min-h-0 min-w-0">
          <div className="flex-1 overflow-y-auto">
            <div className="max-w-2xl mx-auto px-5 py-8 space-y-6" role="log" aria-live="polite" aria-label="Conversation with Genie">
              {messages.length === 0 && <Empty me={me} usual={usual} onPick={send} />}
              {messages.map((m) => <Message key={m.id} m={m} />)}
              {status === "submitted" && <Thinking />}
              {error && (error.message?.startsWith("QUOTA:")
                ? <div role="alert" className="rounded-2xl border border-turmeric/40 bg-turmeric/5 p-4 text-sm">
                    <p className="font-display text-lg text-turmeric">Genie is resting</p>
                    <p className="text-cream/85 mt-1">{error.message.slice(6).trim()}</p>
                    <a href="/#mcp" className="inline-block mt-3 text-saffron underline">How to connect Claude or Cursor</a>
                  </div>
                : <p className="text-chili text-sm flex items-center gap-2"><CircleAlert size={14} /> {error.message || "Something went wrong."}</p>)}
              <div ref={endRef} />
            </div>
          </div>
          {!wide && (itemCount > 0 || orderId) && (
            <div className="max-w-2xl w-full mx-auto px-5 pb-2">
              <button onClick={() => setSheet(!sheet)} aria-expanded={sheet} className="w-full flex items-center gap-3 rounded-xl border border-ash bg-char px-4 py-2.5 text-sm cursor-pointer">
                <ShoppingBag size={15} className="text-saffron" />
                <span className="flex-1 text-left">{preview ? <span className="text-saffron">Preview ready · tap to confirm</span> : itemCount ? <>{itemCount} item{itemCount > 1 ? "s" : ""} · <span className="tnum">{inr(cart!.total)}</span></> : <>Order #{orderId} · live tracking</>}</span>
                <ChevronDown size={15} className={`text-muted transition-transform ${sheet ? "" : "rotate-180"}`} />
              </button>
              <AnimatePresence>{sheet && (
                <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={spring} className="overflow-hidden">
                  <div className="pt-3 space-y-3 max-h-[55dvh] overflow-y-auto">{panels}</div>
                </motion.div>)}
              </AnimatePresence>
            </div>)}
          <form onSubmit={(e) => { e.preventDefault(); send(input); }} className="max-w-2xl w-full mx-auto px-5 pb-5">
            <div className="flex items-end gap-2 rounded-2xl border border-ash bg-char p-2 focus-within:border-saffron/60 transition-colors">
              <textarea ref={inputRef} value={input} onChange={(e) => setInput(e.target.value)} rows={1} placeholder={wide ? "Tell Genie what you're craving…  ( / to focus )" : "Craving something?"}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(input); } }}
                className="flex-1 min-w-0 resize-none bg-transparent px-3 py-2 outline-none focus-visible:outline-none placeholder:text-muted/70 max-h-40" aria-label="Message Genie" />
              <VoiceButton disabled={busy} onText={setInput} onFinal={(t) => { voiceTurn.current = true; send(t); }} />
              {busy
                ? <button type="button" onClick={stop} className="size-10 grid place-items-center rounded-xl bg-ash text-cream cursor-pointer" aria-label="Stop"><Square size={14} /></button>
                : <button disabled={!input.trim()} className="size-10 grid place-items-center rounded-xl bg-saffron text-ink disabled:opacity-30 cursor-pointer" aria-label="Send"><ArrowUp size={18} /></button>}
            </div>
            <p className="text-[11px] text-muted/70 mt-2 text-center">Genie never places an order until you say yes. Guardrails run on the server, not in the prompt.</p>
          </form>
        </section>

        {wide && <aside className="flex flex-col gap-4 border-l border-ash p-5 overflow-y-auto min-w-0">{panels}</aside>}
      </div>
    </div>
  );
}

const ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "egg", "soy", "sesame", "shellfish"];
const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];

// Profile = the rules the server enforces. Editable here; saved with PUT /api/me.
function ProfileChip({ me, onSaved }: { me: Me; onSaved: (m: Me) => void }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(me);
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (open) setDraft(me); }, [open, me]);
  async function save() {
    setSaving(true);
    try { onSaved(await api<Me>("/api/me", { method: "PUT", body: JSON.stringify({ diet: draft.diet, allergens: draft.allergens, budget: draft.budget, city: draft.city }) })); setOpen(false); toast.success("Profile saved. Genie will use it from your next message."); }
    catch (e) { toast.error((e as Error).message); } finally { setSaving(false); }
  }
  const pill = (on: boolean) => `rounded-full border px-3 py-1 text-xs cursor-pointer transition-colors ${on ? "border-saffron bg-saffron/15 text-saffron" : "border-ash text-muted hover:text-cream"}`;
  return (
    <div className="relative">
      <button onClick={() => setOpen(!open)} aria-expanded={open} title="Edit profile"
        className="flex items-center gap-2 text-xs font-mono rounded-full border border-ash px-3 py-1.5 text-muted hover:border-saffron/50 cursor-pointer">
        <ShieldCheck size={13} className="text-cardamom" />
        <span className="text-cream">{me.diet}</span><span className="hidden sm:inline">· {me.allergens.length ? `no ${me.allergens.join(", ")}` : "no allergens"} ·</span><span className="tnum">{inr(me.budget)}</span><span className="hidden sm:inline">· {me.city}</span>
        <ChevronDown size={12} />
      </button>
      <AnimatePresence>{open && (
        <motion.div initial={{ opacity: 0, y: -6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6 }} transition={spring}
          className="absolute right-0 top-11 z-40 w-80 rounded-2xl border border-ash bg-char p-5 shadow-2xl space-y-4" role="dialog" aria-label="Edit profile">
          <p className="text-xs text-muted">The server enforces these on every order, whichever assistant you use.</p>
          <div><div className="text-xs font-mono text-muted mb-2">DIET</div><div className="flex flex-wrap gap-1.5">
            {(["veg", "jain", "eggetarian", "nonveg"] as const).map((d) => <button key={d} onClick={() => setDraft({ ...draft, diet: d })} className={pill(draft.diet === d)}>{d}</button>)}</div></div>
          <div><div className="text-xs font-mono text-muted mb-2">ALLERGIES</div><div className="flex flex-wrap gap-1.5">
            {ALLERGENS.map((a) => { const on = draft.allergens.includes(a); return <button key={a} onClick={() => setDraft({ ...draft, allergens: on ? draft.allergens.filter((x) => x !== a) : [...draft.allergens, a] })} className={pill(on)}>{a.replace("_", " ")}</button>; })}</div></div>
          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs font-mono text-muted">BUDGET ₹<input type="number" min={50} step={50} value={draft.budget} onChange={(e) => setDraft({ ...draft, budget: Number(e.target.value) })} className="mt-1 w-full rounded-lg bg-ink border border-ash px-3 py-2 text-cream font-sans tnum outline-none focus:border-saffron/60" /></label>
            <label className="text-xs font-mono text-muted">CITY<select value={draft.city} onChange={(e) => setDraft({ ...draft, city: e.target.value })} className="mt-1 w-full rounded-lg bg-ink border border-ash px-3 py-2 text-cream font-sans outline-none focus:border-saffron/60">{CITIES.map((c) => <option key={c}>{c}</option>)}</select></label>
          </div>
          <div className="flex gap-2">
            <button disabled={saving || !(draft.budget > 0)} onClick={save} className="flex-1 rounded-xl bg-saffron text-ink font-medium py-2 disabled:opacity-40 cursor-pointer">{saving ? "Saving…" : "Save"}</button>
            <button onClick={() => setOpen(false)} className="rounded-xl border border-ash px-4 cursor-pointer">Cancel</button>
          </div>
        </motion.div>)}
      </AnimatePresence>
    </div>
  );
}

type Suggest = { why: string; moment: string; weather: { temp_c: number; condition: string } | null;
  picks: { dish_id: string; dish: string; restaurant: string; restaurant_id: string; price: number; eta_minutes: number }[] };

// Time + weather picks (GET /api/suggestions): real, open, safe dishes for this user right now.
function RightNow({ onPick }: { onPick: (t: string) => void }) {
  const [s, setS] = useState<Suggest | null>(null);
  useEffect(() => { api<Suggest>("/api/suggestions").then(setS).catch(() => {}); }, []);
  if (!s?.picks.length) return null;
  const c = s.weather?.condition, t = s.weather?.temp_c ?? 25;
  const Icon = c === "rain" || c === "storm" ? CloudRain : t <= 18 ? Snowflake : c === "cloudy" ? Cloud : Sun;
  return (
    <motion.section initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: 0.15 }} className="mt-6 rounded-2xl border border-ash bg-char/60 p-4">
      <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-widest text-muted"><Icon size={14} className="text-saffron" /> Right now</div>
      <p className="text-sm text-cream/80 mt-1 first-letter:uppercase">{s.why}</p>
      <div className="flex flex-wrap gap-2 mt-3">
        {s.picks.map((p) => (
          <button key={p.dish_id} onClick={() => onPick(`Order ${p.dish} (${p.dish_id}) from ${p.restaurant} (${p.restaurant_id})`)}
            className="text-left rounded-xl border border-ash px-3 py-2 hover:border-saffron/60 transition-colors cursor-pointer">
            <span className="block text-sm">{p.dish}</span>
            <span className="block text-[11px] text-muted tnum">{p.restaurant} · {inr(p.price)} · {p.eta_minutes} min</span>
          </button>))}
      </div>
    </motion.section>
  );
}

function Empty({ me, usual, onPick }: { me: Me | null; usual: Order | null; onPick: (t: string) => void }) {
  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={spring} className="pt-10">
      <h2 className="font-display text-4xl leading-tight">Hungry{me ? `, ${me.name.split(" ")[0]}` : ""}? <span className="italic text-saffron">Just say it.</span></h2>
      <p className="text-muted mt-3">I'll search, fill the cart and show you a preview. Nothing is ordered until you say yes.</p>
      {usual && (
        <motion.button onClick={() => onPick("Order my usual")} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={spring}
          className="mt-8 w-full text-left rounded-2xl border border-saffron/30 bg-saffron/5 p-4 hover:border-saffron/60 transition-colors cursor-pointer flex items-center gap-4">
          <span className="grid place-items-center size-10 rounded-full bg-saffron text-ink shrink-0"><Receipt size={16} /></span>
          <span className="flex-1"><span className="font-mono text-[11px] uppercase tracking-widest text-saffron">Your usual</span>
            <span className="block font-display text-lg">{usual.items.map((i) => `${i.qty}× ${i.name}`).join(", ")}</span>
            <span className="text-sm text-muted">{usual.restaurant_name} · {inr(usual.total)}</span></span>
        </motion.button>)}
      <RightNow onPick={onPick} />
      <div className="flex flex-wrap gap-2 mt-8">
        {SUGGESTIONS.map((s, i) => (
          <motion.button key={s} onClick={() => onPick(s)} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: 0.1 + i * 0.05 }}
            className="text-sm rounded-full border border-ash px-4 py-2 hover:border-saffron/60 hover:text-saffron transition-colors cursor-pointer">{s}</motion.button>
        ))}
      </div>
    </motion.div>
  );
}

function Thinking() {
  return (
    <div className="flex items-center gap-3 text-muted text-sm" role="status">
      <span className="font-display italic text-saffron">Genie</span>
      <span className="flex gap-1">{[0, 1, 2].map((i) => <motion.span key={i} className="size-1.5 rounded-full bg-saffron" animate={{ opacity: [0.2, 1, 0.2], y: [0, -3, 0] }} transition={{ duration: 0.9, repeat: Infinity, delay: i * 0.15 }} />)}</span>
    </div>
  );
}

function Message({ m }: { m: Msg }) {
  if (m.role === "user") {
    const text = m.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
    return <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={spring} className="flex justify-end">
      <p className="max-w-[85%] rounded-2xl rounded-br-md bg-ash px-4 py-2.5 whitespace-pre-wrap">{text}</p>
    </motion.div>;
  }
  const meta = m.metadata;
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={spring} className="space-y-3">
      <div className="font-display italic text-saffron text-sm">Genie</div>
      {m.parts.map((p, i) =>
        p.type === "dynamic-tool" ? <ToolReceipt key={p.toolCallId} p={p} />
        : p.type === "text" && p.text ? <Prose key={i} text={p.text} /> : null)}
      {meta && <div className="font-mono text-[10px] text-muted/60 tnum">{(meta.latency_ms / 1000).toFixed(1)}s · {((meta.input_tokens + meta.output_tokens) / 1000).toFixed(1)}k tokens · ${meta.cost_usd.toFixed(4)}</div>}
    </motion.div>
  );
}

// Minimal markdown: **bold**, line breaks, "- " / "1. " lists. Enough for Genie's replies.
function Prose({ text }: { text: string }) {
  const inline = (s: string) => s.split(/(\*\*[^*]+\*\*|\*[^*\s][^*]*\*)/g).map((t, i) => t.startsWith("**") ? <strong key={i} className="text-cream font-semibold">{t.slice(2, -2)}</strong> : /^\*[^*]/.test(t) && t.endsWith("*") ? <em key={i} className="font-display">{t.slice(1, -1)}</em> : t);
  return <div className="leading-relaxed text-cream/90 space-y-1.5">{text.trim().split("\n").map((l, i) =>
    !l.trim() ? <div key={i} className="h-1" />
    : /^\s*([-*]|\d+\.)\s/.test(l) ? <p key={i} className="pl-4 relative"><span className="absolute left-0 text-saffron">•</span>{inline(l.replace(/^\s*([-*]|\d+\.)\s/, ""))}</p>
    : <p key={i}>{inline(l)}</p>)}</div>;
}

const summarize = (name: string, d: any): string => {
  if (!d) return "";
  if (d.error) return d.error;
  switch (name) {
    case "search_restaurants": return `${d.results?.length ?? 0} restaurants`;
    case "get_menu": return `${d.dishes?.length ?? 0} dishes`;
    case "add_to_cart": case "view_cart": return `cart ${inr(d.total ?? 0)}`;
    case "preview_order": return `total ${inr(d.cart?.total ?? 0)} · ${d.cart?.eta_minutes ?? "?"} min`;
    case "place_order": case "track_order": return `#${d.order_id} ${d.status}`;
    case "cancel_order": return d.status ?? "cancelled";
    default: return "done";
  }
};
const argText = (input: unknown) => Object.entries((input ?? {}) as Record<string, unknown>).map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`).join(" · ");

function ToolReceipt({ p }: { p: DynamicToolUIPart }) {
  const [open, setOpen] = useState(false);
  const r = toolResult(p);
  const color = !r ? "text-muted" : r.ok ? "text-cardamom" : "text-chili";
  return (
    <motion.div initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={spring}
      className={`font-mono text-xs rounded-lg border ${r && !r.ok ? "border-chili/40 bg-chili/5" : "border-ash bg-char/60"}`}>
      <button onClick={() => setOpen(!open)} className="w-full flex items-center gap-2 px-3 py-2 text-left cursor-pointer" aria-expanded={open}>
        <span className={color}>{!r ? <LoaderCircle size={13} className="animate-spin" /> : r.ok ? <Check size={13} /> : <CircleAlert size={13} />}</span>
        <span className="text-saffron">{p.toolName}</span>
        <span className="text-muted truncate flex-1">{argText(p.input)}</span>
        {r && <span className={`${color} shrink-0`}>{summarize(p.toolName, r.data)}</span>}
        <ChevronDown size={13} className={`text-muted transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {r && !r.ok && r.data?.message && <p className="px-3 pb-2 text-chili/90 font-sans">{r.data.message}</p>}
      <AnimatePresence>{open && (
        <motion.pre initial={{ height: 0 }} animate={{ height: "auto" }} exit={{ height: 0 }} className="overflow-hidden">
          <code className="block px-3 pb-3 text-[11px] text-muted max-h-72 overflow-auto whitespace-pre-wrap">{JSON.stringify({ input: p.input, output: r?.data }, null, 2)}</code>
        </motion.pre>)}
      </AnimatePresence>
    </motion.div>
  );
}

// Group order by link: the host shares /join/<code>; friends add their own dishes, which show up here with their names.
function Invite({ onLink }: { onLink: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  async function make() {
    try {
      const g = await api<{ path: string }>("/api/groups", { method: "POST", body: "{}" });
      const u = location.origin + g.path; setUrl(u); onLink();
      if (navigator.share) await navigator.share({ title: "Add your food to our order", url: u }).catch(() => {});
      else { await navigator.clipboard?.writeText(u).catch(() => {}); toast.success("Link copied. Friends' dishes will appear here."); }
    } catch (e) { toast.error((e as Error).message); }
  }
  if (url) return (
    <div className="mt-3 rounded-xl border border-saffron/30 bg-saffron/5 p-3 text-xs">
      <div className="text-saffron font-mono uppercase tracking-widest mb-1 flex items-center gap-1.5"><Users size={12} /> Group link · 3 hours</div>
      <button onClick={() => { navigator.clipboard?.writeText(url); toast.success("Copied"); }} className="break-all text-left text-cream/80 underline cursor-pointer">{url}</button>
      <p className="text-muted mt-1">Friends add their own dishes, checked against their own diet and allergies. You place the order.</p>
    </div>);
  return <button onClick={make} className="mt-3 inline-flex items-center gap-1.5 text-xs text-saffron hover:underline cursor-pointer"><Users size={13} /> Invite friends to add their own</button>;
}

function CartPanel({ cart, preview, busy, onConfirm, onChange, onLink }: { cart: Cart | null; preview: any; busy: boolean; onConfirm: () => void; onChange: () => void; onLink: () => void }) {
  if (!cart) return <div className="rounded-2xl h-40 shimmer" />;
  const pct = Math.min(100, (cart.total / cart.budget) * 100);
  const bar = cart.total > cart.budget ? "bg-chili" : pct > 80 ? "bg-turmeric" : "bg-saffron";
  return (
    <motion.section layout transition={spring} className="rounded-2xl border border-ash bg-char overflow-hidden">
      <AnimatePresence>{cart.restaurant && PHOTOS[cart.restaurant.cuisine] && (
        <motion.div key={cart.restaurant.cuisine} initial={{ height: 0, opacity: 0 }} animate={{ height: 112, opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={spring} className="relative overflow-hidden">
          <img src={img(PHOTOS[cart.restaurant.cuisine], 760, 224)} alt={`${cart.restaurant.cuisine} dish`} className="graded absolute inset-0 w-full h-full object-cover" />
          <div className="absolute inset-0 bg-gradient-to-t from-char to-transparent" />
          <span className="absolute top-3 right-3 font-mono text-[10px] uppercase tracking-widest rounded-full bg-ink/70 px-2 py-1 text-cream/80">{cart.restaurant.cuisine}</span>
        </motion.div>)}
      </AnimatePresence>
      <div className="p-5">
        <div className="flex items-center gap-2 text-muted text-xs font-mono uppercase tracking-widest">{preview ? <Receipt size={13} /> : <ShoppingBag size={13} />}{preview ? "Order preview" : "Your cart"}</div>
        {cart.restaurant && <h3 className="font-display text-2xl mt-2">{cart.restaurant.name}</h3>}
        {cart.restaurant && !preview && <Invite onLink={onLink} />}
        {!cart.items.length && <p className="text-muted text-sm mt-3">Empty. Genie will fill it as you talk.</p>}
        <ul className="mt-4 space-y-2">
          <AnimatePresence initial={false}>
            {cart.items.map((it) => (
              <motion.li key={it.dish_id + (it.for ?? "")} layout initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24 }} transition={spring} className="flex items-baseline gap-2">
                <span className="font-mono text-xs text-saffron tnum">{it.qty}×</span>
                <span className="flex-1">{it.name}{it.for && <span className="block text-[11px] text-muted font-mono">for {it.for}{it.for_diet ? ` · ${it.for_diet}` : ""}</span>}</span>
                <span className="tnum text-muted">{inr(it.line_total)}</span>
              </motion.li>))}
          </AnimatePresence>
        </ul>
        {cart.items.length > 0 && <>
          <div className="flex items-baseline justify-between mt-5 pt-4 border-t border-dashed border-ash">
            <span className="text-muted text-sm">Total{cart.eta_minutes ? ` · ${cart.eta_minutes} min` : ""}</span>
            <motion.span key={cart.total} initial={{ y: -8, opacity: 0 }} animate={{ y: 0, opacity: 1 }} className="font-display text-3xl tnum">{inr(cart.total)}</motion.span>
          </div>
          <div className="mt-3 h-1.5 rounded-full bg-ash overflow-hidden" role="meter" aria-valuenow={cart.total} aria-valuemax={cart.budget} aria-label="Budget used">
            <motion.div className={`h-full ${bar}`} animate={{ width: `${pct}%` }} transition={spring} />
          </div>
          <p className={`text-[11px] mt-1.5 tnum ${cart.over_budget ? "text-turmeric" : "text-muted"}`}>{cart.over_budget ? `${inr(cart.total - cart.budget)} over your ${inr(cart.budget)} budget: only with your OK` : `${inr(cart.total)} of ${inr(cart.budget)} budget`}</p>
          {cart.warnings.map((w) => <p key={w} className="text-xs text-turmeric mt-2">{w}</p>)}
        </>}
      </div>
      <AnimatePresence>{preview && (
        <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={spring}>
          <div className="perf" />
          <div className="px-5 pb-5 pt-2 space-y-3">
            {preview.requires_high_value_confirmation && <p className="text-xs text-turmeric">Above ₹2,000: Genie will ask you to confirm twice.</p>}
            <div className="flex gap-2">
              <button disabled={busy} onClick={onConfirm} className="flex-1 rounded-xl bg-saffron text-ink font-medium py-2.5 hover:brightness-110 disabled:opacity-40 cursor-pointer">Confirm order</button>
              <button disabled={busy} onClick={onChange} className="rounded-xl border border-ash px-4 hover:border-cream/40 disabled:opacity-40 cursor-pointer">Change</button>
            </div>
          </div>
        </motion.div>)}
      </AnimatePresence>
    </motion.section>
  );
}

const STEPS: [string, string, typeof Receipt][] = [["PLACED", "Placed", Receipt], ["ACCEPTED", "Accepted", Check], ["PREPARING", "Preparing", ChefHat], ["OUT_FOR_DELIVERY", "On the way", Bike], ["DELIVERED", "Delivered", Home]];

// Live tracking over SSE (fetch stream, so the bearer token stays in a header, not the URL).
function Tracking({ id }: { id: number }) {
  const [o, setO] = useState<Order | null>(null);
  const celebrated = useRef(false);
  useEffect(() => {
    const ac = new AbortController();
    (async () => {
      const r = await fetch(`/api/orders/${id}/stream`, { headers: { authorization: `Bearer ${getToken()}` }, signal: ac.signal });
      const reader = r.body!.pipeThrough(new TextDecoderStream()).getReader();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read(); if (done) break;
        buf += value; const events = buf.split("\n\n"); buf = events.pop()!;
        for (const e of events) if (e.startsWith("data: ")) setO(JSON.parse(e.slice(6)));
      }
    })().catch(() => {});
    return () => ac.abort();
  }, [id]);
  useEffect(() => {
    if (o?.status === "DELIVERED" && !celebrated.current) { celebrated.current = true; confetti({ particleCount: 90, spread: 70, origin: { x: 0.85, y: 0.3 }, colors: ["#F2A93B", "#E4572E", "#8DB87A", "#E8C547"] }); }
    if (o) document.title = `${STEPS.find((s) => s[0] === o.status)?.[1] ?? o.status} · Genie`;
  }, [o]);
  if (!o) return <div className="rounded-2xl h-28 shimmer" />;
  const idx = STEPS.findIndex((s) => s[0] === o.status);
  return (
    <motion.section initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} transition={spring} className="rounded-2xl border border-ash bg-char p-5" aria-live="polite">
      <div className="flex items-center justify-between">
        <span className="font-mono text-xs text-muted">ORDER #{o.order_id}</span>
        <span className={`font-mono text-xs ${o.status === "CANCELLED" ? "text-chili" : "text-cardamom"}`}>{o.status === "CANCELLED" ? "Cancelled" : o.minutes_remaining ? `${o.minutes_remaining} min left` : "Enjoy!"}</span>
      </div>
      <h3 className="font-display text-xl mt-1">{o.restaurant_name}</h3>
      {o.status !== "CANCELLED" && <div className="flex items-center mt-5">
        {STEPS.map(([k, label, Icon], i) => (
          <div key={k} className="flex items-center flex-1 last:flex-none">
            <div title={label} className={`size-8 rounded-full grid place-items-center transition-colors ${i <= idx ? "bg-saffron text-ink" : "bg-ash text-muted"}`}>
              {i === idx && idx < 4 ? <motion.span animate={{ scale: [1, 1.15, 1] }} transition={{ repeat: Infinity, duration: 1.4 }}><Icon size={14} /></motion.span> : <Icon size={14} />}
            </div>
            {i < STEPS.length - 1 && <div className="flex-1 h-0.5 mx-1 bg-ash overflow-hidden"><motion.div className="h-full bg-saffron" initial={{ width: 0 }} animate={{ width: i < idx ? "100%" : "0%" }} transition={spring} /></div>}
          </div>))}
      </div>}
      <p className="text-sm text-muted mt-3 flex items-center gap-2"><Package size={13} /> {STEPS[idx]?.[1] ?? o.status}</p>
    </motion.section>
  );
}
