/**
 * Confirmation runs behind docs/research.md §3 (pitfall 1): 1000 fresh-seed ab2 self-play
 * games for variants that 200-game sweeps had flagged (or not).
 *   npx tsx scripts/review-2026-12/confirm-flags.mts [games]
 */
import { MINI6, withRules } from "../../src/games/chesslike/rules.js";
import { parseBetza } from "../../src/games/chesslike/betza.js";
import { estimateValue } from "../../src/games/chesslike/chesslike.js";
import { runJobs } from "../../src/node/pool.js";
import { selfPlayMetrics } from "../../src/analysis/metrics.js";
import { wilson } from "../../src/analysis/stats.js";

const est = (b: string) => estimateValue(parseBetza(b), 6, 6);
const swap = (betza: string) =>
  withRules(MINI6, { pieces: { N: { name: betza, betza, value: Math.round((3 * est(betza)) / est("N") * 100) / 100 } } });
const variants: [string, typeof MINI6][] = [
  ["base (knight, single-step pawn)", MINI6],
  ["pawn double-step", withRules(MINI6, { pieces: { P: { ...MINI6.pieces.P, betza: "mfWcfFifmW2" } } })],
  ["N -> WD", swap("WD")],
  ["N -> NN (nightrider)", swap("NN")],
];
const N = Number(process.argv[2] ?? 1000);
for (const [label, rules] of variants) {
  const jobs = Array.from({ length: N }, (_, g) => ({ family: "chesslike", rules, agents: ["ab2", "ab2"] as [string, string], seed: 90000 + g }));
  const m = selfPlayMetrics(await runJobs(jobs));
  const dec = Math.round((1 - m.drawRate) * N), w0 = Math.round(m.seat0WinRate * N);
  const ci = wilson(w0, dec).map((x) => (x * 100).toFixed(1));
  console.log(`${label.padEnd(32)} first-share ${(m.firstPlayerShare * 100).toFixed(1)}% [${ci}]  draws ${(m.drawRate * 100).toFixed(1)}%  median len ${m.lengthMedian}`);
}
