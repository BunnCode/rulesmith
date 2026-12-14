import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * The engine must run unchanged in the browser (playable prototype, in-browser sweeps).
 * Only src/node (worker pool) and src/cli may use Node APIs.
 */
const BROWSER_SAFE = ["src/core", "src/agents", "src/sim", "src/games", "src/experiments", "src/analysis"];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|mjs|js)$/.test(p) ? [p] : [];
  });
}

describe("architecture", () => {
  it("engine code does not import Node APIs", () => {
    const offenders = BROWSER_SAFE.flatMap(files).filter((f) =>
      /from\s+["']node:|require\(|from\s+["'](fs|path|os|child_process|worker_threads)["']|\bprocess\./.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });

  it("engine code never uses Math.random (all randomness must be seeded)", () => {
    const offenders = BROWSER_SAFE.flatMap(files).filter((f) => /Math\.random\s*\(/.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });
});
