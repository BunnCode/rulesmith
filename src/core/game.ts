import type { Rng } from "./rng.js";

export type PlayerId = number;

/** Who acts in a state: a player, the game's chance mechanism (dice, deals), or nobody (terminal). */
export type Actor = PlayerId | "chance" | null;

/** Result of a finished game. */
export interface Outcome {
  /**
   * Raw final score per player: 1 / 0.5 / 0 for win / draw / loss, or points.
   * Use `results()` for the normalised per-player result that agents and metrics use.
   */
  scores: number[];
  /** Short machine-friendly reason, e.g. "royal-captured", "stalemate", "move-limit". */
  reason: string;
}

export interface MoveHints {
  /** Changes material or is otherwise tactical (capture, promotion): searched in quiescence. */
  noisy?: boolean;
  /** Higher = try earlier in search (e.g. most-valuable-victim first). */
  priority?: number;
}

/**
 * The single contract every ruleset implements (Game v2). Agents, the runner, metrics,
 * sweeps and the UI only talk to this interface.
 *
 * - States are immutable: `applyMove` returns a new state.
 * - All randomness is explicit: `initialState` is deterministic, and dice rolls, shuffles
 *   and deals are *chance nodes* (`actor(s) === "chance"`), whose `legalMoves` are the
 *   possible outcomes and `chanceWeights` their relative probabilities. The runner samples
 *   them from its own seeded stream. This gives expectimax, duplicate deals, luck analysis
 *   and visible dice events for free.
 * - Hidden information: `observe` gives what a player can see; agents that need a full
 *   state call `determinize`. Perfect-information games omit both.
 */
export interface Game<S, M, Obs = S> {
  /** Family id in the registry, e.g. "chesslike". */
  readonly family: string;
  /** Ruleset name, for display. */
  readonly name: string;
  readonly numPlayers: number;
  /** Players who share a result, e.g. [[0, 2], [1, 3]]. Omit for free-for-all. */
  readonly teams?: PlayerId[][];

  /** Deterministic. Random setup is expressed as chance moves after this state. */
  initialState(): S;
  /** null exactly when the state is terminal. */
  actor(s: S): Actor;
  /** For a player: their legal moves. For "chance": the possible outcomes. [] when terminal. */
  legalMoves(s: S): M[];
  /** Relative probabilities aligned with legalMoves at chance nodes. Omit = uniform. */
  chanceWeights?(s: S): number[];
  applyMove(s: S, m: M): S;
  /** null while the game is running. */
  outcome(s: S): Outcome | null;

  observe?(s: S, p: PlayerId): Obs;
  /** Sample a full state consistent with what `p` observes. Required if `observe` exists. */
  determinize?(obs: Obs, p: PlayerId, rng: Rng): S;

  /** Heuristic per-player value estimate, each in [0, 1] (expected result). */
  evaluate?(s: S): number[];
  /** Feature vector from p's point of view, for learned evaluators (e.g. piece values). */
  features?(s: S, p: PlayerId): number[];
  moveHints?(s: S, m: M): MoveHints;

  moveToString(s: S, m: M): string;
  render?(s: S): string;
}

export type AnyGame = Game<any, any, any>;

/**
 * Normalised result per player in [0, 1], from raw scores: the share of opponents each
 * player beat (ties count half). Two players: win 1, draw 0.5, loss 0. Team games score
 * each team by its best member and give every member the team's result.
 */
export function results(o: Outcome, teams?: PlayerId[][]): number[] {
  const s = o.scores;
  const groups = teams ?? s.map((_, p) => [p]);
  const teamScore = groups.map((g) => Math.max(...g.map((p) => s[p])));
  const out = new Array<number>(s.length).fill(0);
  groups.forEach((g, i) => {
    let r = 0;
    teamScore.forEach((t, j) => {
      if (j !== i) r += teamScore[i] > t ? 1 : teamScore[i] === t ? 0.5 : 0;
    });
    const v = groups.length > 1 ? r / (groups.length - 1) : 1;
    for (const p of g) out[p] = v;
  });
  return out;
}

/** The single player (or first member of the single team) with the best score, or null for a tie. */
export function winnerOf(o: Outcome, teams?: PlayerId[][]): PlayerId | null {
  // A result of 1 means "beat every other player/team outright", so at most one group has it.
  const top = results(o, teams).findIndex((v) => v === 1);
  return top >= 0 ? top : null;
}

export function winOutcome(numPlayers: number, winner: PlayerId, reason: string): Outcome {
  return { scores: Array.from({ length: numPlayers }, (_, p) => (p === winner ? 1 : 0)), reason };
}

export function drawOutcome(numPlayers: number, reason: string): Outcome {
  return { scores: new Array(numPlayers).fill(0.5), reason };
}

/** Sample a chance outcome according to the game's weights (uniform if it has none). */
export function sampleChance<S, M>(game: Game<S, M, any>, s: S, rng: Rng): M {
  const moves = game.legalMoves(s);
  const w = game.chanceWeights?.(s);
  if (!w) return moves[Math.floor(rng() * moves.length)];
  let total = 0;
  for (const x of w) total += x;
  let r = rng() * total;
  for (let i = 0; i < moves.length; i++) {
    r -= w[i];
    if (r < 0) return moves[i];
  }
  return moves[moves.length - 1];
}

/** Chance outcomes with normalised probabilities. */
export function chanceDistribution<S, M>(game: Game<S, M, any>, s: S): { move: M; p: number }[] {
  const moves = game.legalMoves(s);
  const w = game.chanceWeights?.(s) ?? moves.map(() => 1);
  const total = w.reduce((a, b) => a + b, 0);
  return moves.map((move, i) => ({ move, p: w[i] / total }));
}
