# Genie — design and build plan

Submit **Wed 24 Dec**. Backend + MCP are live at https://twiggy-m5b5.onrender.com. This plan covers Genie (web + agent), evals and docs.

## 1. Design direction: "Midnight Masala"

Not another purple-gradient AI landing page. Genie looks like a late-night Indian kitchen shot for a food magazine: warm darkness, spice colours, editorial serif, and the product (a real agent placing a real order) as the hero.

**Palette** (warm, not neutral grey; every colour has a job)

| Token | Hex | Used for |
|---|---|---|
| `ink` | `#0F0B08` | page background (warm black, never `#000`) |
| `char` | `#1A1410` | cards, chat surface |
| `ash` | `#2A211B` | borders, dividers |
| `cream` | `#F4EADB` | primary text |
| `muted` | `#A8998A` | secondary text |
| `saffron` | `#F2A93B` | primary accent, CTAs, Genie's voice |
| `chili` | `#E4572E` | spice level, blocked / danger |
| `cardamom` | `#8DB87A` | safe / allowed / delivered |
| `turmeric` | `#E8C547` | warnings (over budget, ask again) |

Grain overlay (SVG noise at 4% opacity) over everything, plus a slow radial "warm light" glow behind the hero, gives the photographic colour grade without photos.

**Type**
- Display: **Fraunces** (variable serif, optical size + "soft" axis): headlines, dish names, prices in the cart.
- UI/body: **Geist**.
- Tool trace + order ids: **Geist Mono**, so the "machine" layer reads as different from the conversation.
- Scale: 72/48/32/20/16/14/12, tight tracking on display, `tabular-nums` on every price and ETA.

**Motion rules** (motion library, all respect `prefers-reduced-motion`)
- Springs, not linear easing: `stiffness 260, damping 26` for UI; slower `120/20` for hero.
- Things enter from where they come from: tool chips slide out of Genie's message; dishes fly into the cart panel; status steps fill left to right.
- Nothing animates for more than 600 ms except ambient background.

## 2. Pages and signature details

### Landing (`/`)
1. **Custom loading screen**: a brass *tadka* pan; spice particles (mustard seeds, curry leaves as SVG) pop and settle into the Genie logo, then the page wipes up. Max 1.2 s, skipped on repeat visits (sessionStorage).
2. **Hero: the product is the demo.** Left: Fraunces headline *"Order dinner by saying what you want."*. Right: a live, auto-playing chat replay of the brief's own example (*"spicy under ₹300, 30 min, no peanuts, I'm veg"*), with typed text, tool-call chips appearing (`search_restaurants · veg · ≤₹300 · spice≥2`), a blocked peanut dish crossed out in chili red, the cart filling, then *"Shall I place it?"*. Inspired by Typesense's interactive hero and Clerk's in-hero demo.
3. **"Works in any assistant" strip**: Claude, ChatGPT, Gemini, Cursor marks + a copyable MCP config snippet (`/mcp` + bearer token).
4. **Guardrails, shown, not claimed**: three cards that each replay one trap: allergen trap, injected restaurant text being ignored (shown with a "quarantined" label), budget/₹2,000 re-confirm.
5. **How it works**: scroll-driven line from *You → Genie → MCP → Twiggy kitchen → your door*, each node lighting up as you scroll (Lenis smooth scroll).
6. **City marquee** of the 6 cities + footer.

### App (`/chat`)
Three panes on desktop, stacked on mobile:
- **Left (thin):** profile chip (diet, allergens, budget, city), editable; past orders ("your usual").
- **Centre:** streaming chat. Genie's messages in Fraunces-italic name + Geist body. Every tool call renders as a collapsible mono "receipt" chip: name, args, duration, result summary; errors in chili with the guardrail reason. Suggested prompts on empty state. Voice button (bonus).
- **Right:** live **cart panel**: dishes animate in, quantity changes tick like an odometer, budget bar fills saffron → turmeric → chili as it approaches/exceeds budget. On `preview_order` it flips into a **ticket** with a perforated edge and *Confirm* / *Change* buttons; confirm sends "yes".
- After ordering: **tracking card** with 5-step progress (Placed → Accepted → Preparing → Out for delivery → Delivered), a scooter icon moving along a dotted route, pushed live over SSE (G3). Confetti in spice colours on Delivered.

**Small details list**: custom cursor glow on hero only; focus rings in saffron; skeleton shimmer in warm tones; toasts (sonner) styled as order slips; favicon that changes to a steam animation while Genie is thinking; page title shows order status; empty, error and offline states all designed; keyboard: `/` focuses input, `Esc` cancels; 404 page ("This dish isn't on the menu").

## 3. Images

Our Gemini key's free tier has **no image-generation quota** (limit 0). Options, in order of preference:
1. **Enable billing on the Gemini key** (a few cents per image, about 12 images in total) → generate a consistent, art-directed set with `gemini-3.1-flash-image`: hero dish spreads for each cuisine, plus cuisine tiles. One prompt template keeps colour grade consistent (charcoal, warm side light, saffron tones).
2. **Hand-built SVG illustration set** (spices, thali, scooter, brass pan): fully on-brand, tiny, animatable; no photos.
3. Free-licence stock photos (Unsplash), colour-graded in CSS to match. Weakest: least distinctive.

Plan: 2 for all UI iconography and the loader regardless; 1 for photography if billing is enabled, else 3.

## 4. Architecture additions

```
web/ (Vite + React 19 + Tailwind 4 + motion)  ──build──▶ web/dist, served by Express
        │  useChat (@ai-sdk/react)                            same origin, one Render service
        ▼
POST /api/chat  (src/agent.ts)
   streamText(gemini-3-flash-preview → fallback gemini-3.5-flash-lite)
   tools = createMCPClient({ http, url: /mcp, Authorization: user's token })   ← same tools as Claude Desktop
   + code-side checks (no place_order unless last user turn is an explicit yes)
GET /api/orders/:id/stream  (SSE)  ← live tracking
```

- **Model**: `gemini-3-flash-preview` was precise in the spike (search → add → preview, then stopped and asked). `3.5-flash-lite` read "spicy" as spice ≥1: fallback only. `3.5-flash` was overloaded at test time.
- **Ask vs act** (walkthrough question): ask exactly one question when a required slot (what / constraint) is missing or the top two options are tied; otherwise act, always ending at a preview.
- **Free-tier risk**: evals (25+ intents × ~4 model calls) may hit Gemini free daily limits; billing also fixes this.

## 5. Schedule

| When | Work |
|---|---|
| **Mon 22 AM** | Agent endpoint + streaming + tool trace; serve web from Express; deploy |
| **Mon 22 PM** | Design system (tokens, fonts, grain), app layout, cart panel, ticket preview |
| **Tue 23 AM** | Landing page, loader, hero replay, guardrail cards, scroll story |
| **Tue 23 PM** | SSE tracking, preference memory, eval script (25+ intents), fix failures, record numbers |
| **Wed 24 AM** | Voice + Hinglish bonus, mobile pass, accessibility pass, README + ARCHITECTURE.md |
| **Wed 24 PM** | Final live checks, uptime pinger, **submit** |

## 6. Installed (Sun 21)

- Server: `ai@7`, `@ai-sdk/google`, `@ai-sdk/mcp`
- Web: `react@19`, `vite@8`, `tailwindcss@4`, `motion`, `@ai-sdk/react`, `lucide-react`, `sonner`, `lenis`, `canvas-confetti`, `clsx`, Fraunces / Geist / Geist Mono (self-hosted via Fontsource)
- Verified: Gemini tool-calling through our live MCP server end to end (spike, not committed).
