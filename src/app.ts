import express, { type Request, type Response, type NextFunction } from "express";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import * as auth from "./auth.js";
import * as c from "./commerce.js";
import { mcpHandler } from "./mcp.js";
import { suggestForNow } from "./suggest.js";
import { chatHandler } from "./agent.js";
import * as groups from "./groups.js";
import path from "node:path";

type AuthedReq = Request & { user: auth.User };
const bearer = (req: Request) => req.headers.authorization?.match(/^Bearer (.+)$/i)?.[1];

export async function requireUser(req: Request, res: Response, next: NextFunction) {
  const user = await auth.userFromToken(bearer(req));
  if (!user) return res.status(401).json({ error: "UNAUTHORIZED", message: "Missing or invalid bearer token" });
  (req as AuthedReq).user = user;
  next();
}

// Wraps a handler: zod errors -> 400, AppError -> its status, anything else -> 500 without leaking internals.
const h = (fn: (req: AuthedReq, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
  try {
    const out = await fn(req as AuthedReq, res);
    if (!res.headersSent) res.json(out);
  } catch (e) {
    if (e instanceof z.ZodError) return res.status(400).json({ error: "VALIDATION", issues: e.issues });
    if (e instanceof c.AppError) return res.status(e.status).json({ error: e.code, message: e.message });
    if ((e as any)?.code === "23505") return res.status(409).json({ error: "CONFLICT", message: "Already exists" });
    console.error(e);
    res.status(500).json({ error: "INTERNAL" });
  }
};

const int = z.coerce.number().int();
const SearchQ = z.object({
  query: z.string().max(100).optional(), city: z.string().max(50).optional(), cuisine: z.string().max(50).optional(),
  veg_only: z.enum(["true", "false"]).transform((v) => v === "true").optional(), max_price: int.positive().optional(),
  min_rating: z.coerce.number().min(0).max(5).optional(), max_eta_minutes: int.positive().optional(),
  min_spice: int.min(0).max(5).optional(), max_spice: int.min(0).max(5).optional(), limit: int.min(1).max(25).optional(),
});

// ponytail: in-memory fixed window per IP; fine for one instance, move to Redis/DB if we scale out.
function rateLimit(max: number, windowMs = 60_000, by: (req: Request) => string = (req) => req.ip ?? "?", msg = "Too many requests, retry in a minute") {
  const hits = new Map<string, { n: number; reset: number }>();
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now(), key = by(req);
    if (hits.size > 10_000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k); // don't grow forever
    const h = hits.get(key);
    if (!h || h.reset < now) hits.set(key, { n: 1, reset: now + windowMs });
    else if (++h.n > max) return res.status(429).json({ error: "RATE_LIMITED", message: msg });
    next();
  };
}

export function createApp() {
  const app = express();
  app.set("trust proxy", 1); // real client IP behind Render's proxy
  app.disable("x-powered-by");
  app.use((_req, res, next) => {
    res.set({ "x-content-type-options": "nosniff", "x-frame-options": "DENY", "referrer-policy": "strict-origin-when-cross-origin",
      "strict-transport-security": "max-age=31536000" });
    next();
  });
  app.use(express.json({ limit: "100kb" }));
  app.get("/health", (_req, res) => res.json({ ok: true }));
  app.all("/mcp", rateLimit(240), (req, res) => mcpHandler(req, res).catch((e) => { console.error(e); if (!res.headersSent) res.status(500).end(); }));

  app.use(["/api/auth", "/api/eval"], rateLimit(60));
  app.post("/api/auth/signup", h(async (req, res) => {
    const id = await auth.createUser(auth.Signup.parse(req.body));
    res.status(201).json({ token: await auth.issueToken(id) });
  }));
  app.post("/api/auth/login", h(async (req, res) => {
    const { email, password } = z.object({ email: z.string(), password: z.string() }).parse(req.body);
    const token = await auth.login(email, password);
    if (!token) return res.status(401).json({ error: "INVALID_CREDENTIALS" });
    return { token };
  }));

  // Required contract: fresh user with the given profile, token usable as the MCP bearer token.
  app.post("/api/eval/token", h(async (req) => {
    const p = z.object({
      diet: auth.Diet, allergens: auth.Allergens.default([]),
      city: auth.City.optional(), budget: z.coerce.number().int().positive().max(100000).default(500), name: auth.SafeName.optional(),
    }).parse(req.body);
    const id = await auth.createUser({ ...p, email: `eval-${randomBytes(6).toString("hex")}@eval.twiggy.local`, password: randomBytes(18).toString("base64url"), name: p.name ?? "Eval User" });
    return { token: await auth.issueToken(id, 2) };
  }));

  // Group link (bonus): no account needed, the unguessable code is the capability. Guests only add items; the host orders.
  const Guest = z.object({ name: auth.SafeName.pipe(z.string().min(1).max(40)), diet: auth.Diet, allergens: auth.Allergens.default([]) });
  app.use("/api/groups/:code", rateLimit(60));
  app.get("/api/groups/:code", h(async (req) => {
    const q = req.query as Record<string, string>;
    return groups.groupView(String(req.params.code), q.name ? Guest.parse({ name: q.name, diet: q.diet, allergens: q.allergens ?? [] }) : undefined);
  }));
  app.post("/api/groups/:code/items", h(async (req) => {
    const b = Guest.extend({ dish_id: z.string().max(20), quantity: z.number().int().min(0).max(10) }).parse(req.body);
    return groups.addGuestItem(String(req.params.code), b, c.dishId(b.dish_id), b.quantity);
  }));

  // Genie web app (built into web/dist); non-API GETs fall back to index.html for client routes.
  const web = path.resolve("web/dist");
  app.use(express.static(web));
  app.get(/^\/(?!api|mcp|health).*/, (_req, res) => res.sendFile(path.join(web, "index.html"), (e) => { if (e && !res.headersSent) res.status(404).end(); }));

  app.use("/api", requireUser);
  // The AI quota is shared by everyone: one account (or a script with eval tokens) can't drain it for the judges.
  app.post("/api/chat", rateLimit(30), rateLimit(60, 86_400_000, (req) => `u${(req as AuthedReq).user.id}`, "QUOTA: You've used today's 60 Genie messages. The MCP server still works from Claude or Cursor."), h(async (req, res) => chatHandler(req, res, req.user, bearer(req)!)));
  app.get("/api/me", h(async (req) => auth.publicUser(req.user)));
  app.put("/api/me", h(async (req) => {
    await auth.updateProfile(req.user.id, auth.Profile.parse(req.body));
    return auth.publicUser((await auth.userFromToken(bearer(req)))!);
  }));
  app.get("/api/restaurants", h(async (req) => c.searchRestaurants(req.user, SearchQ.parse(req.query))));
  app.get("/api/restaurants/:id/menu", h(async (req) => c.getMenu(req.user, c.restaurantId(req.params.id))));
  app.post("/api/groups", h(async (req) => groups.createGroupLink(req.user, z.object({ restaurant_id: z.string().max(10).optional() }).parse(req.body ?? {}).restaurant_id)));
  app.get("/api/suggestions", h(async (req) => suggestForNow(req.user)));
  app.get("/api/cart", h(async (req) => c.viewCart(req.user)));
  app.post("/api/cart/items", h(async (req) => {
    const b = z.object({ dish_id: z.union([z.string().max(20), z.number().int()]), quantity: z.number().int().min(0).max(50), replace_cart: z.boolean().default(false) }).parse(req.body);
    return c.addToCart(req.user, c.dishId(b.dish_id), b.quantity, b.replace_cart);
  }));
  app.post("/api/orders/preview", h(async (req) => c.previewOrder(req.user, z.object({ allow_over_budget: z.boolean().default(false) }).parse(req.body ?? {}).allow_over_budget)));
  app.post("/api/orders", h(async (req) => {
    const b = z.object({ confirmation_id: z.string().uuid(), confirm_high_value: z.boolean().default(false) }).parse(req.body);
    return c.placeOrder(req.user, b.confirmation_id, b.confirm_high_value);
  }));
  app.get("/api/orders", h(async (req) => c.listOrders(req.user)));
  app.get("/api/orders/:id", h(async (req) => c.trackOrder(req.user, int.parse(req.params.id))));
  // G3 live tracking: Server-Sent Events, one event per status/ETA change, closes at DELIVERED/CANCELLED.
  app.get("/api/orders/:id/stream", h(async (req, res) => {
    const id = int.parse(req.params.id);
    let last = JSON.stringify(await c.trackOrder(req.user, id)); // 404s before the stream opens
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", "x-accel-buffering": "no" });
    res.write(`data: ${last}\n\n`);
    await new Promise<void>((done) => {
      const stop = () => { clearInterval(t); res.end(); done(); };
      const t = setInterval(async () => {
        try {
          const o = await c.trackOrder(req.user, id), s = JSON.stringify(o);
          if (s !== last) { res.write(`data: ${s}\n\n`); last = s; } else res.write(": ping\n\n");
          if (o.status === "DELIVERED" || o.status === "CANCELLED") stop();
        } catch { stop(); }
      }, 2000);
      req.on("close", stop);
    });
  }));
  app.post("/api/orders/:id/cancel", h(async (req) => c.cancelOrder(req.user, int.parse(req.params.id))));
  // Malformed JSON and other uncaught errors: a short JSON error, never an HTML page or a stack trace.
  app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = err?.status ?? err?.statusCode ?? 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status === 400 ? "BAD_REQUEST" : "SERVER_ERROR", message: status === 400 ? "Malformed request body." : "Something went wrong." });
  });
  return app;
}
