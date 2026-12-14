import { Worker } from "node:worker_threads";
import { cpus } from "node:os";
import type { GameRecord } from "../sim/runner.js";
import type { Job } from "../experiments/driver.js";
import type { LiveGame } from "./live.js";

export type { Job };

/**
 * Runs jobs across worker threads (one per core minus one by default).
 * Workers load TypeScript through tsx, so no build step is needed.
 */
export async function runJobs(
  jobs: Job[],
  /** Called as each game finishes (in completion order), with its job index and record. */
  onProgress?: (done: number, total: number, i: number, record: GameRecord) => void,
  threads = Math.max(1, cpus().length - 1),
  /**
   * Called with games in progress (worker slot, job index, position). Workers only report
   * when this is given, so leaving it out (sweep --watch 0) costs nothing.
   */
  onLive?: (worker: number, i: number, live: LiveGame) => void,
): Promise<GameRecord[]> {
  const results: GameRecord[] = new Array(jobs.length);
  let next = 0, done = 0;
  const workerUrl = new URL("./worker-boot.mjs", import.meta.url);
  const n = Math.min(threads, jobs.length);
  await Promise.all(Array.from({ length: n }, (_, slot) => new Promise<void>((resolve, reject) => {
    const w = new Worker(workerUrl);
    const feed = () => {
      if (next >= jobs.length) { w.terminate(); resolve(); return; }
      const i = next++;
      w.postMessage({ i, job: jobs[i], watch: !!onLive });
    };
    w.on("message", (msg: { i: number; record?: GameRecord; live?: LiveGame }) => {
      if (msg.live) { onLive?.(slot, msg.i, msg.live); return; }
      results[msg.i] = msg.record!;
      onProgress?.(++done, jobs.length, msg.i, msg.record!);
      feed();
    });
    w.on("error", reject);
    feed();
  })));
  return results;
}
