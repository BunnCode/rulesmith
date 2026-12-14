import type { Rng } from "./rng.js";

export type PlayerId = number;

/** Result of a finished game. `winner === null` means a draw. */
export interface Outcome {
  winner: PlayerId | null;
  /** Short machine-friendly reason, e.g. "royal-captured", "stalemate", "move-limit". */
  reason: string;
}

/**
 * The single contract every ruleset implements. Everything else in the tool
 * (agents, simulation, metrics, sweeps, UI) only talks to this interface,
 * so a new ruleset needs nothing but an implementation of it.
 *
 * State must be treated as immutable: `applyMove` returns a new state.
 */
export interface Game<S, M> {
  readonly name: string;
  readonly numPlayers: number;

  initialState(rng: Rng): S;
  currentPlayer(state: S): PlayerId;
  legalMoves(state: S): M[];
  applyMove(state: S, move: M): S;
  /** null while the game is still running. */
  outcome(state: S): Outcome | null;

  /**
   * Optional heuristic: how good `state` is for `player`, in [-1, 1].
   * Used by search agents and by "drama" metrics (lead changes, comebacks).
   */
  evaluate?(state: S, player: PlayerId): number;

  moveToString(state: S, move: M): string;
  render?(state: S): string;
}

export type AnyGame = Game<any, any>;
