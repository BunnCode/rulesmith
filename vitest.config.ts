import { defineConfig } from "vitest/config";

// Tests live in test/ at the repo root. (Without this file vitest would use vite.config.ts,
// whose root is the app's folder, src/app.)
export default defineConfig({
  test: { include: ["test/**/*.test.ts"] },
});
