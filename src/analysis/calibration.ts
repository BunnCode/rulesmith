import type { GameRecord } from "../sim/runner.js";
import { logit, sigmoid } from "./stats.js";

/**
 * Win-probability calibration (2-player games).
 *
 * Raw evaluations live on arbitrary, family-specific scales (the chesslike evaluator
 * moves ±0.07 for a pawn), so drama thresholds tuned on one family mean nothing in
 * another. We fit P(player 0 wins) ~ sigmoid(a + b·logit(signal)) on a variant's own
 * self-play, then express drama in probability space: a lead change is a crossing of
 * 50%, a comeback is the winner dropping below 25%, "decided" is staying above 90%.
 *
 * The signal is the deciding agent's own search value (`searchTrace`, converted to
 * player 0's view) when the agent reports one, else the static `evalTrace`. Chance
 * plies carry the last value forward.
 */
export interface Calibration {
  signal: "search" | "eval" | "none";
  /** P(p0 wins) = sigmoid(a + b · logit(signal)). */
  a: number;
  b: number;
  /** Number of (ply, result) points and games used for the fit. */
  points: number;
  games: number;
  /** Brier score of the calibrated trace vs a constant prediction (lower = more informative). */
  brier: number;
  brierBase: number;
  /** Reliability table: predicted vs observed P(p0 wins) per tenth. */
  bins: { predicted: number; observed: number; n: number }[];
}

/**
 * Games with exactly two sides: two players, or two teams. Calibration and the drama
 * metrics need one "side 0 wins" outcome; free-for-all games with 3+ sides have none.
 */
export function twoSided(r: GameRecord): boolean {
  return r.teams ? r.teams.length === 2 : r.results.length === 2;
}

/** Is player p on player 0's side? */
function sameSideAs0(r: GameRecord, p: number): boolean {
  return r.teams ? r.teams.some((t) => t.includes(0) && t.includes(p)) : p === 0;
}

/** The raw per-ply signal from player 0's (side's) point of view, in [0, 1]. */
export function rawSignal(r: GameRecord, prefer: "search" | "eval" = "search"): { kind: "search" | "eval" | "none"; trace: number[] } {
  const hasSearch = prefer === "search" && r.searchTrace?.some((v) => v !== null);
  if (hasSearch) {
    const out: number[] = [];
    let last = 0.5;
    r.searchTrace.forEach((v, i) => {
      const actor = r.actors[i];
      if (v !== null && actor >= 0) last = sameSideAs0(r, actor) ? v : 1 - v;
      out.push(last);
    });
    return { kind: "search", trace: out };
  }
  if (r.evalTrace?.length) return { kind: "eval", trace: r.evalTrace.map((e) => e[0]) };
  return { kind: "none", trace: [] };
}

/** Which signal a set of records supports: search if any record has search values. */
function pickSignal(records: GameRecord[]): "search" | "eval" | "none" {
  if (records.some((r) => r.searchTrace?.some((v) => v !== null))) return "search";
  if (records.some((r) => r.evalTrace?.length)) return "eval";
  return "none";
}

/**
 * y ~ sigmoid(a + b·x) by Newton–Raphson, specialised to two parameters (same model and
 * ridge as stats.fitLogistic, without per-point allocation: calibration runs on every
 * ply of every game, and the dashboard re-runs it live).
 */
export function fitLogistic2(x: Float64Array, y: Float64Array, ridge = 1e-3): [number, number] {
  let a = 0, b = 0;
  for (let it = 0; it < 50; it++) {
    let ga = -ridge * a, gb = -ridge * b, haa = ridge, hab = 0, hbb = ridge;
    for (let i = 0; i < x.length; i++) {
      const p = 1 / (1 + Math.exp(-(a + b * x[i])));
      const w = p * (1 - p), r = y[i] - p, xi = x[i];
      ga += r; gb += r * xi;
      haa += w; hab += w * xi; hbb += w * xi * xi;
    }
    const det = haa * hbb - hab * hab;
    if (!(Math.abs(det) > 1e-12)) break;
    const da = (hbb * ga - hab * gb) / det, db = (haa * gb - hab * ga) / det;
    a += da; b += db;
    if (Math.max(Math.abs(da), Math.abs(db)) < 1e-9) break;
  }
  return [a, b];
}

export function calibrate(records: GameRecord[]): Calibration {
  const two = records.filter(twoSided);
  const kind = pickSignal(two);
  const traces = two.map((r) => (kind === "none" ? [] : rawSignal(r, kind).trace));
  const n = traces.reduce((s, t) => s + t.length, 0);
  const x = new Float64Array(n), y = new Float64Array(n);
  let k = 0;
  two.forEach((r, gi) => {
    for (const v of traces[gi]) { x[k] = logit(v); y[k++] = r.results[0]; }
  });
  if (kind === "none" || n < 10 || new Set(y).size < 2) {
    return { signal: kind, a: 0, b: 1, points: n, games: two.length, brier: NaN, brierBase: NaN, bins: [] };
  }
  const [a, b] = fitLogistic2(x, y);
  let base = 0;
  for (let i = 0; i < n; i++) base += y[i];
  base /= n;
  let brier = 0, brierBase = 0;
  const bins = Array.from({ length: 10 }, () => ({ sp: 0, sy: 0, n: 0 }));
  for (let i = 0; i < n; i++) {
    const p = sigmoid(a + b * x[i]);
    brier += (p - y[i]) ** 2;
    brierBase += (base - y[i]) ** 2;
    const bin = bins[Math.min(9, Math.floor(p * 10))];
    bin.sp += p; bin.sy += y[i]; bin.n++;
  }
  brier /= n; brierBase /= n;
  return {
    signal: kind, a, b, points: n, games: two.length, brier, brierBase,
    bins: bins.filter((x) => x.n > 0).map((x) => ({ predicted: x.sp / x.n, observed: x.sy / x.n, n: x.n })),
  };
}

/** Calibrated P(player 0 wins) after each ply. Empty when there is no signal. */
export function winProbTrace(r: GameRecord, cal: Calibration): number[] {
  if (cal.signal === "none") return [];
  return rawSignal(r, cal.signal).trace.map((v) => sigmoid(cal.a + cal.b * logit(v)));
}

/** Drama thresholds in probability space (the same meaning in every family). */
export const DRAMA = {
  /** A lead change: P(p0 wins) crosses 50%, counted with hysteresis so it must reach 60% / 40%. */
  leadBand: 0.1,
  /** A comeback: the eventual winner's win probability was below this at some point. */
  comebackBelow: 0.25,
  /** "Decided": the eventual winner's win probability never drops below this again. */
  decidedAbove: 0.9,
};

/** Crossings of 50% with hysteresis (the leader must reach 50% ± band). */
export function probLeadChanges(wp: number[], band = DRAMA.leadBand): number {
  return leadChangePlies(wp, band).length;
}

/** The plies (1-based: wp[i] is after ply i + 1) at which a lead change completes. */
export function leadChangePlies(wp: number[], band = DRAMA.leadBand): number[] {
  let leader = 0;
  const out: number[] = [];
  wp.forEach((p, i) => {
    const now = p > 0.5 + band ? 1 : p < 0.5 - band ? -1 : 0;
    if (now !== 0 && now !== leader) {
      if (leader !== 0) out.push(i + 1);
      leader = now;
    }
  });
  return out;
}

/** The eventual winner's win-probability trace (null for draws / shared results). */
function winnerTrace(r: GameRecord, wp: number[]): number[] | null {
  if (r.winner === null || wp.length === 0) return null;
  return sameSideAs0(r, r.winner) ? wp : wp.map((p) => 1 - p);
}

/** Lowest win probability the eventual winner recovered from (null for draws). */
export function winnerLowPoint(r: GameRecord, wp: number[]): number | null {
  const w = winnerTrace(r, wp);
  return w ? Math.min(...w) : null;
}

/**
 * Ply after which the eventual winner's win probability stays above `above`
 * (the game is decided). null for draws.
 */
export function decidedPly(r: GameRecord, wp: number[], above = DRAMA.decidedAbove): number | null {
  const w = winnerTrace(r, wp);
  if (!w) return null;
  for (let i = w.length - 1; i >= 0; i--) if (w[i] < above) return i + 1;
  return 0;
}

/** Where the drama metrics fire in one game, so a viewer marks exactly what the metrics count. */
export interface DramaEvents {
  /** Plies at which a lead change completes (leadChanges metric). */
  leadChanges: number[];
  /** The eventual winner's lowest win probability and the ply it happened at (comebackRate). null for draws. */
  lowPoint: { ply: number; p: number; comeback: boolean } | null;
  /** Ply after which the winner stays above the "decided" threshold (mopUpFraction). null for draws. */
  decidedPly: number | null;
  /** The ply whose move changed the win probability most, and by how much (signed, first player's view). */
  biggestSwing: { ply: number; delta: number } | null;
}

export function dramaEvents(r: GameRecord, wp: number[]): DramaEvents {
  const w = winnerTrace(r, wp);
  let lowPoint: DramaEvents["lowPoint"] = null;
  if (w && w.length) {
    let k = 0;
    for (let i = 1; i < w.length; i++) if (w[i] < w[k]) k = i;
    lowPoint = { ply: k + 1, p: w[k], comeback: w[k] < DRAMA.comebackBelow };
  }
  let biggestSwing: DramaEvents["biggestSwing"] = null;
  for (let i = 1; i < wp.length; i++) {
    const delta = wp[i] - wp[i - 1];
    if (!biggestSwing || Math.abs(delta) > Math.abs(biggestSwing.delta)) biggestSwing = { ply: i + 1, delta };
  }
  return { leadChanges: leadChangePlies(wp), lowPoint, decidedPly: decidedPly(r, wp), biggestSwing };
}
