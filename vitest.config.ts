import { defineConfig } from "vitest/config";

// Tests live in test/ at the repo root. (Without this file vitest would use vite.config.ts,
// whose root is the app's folder, src/app.)
export default defineConfig({
  // The limit only stops tests that hang: on a busy PC a test of 1 s can take over 5 s, the default.
  // Tests of speed measure and check their own times.
  test: { include: ["test/**/*.test.ts"], testTimeout: 20_000 },
});
