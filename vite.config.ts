import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

// The app lives in src/app and imports the engine (src/core, src/games, src/agents, …)
// directly. The server (src/node/server/app-server.ts) runs Vite in middleware mode, so
// there is no separate dev server and no build step; `vite build` is only needed to
// produce a static bundle.
export default defineConfig({
  root: fileURLToPath(new URL("./src/app", import.meta.url)),
  plugins: [react()],
  clearScreen: false,
  // The engine is bundled in (it runs in the page): a big chunk is expected for a local tool.
  build: { outDir: fileURLToPath(new URL("./dist/app", import.meta.url)), emptyOutDir: true, chunkSizeWarningLimit: 2000 },
  worker: { format: "es" },
});
