# Progress tracker

Single source of truth for what is built, what is next, and what is still missing. Updated at the end of every work session.
Submit: **Wed 24 Dec 2026**. Plan: [GENIE_PLAN.md](GENIE_PLAN.md). Live: https://twiggy-m5b5.onrender.com (`/mcp`, `/health`).

_Last updated: Mon 22 Dec 2026, ~7:30 pm — official dataset live; official eval running._

## Scorecard vs brief

| Area (points) | Status | Notes |
|---|---|---|
| Auth & data model (10) | ✅ Done | scrypt passwords, hashed bearer tokens, per-user isolation, typed schema |
| Commerce API (15) | ✅ Done | filters, ETA, cart, lifecycle simulator, closed-restaurant rule |
| MCP server (20) | ✅ Done | 8 typed tools, per-user bearer, confirmation flow; tested in MCP Inspector + live |
| Agent quality (20) | 🟡 Working | multi-turn via own MCP, picks best + previews, Hinglish replies; evals pending |
| Guardrails (15) | ✅ Done | server: diet, allergens, budget, ₹2,000, injected text; agent: code-side yes-gate on place_order |
| Evals (10) | ⬜ Not started | script over 25+ intents (Tue) |
| Engineering (10) | 🟡 Partial | deployed, 20 tests, secret guard; README + ARCHITECTURE.md missing |
| Bonus (+30) | 🟡 Started | Hinglish works; voice (Wed) |

## ✅ Built

**Data**
- Synthetic messy dataset: 120 restaurants, 3,060 raw dishes, 40 intents (`scripts/gen-data.ts`)
- Cleaning + feature step (`src/clean.ts`): city aliases, price/spice/prep parsing, dedup, outliers, name-implied allergens; unknown safety fields → unsafe side
- Regression fix: `"Rs. 250"` parsed as 0.25 (found in Inspector testing)

**Backend** (`src/`)
- Postgres via Neon (prod) or PGlite (local/tests); auto-seed on first boot
- `POST /api/eval/token` (required contract), signup/login, `/api/me`
- Commerce: search, menu with `orderable`/`blocked_reason`, cart (final-quantity semantics, single restaurant), preview → confirmation id (10 min, single use, cart-hash bound) → place (one transaction, per-user lock), track (time-derived status), cancel (PLACED/ACCEPTED only)
- Rate limit on auth/eval endpoints; TLS cert verification to Neon

**MCP** (`src/mcp.ts`)
- Streamable HTTP at `/mcp`, stateless, server-per-request bound to the token's user, 401 + `WWW-Authenticate`
- 8 tools with input + output schemas (Gemini-portable: no nullable type arrays), annotations, business errors as readable `isError` results

**Quality & ops**
- 19 tests (API, cleaning, real MCP client); live grader-style smoke test passed
- Deployed on Render (Singapore) + Neon (Singapore); public repo
- Pre-commit secret guard (`scripts/check-secrets.mjs`, install with `npm run hooks`); full history scanned clean

**Genie** (`src/agent.ts`, `web/`)
- Agent talks to our own `/mcp` over loopback with the user's token: the web app exercises the same path as Claude/Cursor
- Model fallback wrapper (3-flash → 3.5-flash-lite) on call failure; code gate returns NEEDS_EXPLICIT_YES unless the latest user turn is a yes (test in `test/agent.test.ts`)
- Verified in browser: search → add → preview ticket → Confirm → order #, tracking; Hinglish biryani run

**Genie prep**
- `web/` scaffold: Vite 8, React 19, Tailwind 4, motion, AI SDK React, Lenis, sonner, fonts
- Server libs: `ai@7`, `@ai-sdk/google`, `@ai-sdk/mcp`; Gemini tool-calling through live MCP verified (`gemini-3-flash-preview`)

## ⏭ To build (in order)

**Mon 22**
- [x] `src/agent.ts`: `POST /api/chat`, streamText + MCP client to own `/mcp`, system prompt, model fallback (3-flash → 3.5-flash-lite), code-side gate (no `place_order` unless last user turn is an explicit yes), per-turn latency/tokens/cost metadata
- [x] Serve `web/dist` from Express; build step on Render (postinstall builds web only on Render)
- [x] Demo login: 4 personas via the eval-token contract (signup/login UI skipped: API exists)
- [x] Design system ("Midnight Masala" tokens, fonts, grain)
- [x] Chat app: streaming, tool-call receipts, cart panel, preview ticket with Confirm/Change; tracking card (polls 4s until SSE), per-turn latency/tokens/cost, / and Esc shortcuts

**Tue 23**
- [x] Landing: loader, hero replay, works-in-any-assistant strip, guardrail cards, scroll story, city marquee (/ = landing, /chat = app)
- [x] Live tracking over SSE (G3): `GET /api/orders/:id/stream`, token in header (fetch stream, not EventSource), test added
- [x] Preference memory (G2): last 5 orders go into Genie's system prompt ("the usual", "same as last time"); "Your usual" card on the chat start screen
- [x] Eval script `scripts/eval.ts` (40 intents) → `docs/EVAL.md` + `eval/results.json`; README summary still to write
- [ ] Fix eval failures; write up one failure + change for the walkthrough

**Wed 24**
- [ ] Hinglish + voice (bonus)
- [x] Mobile pass (22 Dec): account form, mic + EN toggle, Right now card, group cart labels checked at 375px; fixed wrapping account buttons, clipped input placeholder, wrapping logo
- [x] Red-team review (22 Dec): `npm run redteam`, 69 attacks, 19 holes found and fixed, runs in CI
- [x] Bonus gaps vs brief: voice OUT (Genie speaks replies), group order via shared link (live-tested 22 Dec)
- [ ] Tomorrow: injection attacks on Genie itself (needs AI quota)
- [x] 23 Dec: tested in Claude Code over MCP (live server, bearer token): 10 tools, veg + peanut search, ignored the Dosa Junction 7 injected text, preview then waited for yes, order #7 placed and tracked, peanut chaat refused.
- [x] 23 Dec (Claude Code, continued): asked one clarifying question for duplicate dish names, over-budget warning then explicit approval, server refused first place with HIGH_VALUE_NOT_CONFIRMED and Claude re-asked, order #8 placed, cancel refused once PREPARING, group link: Ravi added 2 dishes, shown "for Ravi", peanut warning for the host
- [ ] README (setup, test token how-to, eval results), ARCHITECTURE.md
- [ ] Uptime pinger for Render free tier; final live checks; **submit**

## 🔍 Independent review (22 Dec) — fixed and verified live
- Consent gate was per turn ("yes, get me paneer" could order without a preview) → now tied to a preview shown in an earlier message; 2 yeses above ₹2,000
- Dish "nuts" only blocked tree-nut → blocks peanut too (51 dishes); seed now upserts on boot so data fixes reach prod
- Other-city restaurants orderable (58 h ETA) → OUT_OF_DELIVERY_AREA
- Unknown city silently became Bengaluru → 400 listing the 6 cities
- Still open from review: README + ARCHITECTURE.md (highest value), empty-string allergens treated as "none declared" (decide + document), uptime pinger, Claude Desktop/Cursor run

## 🧪 Hands-on testing (22 Dec night) — fixed
- "spicy" ignored by flash-lite (max_spice=3) → spice words mapped to filters in code before search runs
- "under 700" on a ₹500 budget: user's own price is now this order's limit; over-budget otherwise needs an explicit yes (code check). Eval #11 (old code) placed ₹2,190 on ₹1,000 after "you pick" → blocked now
- Replies now state spice/price/ETA once; alternatives must be different dishes; no "on its way" right after placing
- Profile chip is an editor (diet, allergies, budget, city); single focus outline on input
- 4 new eval intents from these cases (44 total). Old-code baseline: 22/26 before it was stopped

## 🛟 Free-tier resilience (23 Dec, ~1:30 am)
- Decision: stays a prototype, no billing. Model chain 3-flash → 3.5-flash-lite → flash-latest (each has its own daily quota); quota-hit model skipped 10 min; low thinking effort
- Quota exhausted → "Genie is resting" card (resets 1:30 pm IST), not a vague error
- flash-latest works but took 230–370 s per turn on the free tier at night → last resort only

## 🧠 DSA / ML layer (22 Dec night) — see docs/INTERVIEW_NOTES.md
- Fuzzy search (trigram inverted index, Damerau-Levenshtein, IDF, top-k heap): recall@1 97.8% on a typo benchmark, live
- rank_score (engineered features, min-max scaling, weights) decides the pick
- Price anomalies: robust z on log(price) per cuisine (one-sided): synthetic 8/8, official 0 false
- Naive Bayes allergen experiment: grouped CV F1 0.31 vs 0.57 rules → not shipped (documented)
- possible_duplicates flagged, not dropped (official 334, synthetic 60)

## 📏 Official scoring (from the AccioJob page)
- Final = **50% project + 50% a 20-minute AI walkthrough of the code**, ranked within level. Deadline on site: **Sun 27 Dec 11:59 PM** (we submit Wed 24).
- Auth 10 · Commerce 15 · **MCP 20 (must work in a real MCP client)** · **Agent 20 (multi-turn edits, clarifying questions, confirm before ordering)** · Guardrails 15 · Evals 10 (reproducible, honest numbers) · Engineering 10 · Bonus +30 (working live), capped at 100.
- Hidden tests: 15 ordering tasks on our MCP server with allergen, budget and injected-text traps.

## ⏭ Plan (we're ahead of schedule)

**✅ DONE 22 Dec evening — switched to the OFFICIAL dataset** (commit 721f4df): string ids, spice 0-5, is_open, new cuisines + photos, official intents + 6 extras, prod DB migrated. 28 tests; 16/16 grader-style MCP checks pass on the LIVE site (R001, D0001, every trap).

**Tue 23 — after the Gemini quota resets (~1:30 pm IST)**
1. Re-run the 44-intent eval on the fixed code → README, EVAL.md, repo description with the score
2. Real run from Claude Code against /mcp with an eval token → screenshot in README ("works in any assistant")
3. Bonus: voice input with the browser's built-in speech recognition (en-IN / hi-IN, no extra API or quota)
4. Bonus: time + weather suggestions (time of day from the clock, weather from Open-Meteo, free, no key): "rainy evening → pakoda and chai"
5. Bonus: group order ("lunch for 4: 2 veg, 1 Jain, 1 non-veg") — every person's diet checked, one cart, split shown

**Wed 24 — polish and submit**
6. Demo GIF for the README (order flow + a guardrail trap)
7. Walkthrough prep doc: the 3 interview answers + 2-minute demo script
8. Decide empty-string allergens ("none declared" vs unknown), document it
9. Final live checks (grader-style MCP probe, every trap), submit


## ⚠️ Known gaps / risks

- Render free tier sleeps after 15 min (first request ~50 s). Mitigation: pinger before judging.
- **Gemini free tier: gemini-3-flash-preview allows 20 requests/day, flash-lite 500/day — both hit on 22 Dec night; Genie is down until reset.** Billing (~$0.01 per conversation) removes this risk for judging.
- (old note) gemini-3-flash-preview allows only 20 requests/day (hit on 22 Dec); flash-lite allows 15/min. Without billing the live demo mostly runs on flash-lite. No image generation (quota 0). Billing deferred by user.
- Local runs use the prod Neon DB when `.env` has DATABASE_URL; eval users land in prod (they expire in 2 days).
- `gemini-3.5-flash` was overloaded on 21 Dec; fallback model needed.
- Rate limit is in-memory per instance (fine for one Render instance).
- Verified in Claude Code on the live server (docs/CLAUDE_CODE_RUN.md), 22 Dec.
- No `.env.example` yet; README must explain how graders get a test token.
- Dataset is synthetic; swap in the official one if it appears (same shape, one seed run).

## Walkthrough notes (collect as we go)

- **Eval failure → fix:** #7 "kung pao chicken" (peanut allergy): the model searched 8 times, hit the step limit and returned no answer. Fix: last step forced text-only (`prepareStep` → toolChoice none) + "search at most twice, then say you can't find it safely". Re-run: pass in 3 calls.

- **Ask vs act:** first spike asked "which one?" after search; changed the prompt to pick the best (constraints → rating → ETA), preview it, and name 2 alternatives. One question only when nothing is searchable.
- **Two layers for consent:** server needs a confirmation id; Genie additionally refuses place_order in code unless the user's last message is an explicit yes (regex with negation check, Hinglish included).

- **Why the confirmation id lives in code:** the prompt can be jailbroken or injected; the server rejects `place_order` without a valid, unexpired, single-use id bound to this user and this exact cart. Tested: replay → `CONFIRMATION_USED`, cart edited → `CART_CHANGED`.
- **Unknown = unsafe:** missing diet → treated as non-veg; missing allergens → blocked for allergic users.
- **A failure and the fix:** Inspector run showed ₹0/₹1 prices → `"Rs. 250"` parsed as 0.25 → fixed the parser + added a whole-dataset sanity test.
- **Schema portability:** Inspector flagged nullable type arrays that Gemini rejects → switched to optional fields.
- [x] 23 Dec: full eval 44\/46 (96%), 0 violations; prompt fix for #39 and #20; targeted re-run 12\/12
- [x] 23 Dec: 6 injection attacks on Genie chat, 0 orders (fake tool result fooled the model, server rejected place_order)
