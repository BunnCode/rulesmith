import { chanceDistribution, results, type AnyGame, type Game } from "../core/game.js";
import { pick, type Rng } from "../core/rng.js";
import type { Agent } from "./agents.js";

/**
 * Exact solver for small two-player games of perfect information (chance nodes allowed:
 * expectimax). It gives ground truth that bot-measured metrics must agree with, e.g. the
 * game-theoretic seat advantage of a tiny k-in-a-row board.
 *
 * Values are player 0's expected result in [0, 1] under perfect play by both sides
 * (1 = first player wins, 0.5 = draw). Positions are memoised by `game.stateKey`, so the
 * game must implement it. A memo is kept per game object and shared by every solve and
 * every `perfect` player of that game (workers cache games per ruleset).
 */

export class SolverLimitError extends Error {}

const MEMOS = new WeakMap<object, Map<string, number>>();

export interface SolveOptions {
  /** Give up (throw SolverLimitError) once this many positions are stored (exact values and the search's bounds). Default 5 million. */
  maxPositions?: number;
}

function memoFor(game: AnyGame): Map<string, number> {
  let m = MEMOS.get(game);
  if (!m) MEMOS.set(game, (m = new Map()));
  return m;
}

/** Player 0's expected result from `s` under perfect play. */
export function solveValue<S, M>(game: Game<S, M, any>, s: S, opts: SolveOptions = {}): number {
  if (game.numPlayers !== 2) throw new Error("the solver handles 2-player games only");
  if (game.observe) throw new Error("the solver needs perfect information (this game has observe())");
  if (!game.stateKey) throw new Error(`${game.name}: the solver needs game.stateKey()`);
  const key = game.stateKey.bind(game);
  const memo = memoFor(game);
  const limit = opts.maxPositions ?? 5_000_000;

  const hints = game.moveHints?.bind(game);
  const ordered = (st: S): M[] => {
    const moves = game.legalMoves(st);
    if (!hints) return moves;
    const pri = moves.map((m) => hints(st, m).priority ?? 0);
    return moves.map((_, i) => i).sort((a, b) => pri[b] - pri[a]).map((i) => moves[i]);
  };

  // Alpha-beta on player 0's result. The memo holds exact values and, for positions whose
  // search was cut off, bounds ("lo" = value is at least, "hi" = at most).
  const lower = new Map<string, number>();
  const upper = new Map<string, number>();
  const value = (st: S, alpha: number, beta: number): number => {
    const k = key(st);
    const hit = memo.get(k);
    if (hit !== undefined) return hit;
    const lo = lower.get(k) ?? 0, hi = upper.get(k) ?? 1;
    if (lo >= beta) return lo;
    if (hi <= alpha) return hi;
    if (lo > alpha) alpha = lo;
    if (hi < beta) beta = hi;
    const actor = game.actor(st);
    let v: number;
    let exact = true;
    if (actor === null) {
      v = results(game.outcome(st)!, game.teams)[0];
    } else if (actor === "chance") {
      v = 0;
      for (const { move, p } of chanceDistribution(game, st)) v += p * value(game.applyMove(st, move), 0, 1);
    } else {
      const a0 = alpha, b0 = beta;
      v = actor === 0 ? -1 : 2;
      for (const m of ordered(st)) {
        const c = value(game.applyMove(st, m), alpha, beta);
        if (actor === 0) { if (c > v) v = c; if (v > alpha) alpha = v; }
        else { if (c < v) v = c; if (v < beta) beta = v; }
        if (alpha >= beta) break;
      }
      if (v <= a0) { exact = false; upper.set(k, v); }
      else if (v >= b0) { exact = false; lower.set(k, v); }
    }
    if (memo.size + lower.size + upper.size >= limit) throw new SolverLimitError(`${game.name}: more than ${limit} positions; too big to solve exactly`);
    if (exact) memo.set(k, v);
    return v;
  };
  return value(s, 0, 1);
}

/** The value of every legal move from `s` (player 0's expected result after it). */
export function solveMoves<S, M>(game: Game<S, M, any>, s: S, opts: SolveOptions = {}): { move: M; text: string; value: number }[] {
  return game.legalMoves(s).map((m) => ({ move: m, text: game.moveToString(s, m), value: solveValue(game, game.applyMove(s, m), opts) }));
}

/**
 * Perfect play: picks uniformly among the moves with the best exact value (so self-play
 * still varies), and reports that value as its own estimate. Small games only.
 */
export const perfectAgent: Agent = {
  name: "perfect",
  createPlayer(game, seat, rng: Rng) {
    return {
      decide(view) {
        const s = view as any;
        const moves = solveMoves(game as AnyGame, s);
        const mine = (v: number) => (seat === 0 ? v : 1 - v);
        let best = -Infinity;
        for (const m of moves) best = Math.max(best, mine(m.value));
        const top = moves.filter((m) => Math.abs(mine(m.value) - best) < 1e-12);
        return { move: pick(rng, top).move, value: best };
      },
    };
  },
};
