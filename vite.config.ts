import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Vite serves the React app. `wrangler dev` runs the Worker on 8787, exactly as it is deployed.
const worker = { target: "http://localhost:8787", ws: true };

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: 5190, strictPort: true, proxy: { "/api": worker, "/mcp": worker } },
});
