import type { Game, Outcome, PlayerId } from "../core/game.js";
import { deriveSeed, makeRng } from "../core/rng.js";
import type { Agent } from "../agents/agents.js";

/** Everything we record about one played game; metrics are computed from these. */
export interface GameRecord {
  seed: number;
  /** agents[i] played as player i. */
  agents: string[];
  winner: PlayerId | null;
  reason: string;
  plies: number;
  /** Number of legal moves available at each ply. */
  branching: number[];
  /** game.evaluate(state, 0) after each ply (empty if the game has no evaluator). */
  evalTrace: number[];
  moves?: string[];
}

export interface PlayOptions {
  /** Safety cap; the ruleset should have its own end condition well before this. */
  maxPlies?: number;
  recordMoves?: boolean;
}

export function playGame<S, M>(
  game: Game<S, M>,
  agents: Agent[],
  seed: number,
  opts: PlayOptions = {},
): GameRecord {
  const maxPlies = opts.maxPlies ?? 1000;
  // Stream 0 = the game's own chance (setup, and later dice/deals); stream i+1 = seat i's agent.
  const chanceRng = makeRng(deriveSeed(seed, 0));
  const seatRngs = agents.map((_, i) => makeRng(deriveSeed(seed, i + 1)));
  let s = game.initialState(chanceRng);
  const branching: number[] = [];
  const evalTrace: number[] = [];
  const moves: string[] = [];
  let outcome: Outcome | null = game.outcome(s);
  let ply = 0;
  while (!outcome && ply < maxPlies) {
    const legal = game.legalMoves(s);
    branching.push(legal.length);
    const p = game.currentPlayer(s);
    const m = agents[p].chooseMove(game, s, seatRngs[p]);
    if (opts.recordMoves) moves.push(game.moveToString(s, m));
    s = game.applyMove(s, m);
    ply++;
    if (game.evaluate) evalTrace.push(game.evaluate(s, 0));
    outcome = game.outcome(s);
  }
  return {
    seed,
    agents: agents.map((a) => a.name),
    winner: outcome ? outcome.winner : null,
    reason: outcome ? outcome.reason : "safety-cap",
    plies: ply,
    branching,
    evalTrace,
    moves: opts.recordMoves ? moves : undefined,
  };
}

/**
 * Play `games` games of a 2-player matchup, alternating seats every game so
 * seat advantage and agent strength can be separated.
 */
export function playMatch<S, M>(
  game: Game<S, M>,
  a: Agent,
  b: Agent,
  games: number,
  baseSeed = 1,
  opts: PlayOptions = {},
): GameRecord[] {
  const out: GameRecord[] = [];
  for (let i = 0; i < games; i++) {
    const seats = i % 2 === 0 ? [a, b] : [b, a];
    out.push(playGame(game, seats, baseSeed + i, opts));
  }
  return out;
}
