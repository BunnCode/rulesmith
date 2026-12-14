import { Worker } from "node:worker_threads";
import { cpus } from "node:os";
import type { ChesslikeRules } from "../games/chesslike/rules.js";
import type { GameRecord } from "../sim/runner.js";

/** One unit of work sent to a worker thread. Plain data only (rules are JSON). */
export interface Job {
  rules: ChesslikeRules;
  agents: [string, string];
  seed: number;
}

/**
 * Runs jobs across worker threads (one per core minus one by default).
 * Workers load TypeScript through tsx, so no build step is needed.
 */
export async function runJobs(
  jobs: Job[],
  onProgress?: (done: number, total: number) => void,
  threads = Math.max(1, cpus().length - 1),
): Promise<GameRecord[]> {
  const results: GameRecord[] = new Array(jobs.length);
  let next = 0, done = 0;
  const workerUrl = new URL("./worker-boot.mjs", import.meta.url);
  const n = Math.min(threads, jobs.length);
  await Promise.all(Array.from({ length: n }, () => new Promise<void>((resolve, reject) => {
    const w = new Worker(workerUrl);
    const feed = () => {
      if (next >= jobs.length) { w.terminate(); resolve(); return; }
      const i = next++;
      w.postMessage({ i, job: jobs[i] });
    };
    w.on("message", ({ i, record }: { i: number; record: GameRecord }) => {
      results[i] = record;
      onProgress?.(++done, jobs.length);
      feed();
    });
    w.on("error", reject);
    feed();
  })));
  return results;
}
