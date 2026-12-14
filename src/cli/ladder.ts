/**
 * Agent ladder on one ruleset: round robin between rungs (weakest first), Bradley–Terry
 * Elo with bootstrap CIs, a monotonicity check and skill-chain depth.
 *
 *   npm run ladder -- --rules mini6 --agents random,greedy,ab1,ab2,ab3 --games 40
 *   npm run ladder -- --family chesslike --rules my-variant.json --agents ab1,ab2,ab3 --games 100
 */
import { readFileSync } from "node:fs";
import { agentFromSpec } from "../agents/agents.js";
import { analyzeLadder, roundRobinPairs } from "../analysis/ladder.js";
import { deriveSeed, makeRng } from "../core/rng.js";
import { SEED_OFFSETS } from "../experiments/driver.js";
import { getFamily, resolveRules } from "../games/registry.js";
import { pairSeats } from "../sim/runner.js";
import { runJobs, type Job } from "../node/pool.js";
import { parseArgs } from "./args.js";

const args = parseArgs(process.argv.slice(2), {
  family: "chesslike", rules: "mini6", agents: "random,greedy,ab1,ab2,ab3", games: "40", seed: "1000", threads: "",
});
const rules = resolveRules(args.family,
  args.rules.endsWith(".json") ? JSON.parse(readFileSync(args.rules, "utf8")) : args.rules);
const agents = args.agents.split(",").map((s) => s.trim());
agents.forEach(agentFromSpec); // validate specs early
const games = Number(args.games), seed = Number(args.seed);
const numPlayers = getFamily(args.family).create(rules).numPlayers;

const jobs: Job[] = roundRobinPairs(agents).flatMap(([a, b], pi) => Array.from({ length: games }, (_, g) => ({
  family: args.family, rules, agents: pairSeats(numPlayers, a, b, g), seed: seed + SEED_OFFSETS.ladder + pi * 1000 + g,
})));
console.log(`${rules.name}: ladder [${agents.join(", ")}], ${games} games per pair, ${jobs.length} games`);
const t0 = performance.now();
const records = await runJobs(jobs, undefined, args.threads ? Number(args.threads) : undefined);
console.log(`(${((performance.now() - t0) / 1000).toFixed(1)}s)\n`);

const L = analyzeLadder(agents, records, makeRng(deriveSeed(seed, 77)));
const w = Math.max(...agents.map((a) => a.length), 5);
console.log("agent".padEnd(w) + "    Elo   [95% CI]");
for (const e of L.elo) console.log(`${e.agent.padEnd(w)}  ${e.elo.toFixed(0).padStart(5)}   [${e.ci[0].toFixed(0)}..${e.ci[1].toFixed(0)}]`);
console.log("\nScore of each rung against the one below (draws = ½):");
for (const s of L.steps) {
  console.log(`  ${s.higher} vs ${s.lower}: ${(s.score * 100).toFixed(0)}% [${(s.ci[0] * 100).toFixed(0)}-${(s.ci[1] * 100).toFixed(0)}%] over ${s.games} games${s.distinct ? "" : "  (not distinguishable)"}`);
}
console.log("\nFull score table (row's score vs column):");
console.log(" ".repeat(w) + agents.map((a) => a.padStart(8)).join(""));
L.table.agents.forEach((a, i) => console.log(a.padEnd(w) + agents.map((_, j) =>
  (i === j || !L.table.games[i][j] ? "-" : `${((L.table.points[i][j] / L.table.games[i][j]) * 100).toFixed(0)}%`).padStart(8)).join("")));
console.log(`\nSkill-chain depth ${L.depth}/${agents.length}, Elo range ${L.eloRange.toFixed(0)}, ${L.monotonic ? "monotonic" : "NOT MONOTONIC (a rung fails to beat the one below)"}`);
console.log("Ratings of rungs that never lose are lower bounds (a one-draw prior keeps them finite).");
