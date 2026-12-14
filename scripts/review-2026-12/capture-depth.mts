/**
 * Behind docs/research.md §3 (pitfall 3): is "capture-the-king is drawish" a rule effect
 * or a search-depth artifact? Compares draw rates under both rules at depth 2 and 3.
 *   npx tsx scripts/review-2026-12/capture-depth.mts [games]
 */
import { MINI6, withRules } from "../../src/games/chesslike/rules.js";
import { runJobs } from "../../src/node/pool.js";
import { selfPlayMetrics } from "../../src/analysis/metrics.js";
import { wilson } from "../../src/analysis/stats.js";

const N = Number(process.argv[2] ?? 150);
for (const [rule, checkRule] of [["checkmate", true], ["capture", false]] as const) {
  for (const agent of ["ab2", "ab3"]) {
    const rules = withRules(MINI6, { checkRule });
    const jobs = Array.from({ length: N }, (_, g) => ({ family: "chesslike", rules, agents: [agent, agent] as [string, string], seed: 70000 + g }));
    const m = selfPlayMetrics(await runJobs(jobs));
    const ci = wilson(Math.round(m.drawRate * N), N).map((x) => (x * 100).toFixed(0));
    console.log(`${rule.padEnd(9)} ${agent}: draws ${(m.drawRate * 100).toFixed(0)}% [${ci}]  median len ${m.lengthMedian}  endings ${JSON.stringify(m.reasons)}`);
  }
}
