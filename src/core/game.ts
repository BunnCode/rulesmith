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

/** The most plies a game may take unless it sets its own `maxPlies`: the runner then stops it as a draw. */
export const DEFAULT_MAX_PLIES = 1000;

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
 *   them from its own seeded streams (`chanceKey`). This gives expectimax, duplicate deals,
 *   luck analysis and visible dice events for free.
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
  /** The runner's ply limit for this game (default DEFAULT_MAX_PLIES). */
  readonly maxPlies?: number;

  /** Deterministic. Random setup is expressed as chance moves after this state. */
  initialState(): S;
  /** null exactly when the state is terminal. */
  actor(s: S): Actor;
  /** For a player: their legal moves. For "chance": the possible outcomes. [] when terminal. */
  legalMoves(s: S): M[];
  /** Relative probabilities aligned with legalMoves at chance nodes. Omit = uniform. */
  chanceWeights?(s: S): number[];
  /**
   * Which random stream a chance node draws from, e.g. `draw:0` (player 0's deck) or
   * `roll:1` (player 1's dice). The runner keeps one stream per key, so a seed fixes each
   * player's n-th draw and n-th roll whatever path the game takes: one player's choices
   * (an extra draw, a bonus turn) never shift another player's luck, and games replayed on
   * one seed are true duplicates. Omit (or return "") for one shared stream, which is
   * enough when every path consumes chance in the same order (a full deal per hand).
   * Outcomes are sampled by inverse CDF in `legalMoves` order, so keep that order canonical
   * (e.g. by card index) for the n-th draw to depend only on the cards left.
   */
  chanceKey?(s: S): string;
  applyMove(s: S, m: M): S;
  /** null while the game is running. */
  outcome(s: S): Outcome | null;
  /** How many turns have started, counting from 1. For games that have turns. */
  turnOf?(s: S): number;

  observe?(s: S, p: PlayerId): Obs;
  /** Sample a full state consistent with what `p` observes. Required if `observe` exists. */
  determinize?(obs: Obs, p: PlayerId, rng: Rng): S;

  /** Heuristic per-player value estimate, each in [0, 1] (expected result). */
  evaluate?(s: S): number[];
  /**
   * For games whose estimate is better than random play: how many random moves are played before
   * `evaluate`, and `explore`, the constant of the UCB formula by which a search tries out moves
   * that look worse. MCTS and ISMCTS use it where the agent's spec says nothing. The values of
   * `battle` were measured with ismctsN only, never with mctsN.
   */
  readonly search?: { rollout?: number; explore?: number };
  /** Feature vector from p's point of view, for learned evaluators (e.g. piece values). */
  features?(s: S, p: PlayerId): number[];
  moveHints?(s: S, m: M): MoveHints;
  /**
   * Identifies a position for transposition tables and exact solving: two states with the
   * same key must have the same future (legal moves, outcomes, values). Optional.
   */
  stateKey?(s: S): string;

  /**
   * Must be unique among the legal moves (or chance outcomes) of a state: saved games are
   * replayed by matching these strings (see src/sim/replay.ts).
   */
  moveToString(s: S, m: M): string;
  /**
   * The line that `viewer` may read about a move in a log, for games in which its text could tell them
   * something they can't know; "" if they mustn't even notice it. Omit = `moveToString`.
   */
  logText?(s: S, m: M, viewer: PlayerId): string;
  render?(s: S): string;
  /**
   * What to draw for this state, as plain data (the app draws it with no family code).
   * With `viewer`, draw it as that player sees it: hidden cards face down (`null`). Without
   * it, draw everything (replays and sweeps are omniscient).
   */
  view?(s: S, lastMove?: M, viewer?: PlayerId): GameView;
  /**
   * Where a move touches the drawn view, so people can play by clicking (app "Play").
   * Moves without anchors are still playable from the move list.
   */
  moveAnchors?(s: S, m: M): MoveAnchors;
  /**
   * Where several moves in a row are really one decision (all attackers, all blockers): its parts, for people to
   * choose in any order (app "Play"). `declare` gives the legal moves that make up the chosen parts. Bots don't use this.
   */
  declaration?(s: S): Declaration<M> | null;
  declare?(s: S, parts: M[]): M[];
  /** Whether such a decision is half made here, so that undo goes back to before it. */
  declaring?(s: S): boolean;
}

export interface Declaration<M> {
  /** What the cards do, e.g. "attack". */
  verb: string;
  /** Every part that can be chosen, at most one for each card (the first in its anchors). */
  parts: M[];
  /** The legal move that declares nothing, if that is a move of its own. */
  none?: M;
}

/** A card (or empty slot) in a zones view: the zone's index and the card's index within it. */
export interface CardRef {
  zone: number;
  index: number;
}

/**
 * The parts of a view a move touches. `from` / `to` are cells as in the view's `marks`
 * (grid: row-major index; track: 0 = start, 1..length, length + 1 = finish). `card` is a
 * card in a zones view; `targets` are the cards (or empty slots) clicked after it, in
 * order (e.g. "this unit attacks that one", "this card goes to that lane"). `alike`: for `card` and
 * each of the `targets`, the other cards that may be clicked instead, because they are alike in every
 * way and only one of them is offered.
 */
export interface MoveAnchors {
  from?: number;
  to?: number;
  card?: CardRef;
  targets?: CardRef[];
  alike?: CardRef[][];
}

/** A piece (or token) on a board cell. */
export interface ViewPiece {
  /** One or two characters drawn on the piece. */
  glyph: string;
  owner: PlayerId;
  /** Drawn with an emphasis ring (royal pieces). */
  royal?: boolean;
}

/** A rectangular board. Cells are row-major from y = 0, the bottom row (player 0's side). */
export interface GridView {
  kind: "grid";
  width: number;
  height: number;
  cells: (ViewPiece | null)[];
  /** Highlighted cells, e.g. the last move. */
  marks?: { cell: number; kind: "from" | "to" }[];
  /** Column and row labels (defaults: a, b, c… and 1, 2, 3…). */
  files?: string[];
  ranks?: string[];
  /** Glyph -> name, for tooltips. */
  legend?: Record<string, string>;
}

/** Fallback for families without a structured view: their `render()` text. */
export interface TextView {
  kind: "text";
  text: string;
}

/**
 * A race track: cells 1..length in order, with each player's tokens waiting at the start
 * and those already finished. Optional dice show the current roll.
 */
export interface TrackView {
  kind: "track";
  length: number;
  /** Tokens per cell (index 0 = cell 1): [{ owner, count }], at most one entry per owner. */
  cells: { owner: PlayerId; count: number }[][];
  /** Per player: tokens not yet on the track, and tokens finished. */
  start: number[];
  finished: number[];
  /** Cells (1-based) drawn as safe. */
  safe?: number[];
  /** Dice still to use this turn, and who rolled them. */
  dice?: { values: number[]; player: PlayerId };
  /** Highlighted cells (1-based; 0 = start, length + 1 = finish), e.g. the last move. */
  marks?: { cell: number; kind: "from" | "to" }[];
}

/** A card drawn with its face: name, cost, stats, rules text and state. */
export interface CardFace {
  name: string;
  /** Drawn in the corner, e.g. "3" or "2+R". */
  cost?: string;
  /** Main numbers, e.g. "3/2" (attack/health) or "♥ 18". */
  stats?: string;
  /** Rules text: keywords and effects. */
  text?: string;
  /** Short state badges, e.g. "sick", "shield". */
  tags?: string[];
  /** Drawn faded (exhausted, already used this turn). */
  dim?: boolean;
}

/**
 * Cards in named zones (hands, the table, tricks won…). A card is a short string or a
 * `CardFace`; face-down cards are `null`. In a `slots` zone (lanes, board positions)
 * `null` is an empty slot instead, drawn as an outline that moves can target.
 * `owner` colours a zone; zones without one are shared.
 */
export interface ZonesView {
  kind: "zones";
  zones: { name: string; owner?: PlayerId; cards: (string | CardFace | null)[]; marks?: number[]; slots?: boolean }[];
  /** Where the turn is, and what can be done there in general (not what this player can do right now). */
  phase?: { name: string; text: string };
  /** Short status lines (trump, scores, who leads). */
  info?: string[];
}

/** Display data for one state. New families add kinds here. */
export type GameView = GridView | TrackView | ZonesView | TextView;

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
