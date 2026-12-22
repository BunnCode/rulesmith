/**
 * Recompute metrics, brief checks, baseline comparisons, confirmations and ladders from a
 * saved run's records, with the current code. Simulate once, analyse many times: use it
 * after adding a metric, or to judge an old run against a different design brief.
 * Plays no games (conditions that would need a confirmation run are listed as unconfirmed).
 *
 *   npm run analyze -- --run results/mini6-rules-<time>.json
 *   npm run analyze -- --run results/mini6-rules-<time>.json --brief my-brief --alpha 0.1 --out results/reanalysis.json
 */
import { writeFileSync } from "node:fs";
import { analyzeSweep } from "../analysis/report.js";
import { analyzeInput } from "../experiments/driver.js";
import { loadRun, readRecords } from "../node/runs.js";
import { parseArgs } from "./args.js";
import { printCards, printConvergence, printFindings, printLadders, printMeta, printReport, provenance } from "./report-print.js";

const args = parseArgs(process.argv.slice(2), { run: "", brief: "", alpha: "", out: "" });
if (!args.run) throw new Error("Pass --run results/<experiment>-<time>.json (its .records.jsonl must sit next to it)");
const run = loadRun(args.run, { brief: args.brief || undefined, alpha: args.alpha ? Number(args.alpha) : undefined });
const records = readRecords(args.run);
console.log(`${args.run}: ${records.length} games, ${run.variants.length} variants${run.status === "running" ? " (run still in progress)" : ""}\n`);

const report = analyzeSweep(analyzeInput(run.exp, run.variants, run.brief, records, run.seed));
printReport(report);
printLadders(report);
printConvergence(report);
printMeta(report);
printCards(report);
printFindings(report);
if (report.pendingConfirmations.length) {
  console.log(`\n${report.pendingConfirmations.length} condition(s) need a confirmation run: re-run the sweep to play them.`);
}
if (args.out) {
  writeFileSync(args.out, JSON.stringify({ format: 2, analyzedFrom: args.run, brief: run.brief, alpha: run.exp.alpha, provenance: provenance(), report }, null, 2));
  console.log(`\nSaved ${args.out}`);
}
