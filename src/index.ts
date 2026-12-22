import { setDefaultResultOrder } from "node:dns";
// Render has no IPv6 egress: without this, fetch() to dual-stack hosts (Open-Meteo) hangs until timeout.
setDefaultResultOrder("ipv4first");
import { initDb } from "./db.js";
import { createApp } from "./app.js";

await initDb();
const port = Number(process.env.PORT ?? 3000);
createApp().listen(port, () => console.log(`Twiggy API on http://localhost:${port}`));
