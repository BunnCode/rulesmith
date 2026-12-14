import { parentPort } from "node:worker_threads";
import { agentFromSpec } from "../agents/agents.js";
import { Chesslike } from "../games/chesslike/chesslike.js";
import { playGame } from "../sim/runner.js";
import type { Job } from "./pool.js";

// Cache the compiled game per ruleset so repeated jobs skip Betza parsing.
const games = new Map<string, Chesslike>();

parentPort!.on("message", ({ i, job }: { i: number; job: Job }) => {
  const key = JSON.stringify(job.rules);
  let game = games.get(key);
  if (!game) games.set(key, (game = new Chesslike(job.rules)));
  const record = playGame(game, job.agents.map(agentFromSpec), job.seed, { recordMoves: true });
  parentPort!.postMessage({ i, record });
});
