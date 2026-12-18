import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Le front est construit dans dist/ puis servi par le Worker (assets).
// En dev : `npm run dev` lance wrangler (8787) et Vite (5173), Vite relaie les routes du Worker.
const worker = "http://localhost:8787";
export default defineConfig({
  plugins: [react()],
  build: { outDir: "dist", emptyOutDir: true },
  server: {
    proxy: Object.fromEntries(["/api", "/mcp", "/authorize", "/oauth", "/.well-known"].map((p) => [p, worker])),
  },
});
