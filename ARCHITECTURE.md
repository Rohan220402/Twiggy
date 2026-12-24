# Architecture

How Twiggy Genie is put together, and why. For a tour of the product, see the [README](README.md).

## The big picture

```mermaid
flowchart TB
  subgraph Clients
    W[Genie web app<br/>React 19 · Vite · Tailwind]
    X[Claude · Cursor · ChatGPT · Inspector]
  end
  subgraph Render["Render · one Node 22 service"]
    API[Express REST API<br/>/api/*]
    AG[Genie agent<br/>/api/chat]
    MCP[MCP server<br/>/mcp · Streamable HTTP]
    SVC[Commerce service + guardrails<br/>commerce.ts · guardrails.ts]
  end
  G[(Gemini 3 Flash<br/>fallback 3.5 Flash-Lite)]
  DB[(Postgres · Neon)]

  W -- REST, SSE tracking --> API
  W -- streaming chat --> AG
  AG -- prompts + tool list --> G
  AG -- MCP client, user's bearer token, loopback --> MCP
  X -- MCP, bearer token --> MCP
  API --> SVC
  MCP --> SVC
  SVC --> DB
```

One service serves everything: the web app, the REST API, the agent and the MCP server. Every path that changes data goes through the **same service functions**, so a rule enforced there holds for the web app, for Genie and for any outside assistant.

## Layers

| Layer | File | Responsibility |
|---|---|---|
| Data cleaning | `src/clean.ts` | Messy raw export → typed rows. Missing safety data is never guessed as safe. |
| Storage | `src/db.ts` | Postgres (Neon) or in-memory PGlite behind one `query`/`tx` API. Seed upserts on every boot, so data fixes reach production on deploy. |
| Auth | `src/auth.ts` | scrypt passwords; random bearer tokens stored only as SHA-256 hashes; per-user profile (diet, allergens, budget, city). |
| Rules | `src/guardrails.ts` | Pure functions: diet and allergen checks. |
| Business logic | `src/commerce.ts` | Search, cart, preview → confirmation id → place, ETA, order lifecycle, cancel. |
| MCP | `src/mcp.ts` | 10 tools (the brief's 8 + `suggest_for_now` + `create_group_link`) with Zod input and output schemas. A new server instance per request, bound to the token's user. Business errors come back as readable `isError` results. |
| Agent | `src/agent.ts` | Gemini through the Vercel AI SDK; talks to our own `/mcp` as a client; adds code checks only a chat layer can make. |
| Web | `web/src/` | Landing page, persona sign-in, chat with tool receipts, live cart, preview ticket, tracking card. |

## The order flow and its safety checks

```mermaid
sequenceDiagram
  participant U as User
  participant G as Genie (agent.ts)
  participant M as MCP server
  participant S as Service + DB
  U->>G: "spicy veg under 300"
  G->>M: search_restaurants (spice ≥ 3 added in code for "spicy")
  M->>S: filters + hide dishes that break diet/allergens
  G->>M: add_to_cart
  M->>S: re-check diet, allergens, city, open hours
  G->>M: preview_order
  S-->>G: confirmation id (single use · 10 min · this user · hash of this cart)
  G-->>U: preview + "Shall I place it?"
  U->>G: "yes"
  Note over G: code check: id came from a preview shown in an EARLIER message,<br/>latest reply is an explicit yes (2 yeses above ₹2,000)
  G->>M: place_order(confirmation id)
  Note over S: one transaction, user row locked: id valid, unused, unexpired,<br/>cart unchanged, ₹2,000 flag, restaurant still open
  S-->>U: order #24 PLACED → live status over SSE
```

### Why the confirmation id lives in code
A prompt can be ignored, jailbroken or injected (for example by text inside a restaurant's description). The server refuses `place_order` unless it gets a confirmation id that `preview_order` issued **for this user and this exact cart**, that is unused and less than 10 minutes old. So even a fully compromised model cannot order something the user never previewed. Genie adds a second lock on top: it only passes an id that was shown to the user in an earlier message, after an explicit "yes".

### Two layers of guardrails
| Layer | Holds against | Examples |
|---|---|---|
| **Server** (every client) | Any model, any assistant, raw API calls | diet, allergens, unknown = unsafe, budget, ₹2,000 flag, confirmation id, other city, closed restaurant |
| **Genie** (chat layer) | Its own model misreading the conversation | consent tied to a seen preview, over-budget only with the user's own words, spice words → filters |

## Ask or act
Genie **acts** when there is anything to search on (dish, cuisine, price, spice, time) and always ends at a preview. It **asks one question** only when there is nothing to search on. It **never decides money or consent**: those are code checks, not judgement calls. The eval checks this: clarify intents pass only if the first answer is a question, order intents only if a correct order is placed.

## Live tracking
There is no real kitchen. `orderStatus()` derives the stage from the time since ordering: Accepted at 1 min, Preparing at 2, Out for delivery when prep is done, Delivered at the ETA (prep time + distance at 20 km/h + 5 min handoff). The clock runs 10× faster (`SIM_SCALE`). `GET /api/orders/:id/stream` re-checks every 2 s and pushes a Server-Sent Event on change. The web app reads it with `fetch` rather than `EventSource`, so the token stays in a header and out of the URL.

## Memory
Genie's system prompt includes the user's last 5 orders, so "my usual" or "same as last time" resolves without extra tools, and the chat start screen offers a one-tap "Your usual".

## Models
`gemini-3-flash-preview` is the primary model; it was the most precise in testing. If a call fails (overload, quota), a small wrapper retries the same request on `gemini-3.5-flash-lite`. The last agent step is forced to plain text, so the model can't end a turn on a tool call with no answer (found by the eval).

## Evals
`scripts/eval.ts` drives the real `/api/chat` → `/mcp` path for the 40 official intents (+6 of ours with --extra), plays the user, and verifies placed orders against the server's own data. Results: [docs/EVAL.md](docs/EVAL.md).

## Data model

```mermaid
erDiagram
  users ||--o{ tokens : "signs in with"
  users ||--o{ cart_items : has
  users ||--o{ confirmations : previews
  users ||--o{ orders : places
  users ||--o{ group_links : shares
  restaurants ||--o{ dishes : serves
  restaurants ||--o{ orders : fulfils
  dishes ||--o{ cart_items : "is in"
  users {
    int id PK
    text diet
    text_arr allergens
    int budget
    text city
  }
  tokens {
    text token_hash PK
    int user_id FK
    timestamptz expires_at
  }
  restaurants {
    text id PK
    text city
    real opens_at
    real closes_at
    bool temporarily_closed
  }
  dishes {
    text id PK
    text restaurant_id FK
    text diet
    bool jain
    text_arr allergens
    int price
  }
  cart_items {
    int user_id PK
    text dish_id PK
    text person PK
    int qty
    text person_diet
  }
  confirmations {
    text id PK
    int user_id FK
    text cart_hash
    int total
    timestamptz expires_at
    bool used
    bool high_value_asked
  }
  orders {
    int id PK
    int user_id FK
    text restaurant_id FK
    jsonb items
    int total
    int eta_minutes
  }
  group_links {
    text code PK
    int user_id FK
    text restaurant_id FK
    timestamptz expires_at
  }
```

- Only a **hash** of each token is stored.
- A **confirmation** is the consent record. It is tied to one user and to a hash of the exact cart, expires in 10 minutes, and can be used once. `high_value_asked` makes the ₹2,000 re-ask a server fact, not a model promise.
- `dishes.allergens` is **null when unknown**, and unknown counts as unsafe.
- `cart_items.person` is `''` for the account holder; a guest's diet and allergens are stored on their own row.
- Orders copy their items into `jsonb`, so a later menu change can't rewrite history. Status (PLACED → DELIVERED) is computed from `created_at` and the ETA rather than stored.

## Trade-offs (deliberate)
| Choice | Why | When to change |
|---|---|---|
| Stateless MCP, new server per request | Simple, scales horizontally, no session store | Never for this workload |
| In-memory rate limiting | One Render instance | Move to Redis/DB if scaled out |
| Single restaurant per cart | Matches real delivery apps; keeps ETA honest | Group orders across kitchens |
| `is_open` decides, `open_hours` is information | The dataset README makes `is_open` the rule; enforcing hours by the wall clock would close R001 for a grader testing at night | Enforce hours when orders are real-time |
| Ids normalised (`r1` → `R001`) | Models shorten ids; a typo shouldn't fail an order | Never: it is only formatting |
| Free-tier hosting and model | Prototype | Paid tiers remove cold starts and the 20/day model limit |
