import { chanceDistribution, DEFAULT_MAX_PLIES, results, sampleChance, winnerOf, type Game, type PlayerId } from "../core/game.js";
import { deriveSeed, keyedStreams, makeRng } from "../core/rng.js";
import type { Agent } from "../agents/agents.js";

/** Agent streams per replicate: seat i of replicate r uses stream i + 1 + AGENT_STREAMS·r (seats < 64). */
const AGENT_STREAMS = 64;

/** Everything we record about one played game; metrics are computed from these. */
export interface GameRecord {
  seed: number;
  /**
   * Replicate number (absent = 0): games with the same seed and different replicates have
   * the same chance streams (dice, deals) but fresh player randomness (the luck stage).
   */
  rep?: number;
  /** agents[i] played as player i. */
  agents: string[];
  /** The game's teams (players sharing a result), when it has them. */
  teams?: number[][];
  /** Raw final scores (see Outcome.scores); null if the safety cap stopped the game. */
  scores: number[] | null;
  /** Normalised per-player results in [0, 1] (win 1 / draw 0.5 / loss 0 for 2 players). */
  results: number[];
  /** The outright winner, or null for a draw / shared result. */
  winner: PlayerId | null;
  reason: string;
  /** All plies, including chance events. */
  plies: number;
  /** Turns started (Game.turnOf of the last state); only for games that have it. */
  turns?: number;
  /** Who acted at each ply: a player id, or -1 for chance. */
  actors: number[];
  /** Number of legal moves at each *player* decision (chance plies excluded). */
  branching: number[];
  /** game.evaluate(state) after each ply: per-player values in [0, 1]. Empty without an evaluator. */
  evalTrace: number[][];
  /** The deciding agent's own value estimate at each ply (null for chance or if it gave none). */
  searchTrace: (number | null)[];
  /**
   * Luck of each chance ply, in order (one entry per ply whose actor is -1): per player,
   * game.evaluate after the outcome minus its expectation over all outcomes (GNU
   * Backgammon's luck analysis). Absent without an evaluator or chance plies.
   */
  luck?: number[][];
  moves?: string[];
}

/** Chance nodes with more outcomes than this are not luck-scored (cost). */
const LUCK_MAX_OUTCOMES = 400;

/** Per-player luck of chance outcome `m` at `s`: value after it minus the expected value. */
export function chanceLuck<S, M>(game: Game<S, M, any>, s: S, after: S): number[] | null {
  if (!game.evaluate) return null;
  const dist = chanceDistribution(game, s);
  if (dist.length > LUCK_MAX_OUTCOMES) return null;
  const valueOf = (st: S) => {
    const o = game.outcome(st);
    return o ? results(o, game.teams) : game.evaluate!(st);
  };
  const expected = new Array<number>(game.numPlayers).fill(0);
  for (const { move, p } of dist) valueOf(game.applyMove(s, move)).forEach((v, i) => { expected[i] += p * v; });
  return valueOf(after).map((v, i) => v - expected[i]);
}

export interface PlayOptions {
  /** Safety cap (default: the game's maxPlies); the ruleset should have its own end condition well before this. */
  maxPlies?: number;
  /**
   * Replicate number (default 0): keeps the seed's chance streams and gives every agent a
   * fresh random stream, so replicates replay the same dice and deals with different play.
   */
  replicate?: number;
  recordMoves?: boolean;
  /**
   * Called with the start position (ply 0, no move) and after every ply. For watching
   * games as they are played; it observes only, so results are the same with or without it.
   */
  onPly?: (info: PlyInfo<any, any>) => void;
}

export interface PlyInfo<S, M> {
  state: S;
  /** The move that led here (null at the start). */
  move: M | null;
  moveText: string | null;
  ply: number;
}

export function playGame<S, M, O>(
  game: Game<S, M, O>,
  agents: Agent[],
  seed: number,
  opts: PlayOptions = {},
): GameRecord {
  if (agents.length !== game.numPlayers) throw new Error(`${game.name} needs ${game.numPlayers} agents`);
  const maxPlies = opts.maxPlies ?? game.maxPlies ?? DEFAULT_MAX_PLIES;
  const rep = opts.replicate ?? 0;
  // Stream 0 = the game's chance (setup, dice, deals), split by `chanceKey` into one stream
  // per key (each player's draws, each player's dice…); stream i+1 = seat i's agent
  // (replicate r: stream i+1+64r, same chance, fresh play).
  const chanceRng = keyedStreams(deriveSeed(seed, 0));
  const players = agents.map((a, i) => a.createPlayer(game, i, makeRng(deriveSeed(seed, i + 1 + AGENT_STREAMS * rep))));
  let s = game.initialState();
  const actors: number[] = [];
  const branching: number[] = [];
  const evalTrace: number[][] = [];
  const searchTrace: (number | null)[] = [];
  const moves: string[] = [];
  const luck: number[][] = [];
  let ply = 0;
  const onPly = opts.onPly;
  onPly?.({ state: s, move: null, moveText: null, ply: 0 });
  for (let actor = game.actor(s); actor !== null && ply < maxPlies; actor = game.actor(s)) {
    let m: M;
    if (actor === "chance") {
      m = sampleChance(game, s, chanceRng(game.chanceKey?.(s) ?? ""));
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
    const text = opts.recordMoves || onPly ? game.moveToString(s, m) : null;
    if (opts.recordMoves) moves.push(text!);
    const before = s;
    s = game.applyMove(s, m);
    if (actor === "chance") {
      const l = chanceLuck(game, before, s);
      if (l) luck.push(l);
    }
    ply++;
    if (game.evaluate) evalTrace.push(game.evaluate(s));
    onPly?.({ state: s, move: m, moveText: text, ply });
  }
  const outcome = game.outcome(s);
  return {
    seed,
    ...(rep ? { rep } : {}),
    agents: agents.map((a) => a.name),
    ...(game.teams ? { teams: game.teams } : {}),
    scores: outcome ? outcome.scores : null,
    results: outcome ? results(outcome, game.teams) : new Array(game.numPlayers).fill(1 / game.numPlayers),
    winner: outcome ? winnerOf(outcome, game.teams) : null,
    reason: outcome ? outcome.reason : "safety-cap",
    plies: ply,
    ...(game.turnOf ? { turns: game.turnOf(s) } : {}),
    actors,
    branching,
    evalTrace,
    searchTrace,
    ...(luck.length ? { luck } : {}),
    moves: opts.recordMoves ? moves : undefined,
  };
}

/** Seats for game g of a two-agent matchup: a, b, a, b… swapped every game (2 players: [a, b], then [b, a]). */
export function pairSeats<T>(numPlayers: number, a: T, b: T, g: number): T[] {
  return Array.from({ length: numPlayers }, (_, p) => ((p + g) % 2 === 0 ? a : b));
}

/**
 * Play `games` games of a two-agent matchup, alternating seats every game so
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
    const seats = pairSeats(game.numPlayers, a, b, i);
    out.push(playGame(game, seats, baseSeed + i, opts));
  }
  return out;
}
