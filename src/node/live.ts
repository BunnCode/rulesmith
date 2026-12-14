import type { AnyGame, GameView } from "../core/game.js";
import type { PlyInfo } from "../sim/runner.js";
import { viewOf } from "../sim/replay.js";

/** A worker's game in progress, as shown on the dashboard's "now playing" boards. */
export interface LiveGame {
  ply: number;
  /** Move texts so far. */
  moves: string[];
  view: GameView;
  /** Who moves next: a player, -1 for chance, null when the game is over. */
  actor: number | null;
}

/**
 * Reports games in progress for one worker. Returns a factory of per-game `onPly` hooks
 * that share one throttle: at most one post per `intervalMs` across all of the worker's
 * games. Fast games then cost almost nothing (most are never posted), and slow ones
 * (ab3+, big MCTS) show every move. The final position is in the game's record anyway.
 * Observation only: it never touches the game's or the agents' random streams.
 */
export function liveReporter(post: (g: LiveGame) => void, intervalMs = 100): (game: AnyGame) => (info: PlyInfo<any, any>) => void {
  let last = -Infinity;
  return (game) => {
    const moves: string[] = [];
    return ({ state, move, moveText, ply }) => {
      if (ply > 0) moves.push(moveText ?? "?");
      const now = performance.now();
      if (now - last < intervalMs) return;
      last = now;
      const a = game.actor(state);
      post({ ply, moves: moves.slice(), view: viewOf(game, state, move), actor: a === "chance" ? -1 : a });
    };
  };
}
