import type { GameRecord } from "./runner.js";

/**
 * Gameplay metrics computed from self-play records.
 *
 * These are proxies, not truth: they tell you where to look, and a human still
 * judges whether a variant is fun. See docs/research.md for where each comes from.
 */

/** Wilson score interval for a proportion, 95% by default. */
export function wilson(successes: number, n: number, z = 1.96): [number, number] {
  if (n === 0) return [0, 1];
  const p = successes / n;
  const denom = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return NaN;
  const i = (sorted.length - 1) * q;
  const lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);

/** Count sign changes of the evaluation with hysteresis, so noise near 0 isn't counted. */
export function leadChanges(trace: number[], threshold = 0.15): number {
  let leader = 0; // 0 none yet, +1 player0, -1 player1
  let changes = 0;
  for (const v of trace) {
    const now = v > threshold ? 1 : v < -threshold ? -1 : 0;
    if (now !== 0 && now !== leader) {
      if (leader !== 0) changes++;
      leader = now;
    }
  }
  return changes;
}

/**
 * Two-player advantage trace in [-1, 1] (player 0's evaluation mapped from [0, 1]),
 * the scale the drama thresholds below were tuned on.
 */
export function advantageTrace(r: GameRecord): number[] {
  return r.evalTrace.map((e) => 2 * e[0] - 1);
}

/** Largest disadvantage (in advantage units, 0..2) the eventual winner recovered from. */
export function comebackDepth(r: GameRecord): number {
  if (r.winner === null || r.evalTrace.length === 0) return 0;
  const sign = r.winner === 0 ? 1 : -1;
  let worst = 0;
  for (const v of advantageTrace(r)) worst = Math.min(worst, v * sign);
  return -worst;
}

/**
 * Ply at which the game was effectively decided: after this point the eventual
 * winner's evaluation never dropped below `threshold`. Early decision relative
 * to length means a long, dull "mop-up" phase.
 */
export function decisionPly(r: GameRecord, threshold = 0.5): number {
  if (r.winner === null || r.evalTrace.length === 0) return r.plies;
  const sign = r.winner === 0 ? 1 : -1;
  const adv = advantageTrace(r);
  for (let i = adv.length - 1; i >= 0; i--) {
    if (adv[i] * sign < threshold) return i + 1;
  }
  return 0;
}

export interface SelfPlayMetrics {
  games: number;
  /** Seat 0 = first player. */
  seat0WinRate: number;
  seat0WinCI: [number, number];
  seat1WinRate: number;
  drawRate: number;
  /** Share of decisive games won by the first player (0.5 = perfectly balanced seats). */
  firstPlayerShare: number;
  lengthMean: number;
  lengthP10: number;
  lengthMedian: number;
  lengthP90: number;
  branchingMean: number;
  leadChangesMean: number;
  /** Fraction of decisive games where the winner was clearly behind (eval < -0.3) at some point. */
  comebackRate: number;
  /** Mean fraction of the game played after it was effectively decided (lower = less mop-up). */
  mopUpFraction: number;
  reasons: Record<string, number>;
}

/**
 * Metrics for 2-player games where the same agent plays both seats (measures the
 * *rules*, not the agents). N-player metrics arrive with the M1c probe families.
 */
export function selfPlayMetrics(records: GameRecord[]): SelfPlayMetrics {
  const n = records.length;
  const w0 = records.filter((r) => r.winner === 0).length;
  const w1 = records.filter((r) => r.winner === 1).length;
  const draws = n - w0 - w1;
  const lengths = records.map((r) => r.plies).sort((a, b) => a - b);
  const reasons: Record<string, number> = {};
  for (const r of records) reasons[r.reason] = (reasons[r.reason] ?? 0) + 1;
  const decisive = records.filter((r) => r.winner !== null);
  return {
    games: n,
    seat0WinRate: w0 / n,
    seat0WinCI: wilson(w0, n),
    seat1WinRate: w1 / n,
    drawRate: draws / n,
    firstPlayerShare: w0 + w1 > 0 ? w0 / (w0 + w1) : 0.5,
    lengthMean: mean(lengths),
    lengthP10: quantile(lengths, 0.1),
    lengthMedian: quantile(lengths, 0.5),
    lengthP90: quantile(lengths, 0.9),
    branchingMean: mean(records.flatMap((r) => r.branching)),
    leadChangesMean: mean(records.map((r) => leadChanges(advantageTrace(r)))),
    comebackRate: decisive.length
      ? decisive.filter((r) => comebackDepth(r) > 0.3).length / decisive.length : 0,
    mopUpFraction: decisive.length
      ? mean(decisive.map((r) => (r.plies - decisionPly(r)) / Math.max(1, r.plies))) : 0,
    reasons,
  };
}

/**
 * Skill gradient: how often the stronger agent beats the weaker one (draws = half).
 * ~0.5 means skill barely matters (luck-driven or shallow); near 1.0 means the rules
 * reward better play. A large gap between depth-1 and depth-3 search suggests depth.
 */
export function skillScore(records: GameRecord[], strongName: string): { score: number; ci: [number, number] } {
  let pts = 0;
  for (const r of records) {
    if (r.winner === null) pts += 0.5;
    else if (r.agents[r.winner] === strongName) pts += 1;
  }
  const n = records.length;
  return { score: pts / n, ci: wilson(Math.round(pts), n) };
}
