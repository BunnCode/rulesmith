import type { AnyGame, GameView } from "../core/game.js";
import { getFamily, makeGame } from "../games/registry.js";
import { analyzeGame, type GameAnalysis } from "../analysis/games.js";
import type { Calibration } from "../analysis/calibration.js";
import type { TaggedRecord } from "../analysis/report.js";
import { replayViews } from "../sim/replay.js";
import type { SavedRun } from "./runs.js";

/** Everything the replay viewer needs for one game. */
export interface GameDetail extends GameAnalysis {
  i: number;
  variant: { index: number; name: string };
  kind: string;
  agents: string[];
  /** Meta games: the entry (deck) each seat played. */
  lineup?: string[];
  seed: number;
  winner: number | null;
  reason: string;
  plies: number;
  scores: number[] | null;
  moves: string[];
  /** Who acted at each ply (-1 = chance). */
  actors: number[];
  /** Legal moves at each ply (null at chance plies). */
  branching: (number | null)[];
  /** The mover's own search value at each ply. */
  searchTrace: (number | null)[];
  /** The position before the first ply and after each ply (plies + 1 entries). */
  views: GameView[];
}

/** Builds games per variant (and, for meta games, per lineup of entries) once per run. */
export function gameBuilder(run: SavedRun): (variant: number, lineup?: string[]) => AnyGame {
  const cache = new Map<string, AnyGame>();
  return (v, lineup) => {
    const key = lineup ? `${v}|${lineup.join("|")}` : String(v);
    let g = cache.get(key);
    if (!g) {
      const variant = run.variants[v];
      if (!variant) throw new Error(`run has no variant ${v}`);
      const meta = getFamily(run.exp.family).meta;
      const rules = lineup && meta ? meta.seat(variant.rules, lineup) : variant.rules;
      cache.set(key, (g = makeGame({ family: run.exp.family, rules })));
    }
    return g;
  };
}

/** Replay a saved game and attach its calibrated win probability and drama events. */
export function gameDetail(run: SavedRun, i: number, record: TaggedRecord, cal: Calibration, gameOf = gameBuilder(run)): GameDetail {
  if (!record.moves) throw new Error(`game ${i} was saved without its moves, so it can't be replayed`);
  const views = replayViews(gameOf(record.variant, record.lineup), record.moves);
  let d = 0;
  const branching = record.actors.map((a) => (a < 0 ? null : record.branching[d++] ?? null));
  return {
    i, variant: { index: record.variant, name: run.variants[record.variant]?.name ?? String(record.variant) },
    kind: record.kind, agents: record.agents, ...(record.lineup ? { lineup: record.lineup } : {}),
    seed: record.seed, winner: record.winner, reason: record.reason,
    plies: record.plies, scores: record.scores, moves: record.moves, actors: record.actors, branching,
    searchTrace: record.searchTrace, views,
    ...analyzeGame(record, cal),
  };
}
