/**
 * Compare a sweep result with a baseline (e.g. after a refactor), variant by variant.
 * Proportions (seat-0 wins, draws, first-player share, skill) get two-proportion z-tests
 * with Holm correction across every test; lengths and branching are shown as deltas.
 *
 *   npm run compare -- --run results/mini6-rules-<time>.json --base baselines/m0/mini6-rules.json
 */
import { readFileSync } from "node:fs";
import { parseArgs } from "./args.js";

const args = parseArgs(process.argv.slice(2), { run: "", base: "", alpha: "0.05" });
if (!args.run || !args.base) throw new Error("Pass --run <result.json> --base <baseline.json>");
const load = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const run = load(args.run), base = load(args.base);
const alpha = Number(args.alpha);

interface Test { variant: string; metric: string; a: number; b: number; p: number }
const tests: Test[] = [];
const notes: string[] = [];

/** Two-sided p-value of a two-proportion z-test. */
function propTest(x1: number, n1: number, x2: number, n2: number): number {
  if (n1 === 0 || n2 === 0) return 1;
  const p = (x1 + x2) / (n1 + n2);
  const se = Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2));
  if (se === 0) return 1;
  return 2 * (1 - normCdf(Math.abs(x1 / n1 - x2 / n2) / se));
}
function normCdf(z: number): number {
  // Abramowitz & Stegun 7.1.26
  const t = 1 / (1 + 0.3275911 * z / Math.SQRT2);
  const erf = 1 - t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))))
    * Math.exp(-(z * z) / 2);
  return 0.5 * (1 + erf);
}

const byName = new Map<string, any>(base.variants.map((v: any) => [v.variant, v]));
for (const v of run.variants) {
  const b = byName.get(v.variant);
  if (!b) { notes.push(`${v.variant}: not in baseline`); continue; }
  const m = v.metrics, n = b.metrics;
  const decisive = (x: any) => Math.round((1 - x.drawRate) * x.games);
  const add = (metric: string, x1: number, n1: number, x2: number, n2: number) =>
    tests.push({ variant: v.variant, metric, a: x1 / n1, b: x2 / n2, p: propTest(x1, n1, x2, n2) });
  add("first-share", Math.round(m.firstPlayerShare * decisive(m)), decisive(m),
    Math.round(n.firstPlayerShare * decisive(n)), decisive(n));
  add("draw", Math.round(m.drawRate * m.games), m.games, Math.round(n.drawRate * n.games), n.games);
  if (v.skill !== undefined && b.skill !== undefined && run.skill && base.skill) {
    add("skill", Math.round(v.skill * run.skill.games), run.skill.games,
      Math.round(b.skill * base.skill.games), base.skill.games);
  }
  const rel = (a: number, c: number) => `${a.toFixed(1)} vs ${c.toFixed(1)} (${((a / c - 1) * 100).toFixed(0)}%)`;
  notes.push(`${v.variant}: length mean ${rel(m.lengthMean, n.lengthMean)}, median ${rel(m.lengthMedian, n.lengthMedian)}, ` +
    `branching ${rel(m.branchingMean, n.branchingMean)}, lead changes ${rel(m.leadChangesMean, n.leadChangesMean)}`);
}

// Holm step-down: sort p ascending, compare p_i with alpha / (k - i).
const sorted = [...tests].sort((x, y) => x.p - y.p);
const rejected = new Set<Test>();
for (let i = 0; i < sorted.length; i++) {
  if (sorted[i].p > alpha / (sorted.length - i)) break;
  rejected.add(sorted[i]);
}

const pct = (x: number) => (x * 100).toFixed(1).padStart(5) + "%";
const w = Math.max(...tests.map((t) => t.variant.length), 7);
console.log(`run  ${args.run}\nbase ${args.base}\n`);
console.log("variant".padEnd(w) + "  metric        run    base       p");
for (const t of tests) {
  console.log(`${t.variant.padEnd(w)}  ${t.metric.padEnd(11)} ${pct(t.a)}  ${pct(t.b)}  ${t.p.toFixed(3)}${rejected.has(t) ? "  DIFFERS" : ""}`);
}
console.log("\n" + notes.join("\n"));
console.log(`\n${rejected.size} of ${tests.length} proportion tests differ after Holm correction (alpha ${alpha}).`);
process.exitCode = rejected.size ? 1 : 0;
