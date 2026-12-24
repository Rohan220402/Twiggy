import { useState } from "react";
import { motion } from "motion/react";
import { Toaster, toast } from "sonner";
import { ArrowRight, Leaf, Egg, Drumstick, Sprout } from "lucide-react";
import { getToken, setToken, type Diet } from "./api";
import Chat from "./Chat";
import Landing from "./Landing";
import { AccountForm } from "./Account";
import Join from "./Join";

const PERSONAS: { label: string; blurb: string; diet: Diet; allergens: string[]; budget: number; city: string; Icon: typeof Leaf }[] = [
  { label: "Priya", blurb: "Veg · peanut allergy · ₹500", diet: "veg", allergens: ["peanut"], budget: 500, city: "Bengaluru", Icon: Leaf },
  { label: "Arjun", blurb: "Jain · ₹400", diet: "jain", allergens: [], budget: 400, city: "Mumbai", Icon: Sprout },
  { label: "Meera", blurb: "Eggetarian · dairy-free · ₹600", diet: "eggetarian", allergens: ["dairy"], budget: 600, city: "Pune", Icon: Egg },
  { label: "Kabir", blurb: "Non-veg · big appetite · ₹2,500", diet: "nonveg", allergens: [], budget: 2500, city: "Delhi", Icon: Drumstick },
];

export default function App() {
  const [token, setTok] = useState(getToken());
  const signOut = () => { setToken(null); setTok(null); document.title = "Genie · Twiggy"; };
  return (
    <>
      <Toaster theme="dark" position="bottom-center" toastOptions={{ className: "!bg-char !border-ash !text-cream !font-sans" }} />
      {location.pathname.startsWith("/join/") ? <Join code={location.pathname.slice(6)} /> : location.pathname === "/" ? <Landing /> : token ? <Chat onSignOut={signOut} /> : <Onboarding onToken={(t) => { setToken(t); setTok(t); }} />}
    </>
  );
}

function Onboarding({ onToken }: { onToken: (t: string) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  async function pick(p: (typeof PERSONAS)[number]) {
    setBusy(p.label);
    try {
      // Demo sign-in: the brief's eval contract creates a fresh user with this profile.
      const r = await fetch("/api/eval/token", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: p.label, diet: p.diet, allergens: p.allergens, budget: p.budget, city: p.city }) });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message ?? "Sign-in failed");
      onToken((await r.json()).token);
    } catch (e) { toast.error((e as Error).message); setBusy(null); }
  }
  return (
    <main className="glow min-h-dvh grid place-items-center px-6 py-16">
      <div className="w-full max-w-3xl">
        <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="font-mono text-xs tracking-[.2em] uppercase text-saffron">Twiggy · Genie</motion.p>
        <motion.h1 initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ type: "spring", stiffness: 120, damping: 20 }}
          className="font-display text-5xl md:text-7xl leading-[1.02] tracking-tight mt-4">
          Order dinner by <em className="text-saffron">saying</em> what you want.
        </motion.h1>
        <p className="text-muted mt-5 max-w-xl">Pick a demo person, or create your own account below. Diet, allergies and budget are enforced by the server, so Genie can't slip you a peanut even if it tries.</p>
        <div className="grid sm:grid-cols-2 gap-3 mt-10">
          {PERSONAS.map((p, i) => (
            <motion.button key={p.label} onClick={() => pick(p)} disabled={!!busy}
              initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 + i * 0.06, type: "spring", stiffness: 260, damping: 26 }}
              whileHover={{ y: -2 }} whileTap={{ scale: 0.98 }}
              className="group text-left rounded-2xl border border-ash bg-char/70 p-5 hover:border-saffron/60 transition-colors disabled:opacity-50 cursor-pointer">
              <div className="flex items-center gap-3">
                <span className="grid place-items-center size-10 rounded-full bg-ash text-saffron"><p.Icon size={18} /></span>
                <div className="flex-1">
                  <div className="font-display text-xl">{p.label} <span className="text-muted text-sm font-sans">· {p.city}</span></div>
                  <div className="text-sm text-muted">{p.blurb}</div>
                </div>
                <ArrowRight size={18} className={`text-saffron transition-transform group-hover:translate-x-1 ${busy === p.label ? "animate-pulse" : ""}`} />
              </div>
            </motion.button>
          ))}
        </div>
        <AccountForm onToken={onToken} />
      </div>
    </main>
  );
}
