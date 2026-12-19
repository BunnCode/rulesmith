import { parentPort } from "node:worker_threads";
import { agentFromSpec } from "../agents/agents.js";
import type { AnyGame } from "../core/game.js";
import { makeGame } from "../games/registry.js";
import { playGame } from "../sim/runner.js";
import { liveReporter } from "./live.js";
import type { Job } from "./pool.js";

// Cache the built game per ruleset so repeated jobs skip validation and setup.
const games = new Map<string, AnyGame>();
// One throttle for all of this worker's games; `i` is the job currently playing.
let current = -1;
const report = liveReporter((live) => parentPort!.postMessage({ i: current, live }));

parentPort!.on("message", ({ i, job, watch }: { i: number; job: Job; watch?: boolean }) => {
  const key = job.family + JSON.stringify(job.rules);
  let game = games.get(key);
  if (!game) games.set(key, (game = makeGame(job)));
  // watch: report the game in progress (dashboard "now playing"); off = exactly the pre-M1c path.
  current = i;
  const onPly = watch ? report(game) : undefined;
  const record = playGame(game, job.agents.map(agentFromSpec), job.seed, { recordMoves: true, onPly, replicate: job.rep });
  parentPort!.postMessage({ i, record });
});
