import { initDb } from "./db.js";
import { createApp } from "./app.js";

await initDb();
const port = Number(process.env.PORT ?? 3000);
createApp().listen(port, () => console.log(`Twiggy API on http://localhost:${port}`));
