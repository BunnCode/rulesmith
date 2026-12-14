import { parentPort } from "node:worker_threads";
import { agentFromSpec } from "../agents/agents.js";
import type { AnyGame } from "../core/game.js";
import { makeGame } from "../games/registry.js";
import { playGame } from "../sim/runner.js";
import type { Job } from "./pool.js";

// Cache the built game per ruleset so repeated jobs skip validation and setup.
const games = new Map<string, AnyGame>();

parentPort!.on("message", ({ i, job }: { i: number; job: Job }) => {
  const key = job.family + JSON.stringify(job.rules);
  let game = games.get(key);
  if (!game) games.set(key, (game = makeGame(job)));
  const record = playGame(game, job.agents.map(agentFromSpec), job.seed, { recordMoves: true });
  parentPort!.postMessage({ i, record });
});
