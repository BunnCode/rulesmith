/// <reference lib="webworker" />
import { agentFromSpec } from "../../agents/agents.js";
import type { AnyGame } from "../../core/game.js";
import { deriveSeed, makeRng } from "../../core/rng.js";
import { makeGame } from "../../games/registry.js";
import { replayMoves } from "../../sim/replay.js";
import { botStream } from "./session.js";

/**
 * Bot moves for the Play page, off the main thread so the page stays responsive while
 * ab3 or ismcts300 thinks. The page sends the ruleset and the game so far as move texts
 * (the same replay used for saved games); the worker answers with the move text.
 *
 * The agent's random stream is derived from (seed, ply), so undoing and replaying a
 * position gives the same bot move, as in sweeps where each seat has its own stream.
 */

export interface BotRequest { id: number; family: string; rules: unknown; moves: string[]; spec: string; seat: number; seed: number }
export type BotReply =
  | { id: number; move: string; value: number | null; ms: number }
  | { id: number; error: string };

const ctx = self as unknown as DedicatedWorkerGlobalScope;
let cache: { key: string; game: AnyGame } | null = null;

ctx.onmessage = (e: MessageEvent<BotRequest>) => {
  const r = e.data;
  const t0 = performance.now();
  try {
    const key = `${r.family}\n${JSON.stringify(r.rules)}`;
    if (cache?.key !== key) cache = { key, game: makeGame(r) };
    const game = cache.game;
    const { states } = replayMoves(game, r.moves);
    const s = states[states.length - 1];
    if (game.actor(s) !== r.seat) throw new Error(`it is not seat ${r.seat + 1}'s turn`);
    const agent = agentFromSpec(r.spec);
    const player = agent.createPlayer(game, r.seat, makeRng(deriveSeed(r.seed, botStream(r.moves.length))));
    const view = game.observe && !agent.omniscient ? game.observe(s, r.seat) : s;
    const d = player.decide(view);
    ctx.postMessage({ id: r.id, move: game.moveToString(s, d.move), value: d.value ?? null, ms: performance.now() - t0 } satisfies BotReply);
  } catch (err) {
    ctx.postMessage({ id: r.id, error: (err as Error).message } satisfies BotReply);
  }
};
