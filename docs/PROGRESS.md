# Progress tracker

Single source of truth for what is built, what is next, and what is still missing. Updated at the end of every work session.
Submit: **Wed 24 Dec 2026**. Plan: [GENIE_PLAN.md](GENIE_PLAN.md). Live: https://twiggy-m5b5.onrender.com (`/mcp`, `/health`).

_Last updated: Sun 21 Dec 2026, end of day._

## Scorecard vs brief

| Area (points) | Status | Notes |
|---|---|---|
| Auth & data model (10) | ✅ Done | scrypt passwords, hashed bearer tokens, per-user isolation, typed schema |
| Commerce API (15) | ✅ Done | filters, ETA, cart, lifecycle simulator, closed-restaurant rule |
| MCP server (20) | ✅ Done | 8 typed tools, per-user bearer, confirmation flow; tested in MCP Inspector + live |
| Agent quality (20) | ⬜ Not started | Genie agent (Mon) |
| Guardrails (15) | 🟡 Server side done | diet, allergens, budget, ₹2,000 re-confirm, injected text labelled; agent-side gate pending |
| Evals (10) | ⬜ Not started | script over 25+ intents (Tue) |
| Engineering (10) | 🟡 Partial | deployed, 19 tests, secret guard; README + ARCHITECTURE.md missing |
| Bonus (+30) | ⬜ Not started | Hinglish, voice (Wed) |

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

**Genie prep**
- `web/` scaffold: Vite 8, React 19, Tailwind 4, motion, AI SDK React, Lenis, sonner, fonts
- Server libs: `ai@7`, `@ai-sdk/google`, `@ai-sdk/mcp`; Gemini tool-calling through live MCP verified (`gemini-3-flash-preview`)

## ⏭ To build (in order)

**Mon 22**
- [ ] `src/agent.ts`: `POST /api/chat`, streamText + MCP client to own `/mcp`, system prompt, model fallback (3-flash → 3.5-flash-lite), code-side gate (no `place_order` unless last user turn is an explicit yes), per-turn latency/tokens/cost metadata
- [ ] Serve `web/dist` from Express; build step on Render
- [ ] Demo login (profile picker → token) + real signup/login
- [ ] Design system ("Midnight Masala" tokens, fonts, grain)
- [ ] Chat app: streaming, tool-call receipts, cart panel, preview ticket with Confirm/Change

**Tue 23**
- [ ] Landing: loader, hero replay, works-in-any-assistant strip, guardrail cards, scroll story
- [ ] Live tracking over SSE (G3), preference memory "your usual" (G2)
- [ ] Eval script (25+ intents): task success, constraint violations, avg tool calls, latency, cost → README
- [ ] Fix eval failures; write up one failure + change for the walkthrough

**Wed 24**
- [ ] Hinglish + voice (bonus)
- [ ] Mobile + accessibility pass
- [ ] README (setup, test token how-to, eval results), ARCHITECTURE.md
- [ ] Uptime pinger for Render free tier; final live checks; **submit**

## ⚠️ Known gaps / risks

- Render free tier sleeps after 15 min (first request ~50 s). Mitigation: pinger before judging.
- Gemini free tier: no image generation (quota 0); possible daily limits during evals. Billing deferred by user.
- `gemini-3.5-flash` was overloaded on 21 Dec; fallback model needed.
- Unknown cities fall back to Bengaluru (marked `ponytail:` in `src/auth.ts`).
- Rate limit is in-memory per instance (fine for one Render instance).
- Not yet tested in Claude Desktop or Cursor (Inspector only).
- No `.env.example` yet; README must explain how graders get a test token.
- Dataset is synthetic; swap in the official one if it appears (same shape, one seed run).

## Walkthrough notes (collect as we go)

- **Why the confirmation id lives in code:** the prompt can be jailbroken or injected; the server rejects `place_order` without a valid, unexpired, single-use id bound to this user and this exact cart. Tested: replay → `CONFIRMATION_USED`, cart edited → `CART_CHANGED`.
- **Unknown = unsafe:** missing diet → treated as non-veg; missing allergens → blocked for allergic users.
- **A failure and the fix:** Inspector run showed ₹0/₹1 prices → `"Rs. 250"` parsed as 0.25 → fixed the parser + added a whole-dataset sanity test.
- **Schema portability:** Inspector flagged nullable type arrays that Gemini rejects → switched to optional fields.
