/**
 * Play one matchup on one ruleset and print metrics (and optionally a sample game).
 *
 *   npm run sim -- --rules mini6 --a ab2 --b ab2 --games 40
 *   npm run sim -- --rules chess --a ab1 --b random --games 10 --show 1
 *   npm run sim -- --family chesslike --rules my-variant.json
 *   npm run sim -- --family battle --rules path/to/my-game --a random --b random
 */
import { agentFromSpec } from "../agents/agents.js";
import { getFamily } from "../games/registry.js";
import { loadRules } from "../node/rulesets.js";
import { pairSeats, playGame, playMatch } from "../sim/runner.js";
import { selfPlayMetrics, skillScore } from "../analysis/metrics.js";
import { orStop, parseArgs } from "./args.js";

const args = parseArgs(process.argv.slice(2), {
  family: "chesslike", rules: "mini6", a: "ab2", b: "ab2", games: "20", seed: "1", show: "0",
});
const rules = orStop(() => loadRules(args.family, args.rules));
const game = getFamily(args.family).create(rules);
const a = agentFromSpec(args.a), b = agentFromSpec(args.b);

const t0 = performance.now();
const recs = playMatch(game, a, b, Number(args.games), Number(args.seed));
const secs = (performance.now() - t0) / 1000;
const m = selfPlayMetrics(recs);

console.log(`\n${rules.name}: ${a.name} vs ${b.name}, ${m.games} games in ${secs.toFixed(1)}s`);
if (game.numPlayers > 2 || game.teams) {
  const seat = Array.from({ length: game.numPlayers }, (_, p) => recs.reduce((s, r) => s + r.results[p], 0) / recs.length);
  console.log(`  ${game.numPlayers} players${game.teams ? ` in teams ${JSON.stringify(game.teams)}` : ""}; mean result per seat ${seat.map((x) => pct(x)).join(" ")}  (0.5 = fair)`);
}
if (a.name === b.name) {
  console.log(`  seat0 win ${pct(m.seat0WinRate)} [${pct(m.seat0WinCI[0])}-${pct(m.seat0WinCI[1])}]  seat1 win ${pct(m.seat1WinRate)}  draw ${pct(m.drawRate)}`);
} else {
  const sk = skillScore(recs, a.name);
  console.log(`  ${a.name} score ${pct(sk.value)} [${pct(sk.ci[0])}-${pct(sk.ci[1])}]  draw ${pct(m.drawRate)}`);
}
console.log(`  length mean ${m.lengthMean.toFixed(0)} (p10 ${m.lengthP10.toFixed(0)}, median ${m.lengthMedian.toFixed(0)}, p90 ${m.lengthP90.toFixed(0)}) plies`);
console.log(`  branching ${m.branchingMean.toFixed(1)}  lead changes ${m.leadChangesMean.toFixed(2)}  comebacks ${pct(m.comebackRate)}  mop-up ${pct(m.mopUpFraction)}`);
console.log(`  endings ${JSON.stringify(m.reasons)}`);
const cal = m.calibration;
if (cal.signal !== "none" && Number.isFinite(cal.brier)) {
  console.log(`  win-prob calibration (${cal.signal} values): P(p0 wins) = sigmoid(${cal.a.toFixed(2)} + ${cal.b.toFixed(2)}*logit(v)), ` +
    `Brier ${cal.brier.toFixed(3)} vs ${cal.brierBase.toFixed(3)} for a constant guess`);
}

const show = Number(args.show);
for (let i = 0; i < show; i++) {
  const r = playGame(game, pairSeats(game.numPlayers, a, b, i), Number(args.seed) + i, { recordMoves: true });
  console.log(`\nSample game ${i + 1} (${r.agents.join(" vs ")}): ${r.reason}, winner ${r.winner}, scores ${JSON.stringify(r.scores)}`);
  const plain = game.numPlayers === 2 && !r.actors.includes(-1);
  console.log(r.moves!.map((mv, j) => (plain && j % 2 === 0 ? `${j / 2 + 1}. ` : "") + mv).join(plain ? " " : " | "));
}

function pct(x: number) {
  return (x * 100).toFixed(0) + "%";
}
