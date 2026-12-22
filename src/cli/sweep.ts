/**
 * Run an experiment: self-play for every variant at every configured strength (adaptive
 * if asked), skill test and agent ladder if configured, design-brief checks and
 * baseline comparisons with Holm correction, then automatic confirmation runs on fresh
 * seeds. Results go to results/, written live (watch with `npm run dashboard`):
 *   <run>.json           header at start (status "running", stages so far); full report at the end
 *   <run>.records.jsonl  one line per game, appended as each game finishes
 *   <run>.csv            summary table, at the end
 *   <run>.live.json      games in progress (dashboard "now playing"), rewritten a few times a
 *                        second while the sweep runs and deleted at the end. --watch 0 turns
 *                        this off (workers then skip per-ply reporting); results are identical.
 *
 *   npm run sweep -- --exp mini6-rules                 (experiments/mini6-rules.json)
 *   npm run sweep -- --exp path/to/my-exp.json --games 400 --seed 5000
 *   npm run sweep -- --exp mini6-rules --brief my-brief --no-confirm 1
 *   npm run sweep -- --exp mini6-rules --watch 0       (no live boards)
 *   npm run sweep -- --exp mini6-rules --out my-run --dir results   (run name and folder; the app uses these)
 *
 * Started from the app (src/node/server/sweeps.ts), the sweep has an IPC channel: the
 * message "stop" marks the run as stopped (every game finished so far is kept) and exits.
 */
import { appendFileSync, existsSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { expandVariants, metaEntries, selfPlayAgents } from "../experiments/experiment.js";
import { runExperiment } from "../experiments/driver.js";
import type { SweepReport } from "../analysis/report.js";
import { listExperiments, loadBrief, loadExperiment } from "../node/experiments.js";
import { runJobs } from "../node/pool.js";
import type { LiveGame } from "../node/live.js";
import { parseArgs } from "./args.js";
import { printCards, printConvergence, printFindings, printLadders, printMeta, printReport, provenance, reportCsv } from "./report-print.js";

const args = parseArgs(process.argv.slice(2), {
  exp: "", games: "", seed: "1000", threads: "", brief: "", "no-confirm": "", watch: "1", out: "", dir: "results",
});
if (!args.exp) {
  console.log("Experiments:\n" + listExperiments().map((n) => `  ${n}: ${loadExperiment(n).exp.description}`).join("\n"));
  process.exit(0);
}
const { exp, raw: rawExperiment } = loadExperiment(args.exp);
if (args["no-confirm"]) exp.confirm.enabled = false;
const brief = loadBrief(args.brief || (exp.brief as string | object));
const seed = Number(args.seed);
const variants = expandVariants(exp);
const threads = args.threads ? Number(args.threads) : undefined;
const watch = args.watch !== "0" && args.watch !== "false";

mkdirSync(args.dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
if (args.out && !/^[\w.-]+$/.test(args.out)) throw new Error(`--out must be a plain name (letters, digits, _ . -), not ${args.out}`);
const base = `${args.dir}/${args.out || `${exp.name}-${stamp}`}`;
const stages: { label: string; games: number; startedAt: string }[] = [];
const header = {
  format: 2,
  experiment: exp.name, description: exp.description, family: exp.family, seed,
  gamesOverride: args.games ? Number(args.games) : undefined,
  /** The experiment exactly as written, so the run can be repeated or edited later. */
  definition: rawExperiment,
  /** Effective settings that override the definition (CLI flags). */
  overrides: { confirmEnabled: exp.confirm.enabled },
  /** Whether games in progress are written to <run>.live.json (sweep --watch). */
  watch,
  brief,
  provenance: provenance(),
  rules: variants.map((v) => ({ variant: v.name, rules: v.rules })),
};
const writeJson = (status: "running" | "done" | "stopped", report?: SweepReport) =>
  writeFileSync(`${base}.json`, JSON.stringify({ ...header, status, stages, finishedAt: status !== "running" ? new Date().toISOString() : undefined, report }, null, 2));
writeFileSync(`${base}.records.jsonl`, "");
writeJson("running");

console.log(`${exp.name}: ${exp.description}`);
console.log(`${variants.length} variants × self-play [${selfPlayAgents(exp).join(", ")}]` +
  `${exp.skill ? `, skill ${exp.skill.strong} vs ${exp.skill.weak}` : ""}${exp.ladder ? `, ladder [${exp.ladder.agents.join(", ")}]` : ""}` +
  `${exp.meta ? `, meta of ${metaEntries(exp, variants).join(", ")} (${exp.meta.games} games per pair)` : ""}`);
console.log(`writing ${base}.* live (watch with: npm run dashboard)`);
// Games in progress, one per worker slot, written to <run>.live.json at most 4 times a second.
const livePath = `${base}.live.json`;
const live = new Map<number, { job: { variant: string; kind: string; agents: string[]; seed: number; lineup?: string[] }; stage: string; game: LiveGame }>();
let liveDirty = false;
const liveTimer = watch ? setInterval(() => {
  if (!liveDirty) return;
  liveDirty = false;
  const games = [...live.entries()].sort((a, b) => a[0] - b[0]).map(([worker, g]) => ({ worker, ...g }));
  try { writeFileSync(livePath, JSON.stringify({ updatedAt: Date.now(), games })); } catch { /* reader has it open: next tick */ }
}, 250) : undefined;

// Stop request from the app: keep what has been played, mark the run, and exit.
process.on("message", (m) => {
  if (m !== "stop") return;
  console.log("\nstopped from the app; the games finished so far are kept");
  writeJson("stopped");
  try { if (existsSync(livePath)) unlinkSync(livePath); } catch { /* the dashboard ignores stale files */ }
  if (process.send) process.send("stopped", () => process.exit(0));
  else process.exit(0);
});

const t0 = performance.now();
const { report } = await runExperiment(exp, variants, brief, async (jobs, label, onRecord) => {
  const t = performance.now();
  const out = await runJobs(jobs, (d, n, i, r) => {
    onRecord?.(i, r);
    if (process.stdout.isTTY && (d % 25 === 0 || d === n)) process.stdout.write(`\r  ${label}: ${d}/${n} games`);
  }, threads, watch ? (worker, i, game) => {
    const j = jobs[i];
    live.set(worker, {
      job: {
        variant: variants[j.meta?.variant ?? -1]?.name ?? "?", kind: j.meta?.kind ?? "?", agents: j.agents, seed: j.seed,
        ...(j.meta?.lineup ? { lineup: j.meta.lineup } : {}),
      },
      stage: label, game,
    });
    liveDirty = true;
  } : undefined);
  live.clear();
  liveDirty = true;
  if (process.stdout.isTTY) process.stdout.write("\r");
  console.log(`  ${label}: ${jobs.length} games (${((performance.now() - t) / 1000).toFixed(1)}s)`);
  return out;
}, {
  seed, games: args.games ? Number(args.games) : undefined, log: (m) => console.log("  " + m),
  onStage: (label, games) => { stages.push({ label, games, startedAt: new Date().toISOString() }); writeJson("running"); },
  // Raw games, one per line, as they finish: enough to replay any game or recompute metrics later.
  onGame: (r) => appendFileSync(`${base}.records.jsonl`, JSON.stringify(r) + "\n"),
});
console.log(`  total ${((performance.now() - t0) / 1000).toFixed(1)}s\n`);
if (liveTimer) clearInterval(liveTimer);
try { if (existsSync(livePath)) unlinkSync(livePath); } catch { /* the dashboard ignores stale files */ }

printReport(report);
printLadders(report);
printConvergence(report);
printMeta(report);
printCards(report);
printFindings(report);

writeJson("done", report);
writeFileSync(`${base}.csv`, reportCsv(report, exp.axes.map((a) => a.name)));
console.log(`\nSaved ${base}.json, .csv and .records.jsonl`);
// Started by the app: close the IPC channel, or this process would stay alive.
if (process.connected) process.disconnect?.();
