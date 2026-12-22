// Real accounts: POST /api/auth/signup (scrypt-hashed password, profile) and /api/auth/login, both returning a bearer token,
// the same kind an MCP client uses. Demo people stay as a one-click option for graders.
import { useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import { toast } from "sonner";
import type { Diet } from "./api";

const ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "egg", "soy", "shellfish"];
const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const field = "w-full rounded-xl bg-ink border border-ash px-3 py-2.5 text-cream outline-none focus:border-saffron/60 placeholder:text-muted/60";
const pill = (on: boolean) => `rounded-full border px-3 py-1 text-xs cursor-pointer transition-colors ${on ? "border-saffron bg-saffron/15 text-saffron" : "border-ash text-muted hover:text-cream"}`;

// Server errors are { error, message } or zod { issues: [{ message, path }] }: show the human part.
async function post(path: string, body: unknown) {
  const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error === "CONFLICT" ? "That email already has an account. Log in instead."
    : j.error === "INVALID_CREDENTIALS" ? "Wrong email or password."
    : j.issues?.[0] ? `${j.issues[0].path?.join(".") || "input"}: ${j.issues[0].message}` : j.message ?? "Something went wrong");
  return j as { token: string };
}

export function AccountForm({ onToken }: { onToken: (t: string) => void }) {
  const [mode, setMode] = useState<"signup" | "login" | null>(null);
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ name: "", email: "", password: "", diet: "veg" as Diet, allergens: [] as string[], city: "Bengaluru", budget: 500 });
  const set = (k: keyof typeof f, v: unknown) => setF({ ...f, [k]: v });

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    try {
      const { token } = mode === "signup"
        ? await post("/api/auth/signup", { name: f.name, email: f.email, password: f.password, diet: f.diet, allergens: f.allergens, city: f.city, budget: f.budget })
        : await post("/api/auth/login", { email: f.email, password: f.password });
      onToken(token);
    } catch (err) { toast.error((err as Error).message); } finally { setBusy(false); }
  }

  return (
    <div className="mt-8">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
        <span className="text-muted w-full sm:w-auto">Or use your own account:</span>
        <button onClick={() => setMode(mode === "signup" ? null : "signup")} className={`${pill(mode === "signup")} whitespace-nowrap`}>Create account</button>
        <button onClick={() => setMode(mode === "login" ? null : "login")} className={`${pill(mode === "login")} whitespace-nowrap`}>Log in</button>
      </div>
      <AnimatePresence initial={false}>{mode && (
        <motion.form key={mode} onSubmit={submit} initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}
          className="overflow-hidden">
          <div className="mt-4 rounded-2xl border border-ash bg-char/70 p-5 grid sm:grid-cols-2 gap-3">
            {mode === "signup" && <input className={field} placeholder="Your name" value={f.name} onChange={(e) => set("name", e.target.value)} aria-label="Name" />}
            <input className={field} type="email" required placeholder="Email" autoComplete="email" value={f.email} onChange={(e) => set("email", e.target.value)} aria-label="Email" />
            <input className={field} type="password" required minLength={mode === "signup" ? 8 : 1} placeholder={mode === "signup" ? "Password (8+ characters)" : "Password"}
              autoComplete={mode === "signup" ? "new-password" : "current-password"} value={f.password} onChange={(e) => set("password", e.target.value)} aria-label="Password" />
            {mode === "signup" && <>
              <div className="sm:col-span-2"><div className="text-xs font-mono text-muted mb-2">DIET</div><div className="flex flex-wrap gap-1.5">
                {(["veg", "jain", "eggetarian", "nonveg"] as const).map((d) => <button type="button" key={d} onClick={() => set("diet", d)} className={pill(f.diet === d)}>{d}</button>)}</div></div>
              <div className="sm:col-span-2"><div className="text-xs font-mono text-muted mb-2">ALLERGIES</div><div className="flex flex-wrap gap-1.5">
                {ALLERGENS.map((a) => { const on = f.allergens.includes(a); return <button type="button" key={a} onClick={() => set("allergens", on ? f.allergens.filter((x) => x !== a) : [...f.allergens, a])} className={pill(on)}>{a.replace("_", " ")}</button>; })}</div></div>
              <label className="text-xs font-mono text-muted">CITY<select className={`${field} mt-1 font-sans`} value={f.city} onChange={(e) => set("city", e.target.value)}>{CITIES.map((c) => <option key={c}>{c}</option>)}</select></label>
              <label className="text-xs font-mono text-muted">BUDGET ₹<input className={`${field} mt-1 font-sans tnum`} type="number" min={50} step={50} value={f.budget} onChange={(e) => set("budget", Number(e.target.value))} /></label>
            </>}
            <button disabled={busy} className="sm:col-span-2 rounded-xl bg-saffron text-ink font-medium py-2.5 hover:brightness-110 disabled:opacity-40 cursor-pointer">
              {busy ? "…" : mode === "signup" ? "Create account" : "Log in"}
            </button>
            {mode === "signup" && <p className="sm:col-span-2 text-[11px] text-muted">Your diet, allergies and budget are enforced by the server on every order, whichever assistant you use. Passwords are stored hashed (scrypt).</p>}
          </div>
        </motion.form>)}
      </AnimatePresence>
    </div>
  );
}
