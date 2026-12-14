/**
 * Compare a sweep result with a baseline (e.g. after a refactor), variant by variant.
 * Reads both result formats (M0/M1a and format 2, where --agent picks the self-play strength).
 * Proportions (draws, first-player share, skill) get two-proportion z-tests
 * with Holm correction across every test; lengths and branching are shown as deltas.
 *
 *   npm run compare -- --run results/mini6-rules-<time>.json --base baselines/m0/mini6-rules.json
 */
import { readFileSync } from "node:fs";
import { holm, pTwoSided } from "../analysis/stats.js";
import { parseArgs } from "./args.js";

const args = parseArgs(process.argv.slice(2), { run: "", base: "", alpha: "0.05", agent: "" });
if (!args.run || !args.base) throw new Error("Pass --run <result.json> --base <baseline.json> [--agent ab2]");
const load = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const run = load(args.run), base = load(args.base);
const alpha = Number(args.alpha);

/**
 * Per-variant numbers from either result format: M0/M1a (variants[].metrics, .skill) or
 * format 2 (report.variants[].conditions, one per self-play strength; --agent picks one).
 */
interface Row { draws: number; games: number; firstWins: number; decisive: number; lengthMean: number; lengthMedian: number;
  branching: number; leadChanges: number; skillPts?: number; skillGames?: number }
function rows(file: any): Map<string, Row> {
  const out = new Map<string, Row>();
  if (file.report) {
    for (const v of file.report.variants) {
      const self = v.conditions.filter((c: any) => c.kind === "self");
      const c = (args.agent ? self.find((x: any) => x.key === args.agent) : self[0]);
      if (!c) continue;
      const e = c.estimates, sk = v.conditions.find((x: any) => x.kind === "skill");
      out.set(v.variant, {
        draws: Math.round(e.drawRate.value * e.drawRate.n), games: e.drawRate.n,
        firstWins: Math.round(e.firstPlayerShare.value * e.firstPlayerShare.n), decisive: e.firstPlayerShare.n,
        lengthMean: e.lengthMean.value, lengthMedian: e.lengthMedian.value, branching: e.branchingMean.value,
        leadChanges: e.leadChanges.value,
        skillPts: sk ? Math.round(sk.estimates.skill.value * sk.estimates.skill.n) : undefined, skillGames: sk?.estimates.skill.n,
      });
    }
  } else {
    for (const v of file.variants) {
      const m = v.metrics, dec = Math.round((1 - m.drawRate) * m.games);
      out.set(v.variant, {
        draws: Math.round(m.drawRate * m.games), games: m.games, firstWins: Math.round(m.firstPlayerShare * dec), decisive: dec,
        lengthMean: m.lengthMean, lengthMedian: m.lengthMedian, branching: m.branchingMean, leadChanges: m.leadChangesMean,
        skillPts: v.skill !== undefined && file.skill ? Math.round(v.skill * file.skill.games) : undefined,
        skillGames: v.skill !== undefined ? file.skill?.games : undefined,
      });
    }
  }
  return out;
}

interface Test { variant: string; metric: string; a: number; b: number; p: number }
const tests: Test[] = [];
const notes: string[] = [];

/** Two-sided p-value of a pooled two-proportion z-test. */
function propTest(x1: number, n1: number, x2: number, n2: number): number {
  if (n1 === 0 || n2 === 0) return 1;
  const p = (x1 + x2) / (n1 + n2);
  const se = Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2));
  if (se === 0) return 1;
  return pTwoSided((x1 / n1 - x2 / n2) / se);
}

const baseRows = rows(base);
for (const [variant, m] of rows(run)) {
  const n = baseRows.get(variant);
  if (!n) { notes.push(`${variant}: not in baseline`); continue; }
  const add = (metric: string, x1: number, n1: number, x2: number, n2: number) =>
    tests.push({ variant, metric, a: x1 / n1, b: x2 / n2, p: propTest(x1, n1, x2, n2) });
  add("first-share", m.firstWins, m.decisive, n.firstWins, n.decisive);
  add("draw", m.draws, m.games, n.draws, n.games);
  if (m.skillGames && n.skillGames) add("skill", m.skillPts!, m.skillGames, n.skillPts!, n.skillGames);
  const rel = (a: number, c: number) => `${a.toFixed(1)} vs ${c.toFixed(1)} (${((a / c - 1) * 100).toFixed(0)}%)`;
  notes.push(`${variant}: length mean ${rel(m.lengthMean, n.lengthMean)}, median ${rel(m.lengthMedian, n.lengthMedian)}, ` +
    `branching ${rel(m.branching, n.branching)}, lead changes ${rel(m.leadChanges, n.leadChanges)}`);
}

const h = holm(tests.map((t) => t.p), alpha);
const rejected = new Set<Test>(tests.filter((_, i) => h.reject[i]));

const pct = (x: number) => (x * 100).toFixed(1).padStart(5) + "%";
const w = Math.max(...tests.map((t) => t.variant.length), 7);
console.log(`run  ${args.run}\nbase ${args.base}\n`);
console.log("variant".padEnd(w) + "  metric        run    base       p");
for (const t of tests) {
  console.log(`${t.variant.padEnd(w)}  ${t.metric.padEnd(11)} ${pct(t.a)}  ${pct(t.b)}  ${t.p.toFixed(3)}${rejected.has(t) ? "  DIFFERS" : ""}`);
}
console.log("\n" + notes.join("\n"));
console.log("(Lead changes are not comparable with M0/M1a files: they are now counted on calibrated win probability.)");
console.log(`\n${rejected.size} of ${tests.length} proportion tests differ after Holm correction (alpha ${alpha}).`);
process.exitCode = rejected.size ? 1 : 0;
