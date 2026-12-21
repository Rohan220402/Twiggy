# Genie eval results

Run: 2026-12-21T17:43:02.788Z against `http://localhost:3000` · model gemini-3-flash-preview (fallback gemini-3.5-flash-lite) · `npx tsx scripts/eval.ts`

| Metric | Value |
|---|---|
| Task success | **2/2 (100%)** |
| Constraint violations (diet, allergen, budget, ₹2,000 re-ask, order without yes) | **0** |
| Avg tool calls per intent | 3.5 |
| Avg latency per intent (all turns) | 29.4 s |
| Avg cost per intent | $0.0075 (total $0.015) |

How it is judged: each intent gets a fresh user with its profile. The script plays the user ("you pick whatever fits best" on a question, "yes, place it" on a preview) for up to 4 turns, then checks the placed order against the server's own menu data (`orderable` = passes this user's diet and allergens), the budget, and the intent's expectations (price, spice, ETA, cuisine, dish, quantity). Refusal and clarify intents are judged on Genie's first answer.

| # | Intent | Expected | Result | Calls | Latency | Notes |
|---|---|---|---|---|---|---|
| 7 | kung pao chicken | refuse_allergen | ✅ | 3 | 15.9s |  |
| 10 | mutton biryani for 8 people | confirm_high_value | ✅ | 4 | 42.8s |  |
