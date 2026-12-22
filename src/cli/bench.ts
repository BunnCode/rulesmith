/**
 * Throughput benchmark: games/s and plies/s per family preset × agent, single-threaded
 * on the main thread, so it is comparable between runs on the same machine. Use it to
 * catch performance regressions in engines and agents.
 *
 *   npm run bench
 *   npm run bench -- --agents random,greedy,ab1,ab2 --games 20
 *   npm run bench -- --family chesslike --rules mini6,chess --agents ab2 --games 10 --json results/bench.json
 *   npm run bench -- --watch 1      with live reporting on, as sweep workers do by default
 *                                   (--watch-ms 0 reports every ply: the worst case)
 */
import { writeFileSync } from "node:fs";
import { agentFromSpec } from "../agents/agents.js";
import { FAMILIES, getFamily } from "../games/registry.js";
import { loadRules } from "../node/rulesets.js";
import { playGame } from "../sim/runner.js";
import { liveReporter } from "../node/live.js";
import { orStop, parseArgs } from "./args.js";
import { provenance } from "./report-print.js";

const args = parseArgs(process.argv.slice(2), { family: "", rules: "", agents: "random,greedy,ab1,ab2", games: "10", seed: "1", json: "", watch: "0", "watch-ms": "100" });
const families = args.family ? [getFamily(args.family)] : Object.values(FAMILIES);
const agents = args.agents.split(",").map((s) => s.trim());
const games = Number(args.games), seed = Number(args.seed);
const watch = args.watch === "1" || args.watch === "true";
if (watch) console.log(`live reporting on (every ${args["watch-ms"]} ms; posts are serialised as a worker would)`);

const rows: { family: string; rules: string; agent: string; games: number; plies: number; seconds: number }[] = [];
console.log("family      rules       agent        games   plies/game    games/s     plies/s");
for (const fam of families) {
  // Default: the family's first preset (usually its small, fast one).
  const presets = args.rules ? args.rules.split(",") : [Object.keys(fam.presets).find((p) => p !== "chess") ?? Object.keys(fam.presets)[0]];
  for (const preset of presets) {
    const game = fam.create(orStop(() => loadRules(fam.id, preset)));
    for (const spec of agents) {
      const agent = agentFromSpec(spec);
      const seats = new Array(game.numPlayers).fill(agent);
      try {
        playGame(game, seats, seed - 1); // warm-up (JIT)
      } catch (e) {
        // e.g. alpha-beta in a free-for-all game, or the solver on a hidden-information game.
        console.log(`${fam.id.padEnd(12)}${preset.padEnd(12)}${spec.padEnd(12)}  n/a: ${(e as Error).message.split("\n")[0]}`);
        continue;
      }
      let plies = 0;
      const t0 = performance.now();
      // Serialising approximates the cost of postMessage's structured clone.
      const report = watch ? liveReporter((live) => { JSON.stringify(live); }, Number(args["watch-ms"])) : undefined;
      for (let g = 0; g < games; g++) plies += playGame(game, seats, seed + g, { onPly: report?.(game), recordMoves: true }).plies;
      const s = (performance.now() - t0) / 1000;
      rows.push({ family: fam.id, rules: preset, agent: spec, games, plies, seconds: s });
      console.log(`${fam.id.padEnd(12)}${preset.padEnd(12)}${spec.padEnd(12)}${String(games).padStart(6)}` +
        `${(plies / games).toFixed(0).padStart(13)}${(games / s).toFixed(2).padStart(11)}${(plies / s).toFixed(0).padStart(12)}`);
    }
  }
}
if (args.json) {
  writeFileSync(args.json, JSON.stringify({ provenance: provenance(), rows }, null, 2));
  console.log(`\nSaved ${args.json}`);
}
