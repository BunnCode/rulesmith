import { results, sampleChance, winnerOf, type Game, type PlayerId } from "../core/game.js";
import { deriveSeed, makeRng } from "../core/rng.js";
import type { Agent } from "../agents/agents.js";

/** Everything we record about one played game; metrics are computed from these. */
export interface GameRecord {
  seed: number;
  /** agents[i] played as player i. */
  agents: string[];
  /** Raw final scores (see Outcome.scores); null if the safety cap stopped the game. */
  scores: number[] | null;
  /** Normalised per-player results in [0, 1] (win 1 / draw 0.5 / loss 0 for 2 players). */
  results: number[];
  /** The outright winner, or null for a draw / shared result. */
  winner: PlayerId | null;
  reason: string;
  /** All plies, including chance events. */
  plies: number;
  /** Who acted at each ply: a player id, or -1 for chance. */
  actors: number[];
  /** Number of legal moves at each *player* decision (chance plies excluded). */
  branching: number[];
  /** game.evaluate(state) after each ply: per-player values in [0, 1]. Empty without an evaluator. */
  evalTrace: number[][];
  /** The deciding agent's own value estimate at each ply (null for chance or if it gave none). */
  searchTrace: (number | null)[];
  moves?: string[];
}

export interface PlayOptions {
  /** Safety cap; the ruleset should have its own end condition well before this. */
  maxPlies?: number;
  recordMoves?: boolean;
}

export function playGame<S, M, O>(
  game: Game<S, M, O>,
  agents: Agent[],
  seed: number,
  opts: PlayOptions = {},
): GameRecord {
  if (agents.length !== game.numPlayers) throw new Error(`${game.name} needs ${game.numPlayers} agents`);
  const maxPlies = opts.maxPlies ?? 1000;
  // Stream 0 = the game's chance (setup, dice, deals); stream i+1 = seat i's agent.
  const chanceRng = makeRng(deriveSeed(seed, 0));
  const players = agents.map((a, i) => a.createPlayer(game, i, makeRng(deriveSeed(seed, i + 1))));
  let s = game.initialState();
  const actors: number[] = [];
  const branching: number[] = [];
  const evalTrace: number[][] = [];
  const searchTrace: (number | null)[] = [];
  const moves: string[] = [];
  let ply = 0;
  for (let actor = game.actor(s); actor !== null && ply < maxPlies; actor = game.actor(s)) {
    let m: M;
    if (actor === "chance") {
      m = sampleChance(game, s, chanceRng);
      actors.push(-1);
      searchTrace.push(null);
    } else {
      branching.push(game.legalMoves(s).length);
      const view = game.observe && !agents[actor].omniscient ? game.observe(s, actor) : s;
      const d = players[actor].decide(view);
      m = d.move;
      actors.push(actor);
      searchTrace.push(d.value ?? null);
    }
    if (opts.recordMoves) moves.push(game.moveToString(s, m));
    s = game.applyMove(s, m);
    ply++;
    if (game.evaluate) evalTrace.push(game.evaluate(s));
  }
  const outcome = game.outcome(s);
  return {
    seed,
    agents: agents.map((a) => a.name),
    scores: outcome ? outcome.scores : null,
    results: outcome ? results(outcome, game.teams) : new Array(game.numPlayers).fill(1 / game.numPlayers),
    winner: outcome ? winnerOf(outcome, game.teams) : null,
    reason: outcome ? outcome.reason : "safety-cap",
    plies: ply,
    actors,
    branching,
    evalTrace,
    searchTrace,
    moves: opts.recordMoves ? moves : undefined,
  };
}

/**
 * Play `games` games of a 2-player matchup, alternating seats every game so
 * seat advantage and agent strength can be separated.
 */
export function playMatch<S, M, O>(
  game: Game<S, M, O>,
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
