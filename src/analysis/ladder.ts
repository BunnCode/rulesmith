import type { Rng } from "../core/rng.js";
import type { GameRecord } from "../sim/runner.js";
import { quantile, wilson } from "./stats.js";

/**
 * Agent ladder: a round robin of agents ("rungs", weakest first) on one ruleset, rated
 * with Bradley–Terry (the model behind Elo). It gives:
 *  - each rung's Elo with a bootstrap CI, so results can be reported next to bot strength;
 *  - a monotonicity check (does each rung really beat the one below?);
 *  - skill-chain depth (Lantz et al. 2017): how many rungs the rules can tell apart.
 */

/** Pairwise score table: points[i][j] = points rung i scored against rung j (win 1, draw ½). */
export interface PairTable {
  agents: string[];
  points: number[][];
  games: number[][];
}

/**
 * The two ladder rungs in a game and each one's score, normalised so the two sum to 1:
 * the mean result of the seats each rung played (2 players: just their results). Null
 * unless exactly two different rungs played.
 */
export function pairScores(r: GameRecord, idx: Map<string, number>): { i: number; j: number; pi: number; pj: number } | null {
  const seats = r.agents.map((x) => idx.get(x));
  const distinct = [...new Set(seats)];
  if (distinct.length !== 2 || distinct.some((x) => x === undefined)) return null;
  const [i, j] = distinct as number[];
  const mean = (k: number) => {
    let s = 0, n = 0;
    seats.forEach((x, p) => { if (x === k) { s += r.results[p]; n++; } });
    return s / n;
  };
  const a = mean(i), b = mean(j);
  const pi = a + b > 0 ? a / (a + b) : 0.5;
  return { i, j, pi, pj: 1 - pi };
}

export function pairTable(agents: string[], records: GameRecord[]): PairTable {
  const k = agents.length;
  const idx = new Map(agents.map((a, i) => [a, i]));
  const points = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const games = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  for (const r of records) {
    const ps = pairScores(r, idx);
    if (!ps) continue;
    points[ps.i][ps.j] += ps.pi;
    points[ps.j][ps.i] += ps.pj;
    games[ps.i][ps.j]++;
    games[ps.j][ps.i]++;
  }
  return { agents, points, games };
}

/**
 * Bradley–Terry strengths by the MM algorithm (Hunter 2004), as Elo with rung 0 = 0.
 * Draws count as half a win each. `prior` adds that many virtual draws to every played
 * pair, so a rung that never loses still gets a finite rating (its gap is then a lower
 * bound, driven by the prior).
 */
export function bradleyTerry(t: PairTable, prior = 1): number[] {
  const k = t.agents.length;
  const w = t.points.map((row, i) => row.map((p, j) => (t.games[i][j] > 0 ? p + prior / 2 : 0)));
  const n = t.games.map((row) => row.map((g) => (g > 0 ? g + prior : 0)));
  let gamma = new Array<number>(k).fill(1);
  for (let it = 0; it < 5000; it++) {
    const next = gamma.map((g, i) => {
      const wins = w[i].reduce((a, b) => a + b, 0);
      let denom = 0;
      for (let j = 0; j < k; j++) if (j !== i && n[i][j] > 0) denom += n[i][j] / (g + gamma[j]);
      return denom > 0 ? wins / denom : g;
    });
    // Normalise (geometric mean 1) to keep numbers well-scaled.
    const logMean = next.reduce((a, g) => a + Math.log(Math.max(g, 1e-300)), 0) / k;
    const scaled = next.map((g) => Math.max(g, 1e-300) / Math.exp(logMean));
    const delta = Math.max(...scaled.map((g, i) => Math.abs(Math.log(g) - Math.log(gamma[i]))));
    gamma = scaled;
    if (delta < 1e-7) break; // ~0.00001 Elo
  }
  const elo = gamma.map((g) => 400 * Math.log10(g));
  return elo.map((e) => e - elo[0]);
}

export interface LadderResult {
  agents: string[];
  /**
   * Elo per rung (rung 0 = 0) with a bootstrap 95% CI. `lowerBound`: some rung below never
   * took a point off the one above it, so the gap (and this rating) is only a lower bound
   * set by the rating prior, and its CI means little.
   */
  elo: { agent: string; elo: number; ci: [number, number]; lowerBound: boolean }[];
  /** Adjacent pairs, weakest first: the higher rung's score against the lower one. */
  steps: { lower: string; higher: string; score: number; ci: [number, number]; games: number; distinct: boolean }[];
  /** Every adjacent step has the higher rung scoring above 50%. */
  monotonic: boolean;
  /**
   * Skill-chain depth: 1 + the number of adjacent steps where the higher rung's score CI
   * lies entirely above 50%. Its maximum is the number of rungs.
   */
  depth: number;
  /** Elo of the top rung minus the bottom one. */
  eloRange: number;
  table: PairTable;
}

/**
 * Rate a ladder from its games. `rng` drives the bootstrap (resampling games within each
 * pair), so the CIs are reproducible.
 */
export function analyzeLadder(agents: string[], records: GameRecord[], rng: Rng, resamples = 200): LadderResult {
  const table = pairTable(agents, records);
  const elo = bradleyTerry(table);
  // Bootstrap: resample each pair's games with replacement. Each pair is reduced to the
  // lower-indexed rung's score per game, in a canonical order (sorted by seed), so the
  // CIs don't depend on the order records arrived in.
  const idx = new Map(agents.map((a, i) => [a, i]));
  const pairs = new Map<string, { i: number; j: number; games: { seed: number; pts: number }[] }>();
  for (const r of records) {
    const ps = pairScores(r, idx);
    if (!ps) continue;
    const [i, j] = ps.i < ps.j ? [ps.i, ps.j] : [ps.j, ps.i];
    const key = `${i}|${j}`;
    const entry = pairs.get(key) ?? pairs.set(key, { i, j, games: [] }).get(key)!;
    entry.games.push({ seed: r.seed, pts: ps.i === i ? ps.pi : ps.pj });
  }
  const pairList = [...pairs.keys()].sort().map((k) => {
    const e = pairs.get(k)!;
    e.games.sort((x, y) => x.seed - y.seed || x.pts - y.pts);
    return { i: e.i, j: e.j, pts: e.games.map((g) => g.pts) };
  });
  const samples: number[][] = agents.map(() => []);
  const k = agents.length;
  for (let b = 0; b < resamples; b++) {
    const points = Array.from({ length: k }, () => new Array<number>(k).fill(0));
    const games = Array.from({ length: k }, () => new Array<number>(k).fill(0));
    for (const { i, j, pts } of pairList) {
      let sum = 0;
      for (let g = 0; g < pts.length; g++) sum += pts[Math.floor(rng() * pts.length)];
      points[i][j] += sum; points[j][i] += pts.length - sum;
      games[i][j] += pts.length; games[j][i] += pts.length;
    }
    bradleyTerry({ agents, points, games }).forEach((e, i) => samples[i].push(e));
  }
  const ci = samples.map((s): [number, number] => {
    const sorted = s.sort((a, b) => a - b);
    return [quantile(sorted, 0.025), quantile(sorted, 0.975)];
  });
  const steps = agents.slice(1).map((higher, i) => {
    const lo = i, hi = i + 1;
    const g = table.games[hi][lo];
    const pts = table.points[hi][lo];
    const c = wilson(pts, g);
    return { lower: agents[lo], higher, score: g ? pts / g : NaN, ci: c, games: g, distinct: g > 0 && c[0] > 0.5 };
  });
  return {
    agents,
    elo: agents.map((agent, i) => ({
      agent, elo: elo[i], ci: ci[i], lowerBound: steps.slice(0, i).some((s) => s.games > 0 && s.score === 1),
    })),
    steps,
    monotonic: steps.every((s) => s.score > 0.5),
    depth: 1 + steps.filter((s) => s.distinct).length,
    eloRange: elo[elo.length - 1] - elo[0],
    table,
  };
}

/** Every unordered pair of rungs, for a round robin. */
export function roundRobinPairs(agents: string[]): [string, string][] {
  const out: [string, string][] = [];
  for (let i = 0; i < agents.length; i++) for (let j = i + 1; j < agents.length; j++) out.push([agents[i], agents[j]]);
  return out;
}
