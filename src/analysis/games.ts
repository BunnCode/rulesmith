import { calibrate, dramaEvents, winProbTrace, type Calibration, type DramaEvents } from "./calibration.js";
import type { TaggedRecord } from "./report.js";

/**
 * Per-game analysis for watching games: which calibration a game's win probability uses,
 * its drama events, and finding games worth watching. Pure, like the rest of src/analysis,
 * so the dashboard server and a future browser app compute the same numbers.
 */

/** Record kinds in which one agent plays every seat. */
const SELF_PLAY_KINDS = new Set(["self", "confirm", "luck", "confirm-luck", "meta", "confirm-meta"]);

/**
 * Games whose win probability is calibrated together. Self-play, luck and confirmation games
 * use the same groups as the sweep report (variant × kind × strength); skill and ladder games
 * group by variant, kind and the pair of agents (either seat order).
 */
export function calibrationGroup(r: TaggedRecord): string {
  const agents = SELF_PLAY_KINDS.has(r.kind) ? r.agents[0] : [...r.agents].sort().join("+");
  return `${r.variant}|${r.kind}|${agents}`;
}

/** A calibration per group, fitted on first use (records must not change while it is used). */
export function calibrationCache(records: TaggedRecord[]): (r: TaggedRecord) => Calibration {
  const groups = new Map<string, TaggedRecord[]>();
  const fitted = new Map<string, Calibration>();
  for (const r of records) {
    const k = calibrationGroup(r);
    let g = groups.get(k);
    if (!g) groups.set(k, (g = []));
    g.push(r);
  }
  return (r) => {
    const k = calibrationGroup(r);
    let c = fitted.get(k);
    if (!c) fitted.set(k, (c = calibrate(groups.get(k) ?? [r])));
    return c;
  };
}

export interface GameAnalysis {
  /** Calibrated P(player 0 wins) after each ply (empty without a usable signal). */
  winProb: number[];
  events: DramaEvents;
  /** `brier` is null if nothing could be fitted, because the games like this one all have the same winner, or are too few. */
  calibration: { signal: Calibration["signal"]; games: number; brier: number | null; brierBase: number | null };
}

export function analyzeGame(r: TaggedRecord, cal: Calibration): GameAnalysis {
  const winProb = winProbTrace(r, cal), fitted = Number.isFinite(cal.brier);
  return {
    winProb,
    events: dramaEvents(r, winProb),
    calibration: { signal: cal.signal, games: cal.games, brier: fitted ? cal.brier : null, brierBase: fitted ? cal.brierBase : null },
  };
}

export interface GameFilter {
  variant?: number;
  kind?: string;
  /** Self-play strength, or an agent that played in the game. */
  agent?: string;
  reason?: string;
  result?: "draw" | "decisive";
  /** Meta games: an entry (deck) one of the seats played; "a|b": games of a against b (either seating). */
  entry?: string;
}

export const GAME_ORDERS = {
  newest: "Newest first",
  longest: "Longest",
  shortest: "Shortest",
  comeback: "Biggest comeback",
  swings: "Most lead changes",
  mopup: "Longest mop-up",
} as const;
export type GameOrder = keyof typeof GAME_ORDERS;

export interface GameSummary {
  /** Index in the run's records (= line in records.jsonl). */
  i: number;
  variant: number;
  kind: string;
  agents: string[];
  winner: number | null;
  plies: number;
  reason: string;
  seed: number;
  /** Meta games: the entry (deck) each seat played. */
  lineup?: string[];
  leadChanges: number | null;
  /** The winner's lowest win probability (null for draws or without a signal). */
  lowPoint: number | null;
  /** Plies played after the game was decided. */
  mopUp: number | null;
}

/** Games matching a filter, in the chosen order (ties: newest first). */
export function listGames(
  records: TaggedRecord[], filter: GameFilter, order: GameOrder, limit: number, calOf = calibrationCache(records),
): { total: number; games: GameSummary[] } {
  const matches: number[] = [];
  const want = filter.entry ? filter.entry.split("|") : null;
  /** The lineup holds every wanted entry (a mirror "a|a" needs a in both seats). */
  const hasEntries = (lineup: string[] | undefined) => {
    if (!lineup) return false;
    const left = [...lineup];
    return want!.every((e) => { const k = left.indexOf(e); if (k < 0) return false; left.splice(k, 1); return true; });
  };
  records.forEach((r, i) => {
    if (filter.variant !== undefined && r.variant !== filter.variant) return;
    if (filter.kind && r.kind !== filter.kind) return;
    if (filter.agent && !r.agents.includes(filter.agent)) return;
    if (filter.reason && r.reason !== filter.reason) return;
    if (filter.result === "draw" && r.winner !== null) return;
    if (filter.result === "decisive" && r.winner === null) return;
    if (want && !hasEntries(r.lineup)) return;
    matches.push(i);
  });
  const needsDrama = order === "comeback" || order === "swings" || order === "mopup";
  const summary = (i: number, drama: boolean): GameSummary => {
    const r = records[i];
    const s: GameSummary = {
      i, variant: r.variant, kind: r.kind, agents: r.agents, winner: r.winner, plies: r.plies, reason: r.reason, seed: r.seed,
      ...(r.lineup ? { lineup: r.lineup } : {}), leadChanges: null, lowPoint: null, mopUp: null,
    };
    if (drama) {
      const { winProb, events } = analyzeGame(r, calOf(r));
      if (winProb.length) {
        s.leadChanges = events.leadChanges.length;
        s.lowPoint = events.lowPoint?.p ?? null;
        s.mopUp = events.decidedPly === null ? null : r.plies - events.decidedPly;
      }
    }
    return s;
  };
  let rows: GameSummary[];
  if (!needsDrama) {
    const key = (i: number) => (order === "longest" ? -records[i].plies : order === "shortest" ? records[i].plies : 0);
    matches.sort((a, b) => key(a) - key(b) || b - a);
    rows = matches.slice(0, limit).map((i) => summary(i, true));
  } else {
    const all = matches.map((i) => summary(i, true));
    const val = (g: GameSummary) =>
      order === "comeback" ? g.lowPoint ?? Infinity : order === "swings" ? -(g.leadChanges ?? -Infinity) : -(g.mopUp ?? -Infinity);
    all.sort((a, b) => val(a) - val(b) || b.i - a.i);
    rows = all.slice(0, limit);
  }
  return { total: matches.length, games: rows };
}
