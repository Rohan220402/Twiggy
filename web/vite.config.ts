import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Dev: web on :5173, API/MCP on :3000. Prod: Express serves web/dist from the same origin.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { proxy: { "/api": "http://localhost:3000", "/mcp": "http://localhost:3000" } },
});
