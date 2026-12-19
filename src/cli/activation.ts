/**
 * Rule activation probe (docs/measurement-strategy.md P7): how often does changing rules A
 * into rules B make any difference to what happens in a game?
 *
 *   npm run activation -- --family race --rules race24 --set '{"safeCells":[]}'
 *   npm run activation -- --family duel --rules colours --b lanes-colours.json --agent random --games 300
 *
 * --rules is A (a preset or a file); B is --b (a preset or a file) or --set (a JSON merge
 * patch on A). Each game is played under both rule sets in lockstep: --agent (every seat,
 * default random) chooses under one, the same moves are made under the other, and the game
 * differs at the first ply where who acts, the result or the legal moves differ. Both ways.
 */
import { readFileSync } from "node:fs";
import { probeActivation, summarizeActivation, type ActivationSummary } from "../analysis/activation.js";
import { mergePatch } from "../experiments/experiment.js";
import { resolveRules } from "../games/registry.js";
import { parseArgs } from "./args.js";

const args = parseArgs(process.argv.slice(2), { family: "", rules: "", b: "", set: "", agent: "random", games: "200", seed: "1" });
if (!args.family || !args.rules || (!args.b && !args.set)) throw new Error("Pass --family, --rules (A) and --b or --set (B)");
const load = (x: string) => resolveRules(args.family, x.endsWith(".json") ? JSON.parse(readFileSync(x, "utf8")) : x);
const A = load(args.rules);
const B = args.b ? load(args.b) : resolveRules(args.family, mergePatch(A, JSON.parse(args.set)) as object);
const opts = { games: Number(args.games), agent: args.agent, seed: Number(args.seed) };

const pct = (x: number) => `${(100 * x).toFixed(x > 0 && x < 0.01 ? 2 : 1)}%`;
function print(title: string, s: ActivationSummary) {
  console.log(`\n${title}: ${s.games} games (${args.agent} in every seat), ${s.plies} plies played identically`);
  if (s.verdict === "inert") { console.log("  No game differs at any ply: the change is inert in these games."); return; }
  console.log(`  games that differ: ${pct(s.gameShare)} [${pct(s.gameShareCI[0])}-${pct(s.gameShareCI[1])}]${s.verdict === "rare" ? "  (rare: under 5% of games)" : ""}; first difference at ply ${s.firstPlyMedian} (median)`);
  for (const k of s.kinds) console.log(`    ${pct(k.share).padStart(7)} of games: ${k.label}`);
  for (const e of s.examples) console.log(`  e.g. game ${e.game}, ply ${e.ply}: ${e.text}`);
}

const t0 = Date.now();
print("Moves chosen under A, made under both", summarizeActivation(probeActivation(args.family, A, B, opts)));
print("Moves chosen under B, made under both", summarizeActivation(probeActivation(args.family, B, A, opts)));
console.log(`\n(${Date.now() - t0} ms. A rule that differs rarely can still matter through bots that plan for it; a large measured effect from a rare rule is a red flag.)`);
