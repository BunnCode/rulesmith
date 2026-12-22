import type { GameRecord } from "../sim/runner.js";
import type { NumberKind } from "./evidence.js";
import { calibrate, decidedPly, DRAMA, probLeadChanges, twoSided, winnerLowPoint, winProbTrace, type Calibration } from "./calibration.js";
import { iccJackknife, mean, meanCI, medianCI, quantile, wilson } from "./stats.js";

/**
 * Gameplay metrics computed from game records.
 *
 * Every metric is defined by its per-game values, so each one gets a confidence interval,
 * a design-brief check and a vs-baseline test from the same generic code. They are
 * proxies, not truth: they tell you where to look; a human still judges fun.
 * See docs/research.md §2 for where each comes from.
 */

export type MetricStat = "proportion" | "mean" | "median";

export interface MetricContext {
  /** Win-probability calibration for drama metrics (fit on the same self-play). */
  calibration?: Calibration;
  /** Cache of calibrated win-probability traces (filled on first use; share the context to reuse it). */
  wp?: Map<GameRecord, number[]>;
  /** For skill records: the stronger agent's name. */
  strong?: string;
}

export interface MetricDef {
  id: string;
  label: string;
  description: string;
  /** proportion: mean of 0/1 values (Wilson CI). mean: normal CI. median: order-statistic CI. */
  stat: MetricStat;
  /**
   * Which records it is computed from: self-play, the skill test, or the luck stage
   * (self-play replicates on shared chance seeds; reported with the self-play condition of
   * the same strength).
   */
  source: "self" | "skill" | "luck";
  /** Format for display. */
  format: "pct" | "num";
  /**
   * What the number is a property of (evidence.ts): "value" = defined by optimal play, so a
   * simulated value counts once two strengths agree; "player" = depends on who plays.
   */
  kind: NumberKind;
  /** Largest gap between two strengths that still counts as converged (default: evidence.ts DEFAULT_TOLERANCE). */
  tolerance?: number;
  /** Per-game values (games where the metric is undefined, e.g. draws for first-player share, are skipped). */
  values(records: GameRecord[], ctx: MetricContext): number[];
}

const decisive = (rs: GameRecord[]) => rs.filter((r) => r.winner !== null);

/** Each player's luck summed over the game's chance plies. */
export function luckTotals(r: GameRecord): number[] {
  const t = new Array<number>(r.results.length).fill(0);
  for (const l of r.luck ?? []) l.forEach((v, p) => { t[p] += v; });
  return t;
}

/**
 * Luck stage records grouped by chance seed (replicates in order), as each game's result
 * vector. Order-independent: groups are sorted by seed, games by replicate.
 */
export function seedGroups(rs: GameRecord[]): number[][][] {
  const by = new Map<number, GameRecord[]>();
  for (const r of rs) {
    const g = by.get(r.seed);
    if (g) g.push(r); else by.set(r.seed, [r]);
  }
  return [...by.keys()].sort((a, b) => a - b)
    .map((seed) => by.get(seed)!.sort((a, b) => (a.rep ?? 0) - (b.rep ?? 0)).map((r) => r.results));
}

/** Per-seed jackknife values of the luck share (see the luckShare metric); [] when undefined. */
export function luckSharePseudo(rs: GameRecord[]): number[] {
  if (!rs.some((r) => r.actors.includes(-1))) return [];
  return iccJackknife(seedGroups(rs))?.pseudo ?? [];
}

function wpTraces(rs: GameRecord[], ctx: MetricContext): Map<GameRecord, number[]> {
  ctx.calibration ??= calibrate(rs);
  ctx.wp ??= new Map();
  for (const r of rs) if (!ctx.wp.has(r)) ctx.wp.set(r, winProbTrace(r, ctx.calibration));
  return ctx.wp;
}

export const METRICS: MetricDef[] = [
  {
    id: "firstPlayerShare", label: "1st-share", stat: "proportion", source: "self", kind: "value", format: "pct",
    description: "Share of decisive games won by the first player or their team (0.5 = balanced seats). Two-sided games only; see firstSeatResult for any number of players.",
    values: (rs) => decisive(rs).filter(twoSided).map((r) => (r.winner === 0 ? 1 : 0)),
  },
  {
    id: "firstSeatResult", label: "seat1", stat: "mean", source: "self", kind: "value", format: "pct",
    description: "The first seat's mean result (share of opponents beaten, ties ½; team games score the team). 0.5 = fair for any number of players.",
    values: (rs) => rs.map((r) => r.results[0]),
  },
  {
    id: "lastSeatResult", label: "seatN", stat: "mean", source: "self", kind: "value", format: "pct",
    description: "The last seat's mean result (0.5 = fair). With 3+ players, the seat that acts last in the first round.",
    values: (rs) => rs.map((r) => r.results[r.results.length - 1]),
  },
  {
    id: "drawRate", label: "draw", stat: "proportion", source: "self", kind: "value", format: "pct",
    description: "Share of games without an outright winner.",
    values: (rs) => rs.map((r) => (r.winner === null ? 1 : 0)),
  },
  {
    id: "lengthMedian", label: "len(med)", stat: "median", source: "self", kind: "player", format: "num",
    description: "Median game length in plies (all plies, including chance events).",
    values: (rs) => rs.map((r) => r.plies),
  },
  {
    id: "lengthMean", label: "len(mean)", stat: "mean", source: "self", kind: "player", format: "num",
    description: "Mean game length in plies.",
    values: (rs) => rs.map((r) => r.plies),
  },
  {
    id: "turnsMedian", label: "turns", stat: "median", source: "self", kind: "player", format: "num",
    description: "Median game length in turns started. Only for games that count turns.",
    values: (rs) => rs.flatMap((r) => (r.turns === undefined ? [] : [r.turns])),
  },
  {
    id: "branchingMean", label: "branch", stat: "mean", source: "self", kind: "player", format: "num",
    description: "Mean number of legal moves per player decision (per-game mean, averaged over games).",
    values: (rs) => rs.filter((r) => r.branching.length).map((r) => mean(r.branching)),
  },
  {
    id: "leadChanges", label: "leadchg", stat: "mean", source: "self", kind: "player", format: "num",
    description: `Calibrated win probability crossing 50% (hysteresis: must reach ${50 + DRAMA.leadBand * 100}% / ${50 - DRAMA.leadBand * 100}%), per game.`,
    values: (rs, ctx) => {
      const wp = wpTraces(rs, ctx);
      return rs.filter((r) => wp.get(r)!.length).map((r) => probLeadChanges(wp.get(r)!));
    },
  },
  {
    id: "comebackRate", label: "comeback", stat: "proportion", source: "self", kind: "player", format: "pct",
    description: `Share of decisive games whose winner's calibrated win probability fell below ${DRAMA.comebackBelow * 100}%.`,
    values: (rs, ctx) => {
      const wp = wpTraces(rs, ctx);
      return decisive(rs).filter((r) => wp.get(r)!.length)
        .map((r) => (winnerLowPoint(r, wp.get(r)!)! < DRAMA.comebackBelow ? 1 : 0));
    },
  },
  {
    id: "mopUpFraction", label: "mopup", stat: "mean", source: "self", kind: "player", format: "pct",
    description: `Share of a decisive game played after the winner's calibrated win probability stayed above ${DRAMA.decidedAbove * 100}%.`,
    values: (rs, ctx) => {
      const wp = wpTraces(rs, ctx);
      return decisive(rs).filter((r) => wp.get(r)!.length)
        .map((r) => (r.plies - decidedPly(r, wp.get(r)!)!) / Math.max(1, r.plies));
    },
  },
  {
    id: "decisionDensity", label: "choice", stat: "mean", source: "self", kind: "player", format: "pct",
    description: "Share of player turns with more than one legal move (forced moves are not decisions).",
    values: (rs) => rs.filter((r) => r.branching.length).map((r) => r.branching.filter((b) => b > 1).length / r.branching.length),
  },
  {
    id: "earlyLeaderWins", label: "runaway", stat: "proportion", source: "self", kind: "player", format: "pct",
    description: "Share of decisive games won by the player the evaluator rated highest a third of the way in (runaway leader). Near 1 = an early lead decides; the no-information level is 1 / sides.",
    values: (rs) => decisive(rs).filter((r) => r.evalTrace.length >= 3).map((r) => {
      const e = r.evalTrace[Math.floor(r.evalTrace.length / 3)];
      let lead = 0;
      for (let p = 1; p < e.length; p++) if (e[p] > e[lead]) lead = p;
      const side = (p: number) => r.teams?.findIndex((t) => t.includes(p)) ?? p;
      return side(lead) === side(r.winner!) ? 1 : 0;
    }),
  },
  {
    id: "luckyWinRate", label: "lucky-win", stat: "proportion", source: "self", kind: "player", format: "pct",
    description: "Share of decisive games won by the player the dice or deals favoured most (total luck: each chance outcome's evaluated value minus the average outcome's). About 0.5 = luck doesn't pick the winner; near 1 = luck decides. Games without chance, or where no player was luckier than all others (equal totals, e.g. an evaluation that cannot tell outcomes apart), are skipped.",
    values: (rs) => decisive(rs).filter((r) => r.luck?.length).flatMap((r) => {
      const total = luckTotals(r);
      const top = Math.max(...total);
      if (total.filter((t) => t >= top - 1e-9).length > 1) return []; // no luckiest player: no evidence either way
      return [total[r.winner!] >= top - 1e-9 ? 1 : 0];
    }),
  },
  {
    id: "luckShare", label: "luck", stat: "mean", source: "luck", kind: "player", format: "pct",
    description: "How far the chance seed alone fixes the result: the luck stage replays each seed's dice and deals with fresh player randomness, and this is the share of the results' variance between seeds (intraclass correlation). High = the dice and deals decide whatever the players do. Low = chance matters little, or small differences in play change what the same dice do (interaction, e.g. hitting in a race): read it with duplicateLuck and luckyWinRate. Players who barely vary push it up (nothing but the seed varies), so read it as a curve over strength. Jackknife values per seed, so n counts seeds. Undefined without chance plies.",
    values: (rs) => luckSharePseudo(rs),
  },
  {
    id: "skill", label: "skill", stat: "mean", source: "skill", kind: "player", format: "pct",
    description: "Stronger agent's score against the weaker one (win 1, draw ½). Near 0.5 = skill barely matters.",
    values: (rs, ctx) => rs.map((r) => {
      const seat = r.agents.indexOf(ctx.strong ?? "");
      return seat < 0 ? NaN : r.results[seat];
    }).filter((v) => !Number.isNaN(v)),
  },
  {
    id: "duplicateLuck", label: "dup-luck", stat: "mean", source: "skill", kind: "player", format: "pct",
    description: "Skill games are duplicates: each seed is played once per seating, so each player gets every seat's dice and deals in turn. This is the share of the seat results' variance that stays with the seed whoever sits there (intraclass correlation over seeds; with two seatings, the correlation between them). 1 = the chance decides, whichever player gets it; −1 (with two seatings) = the stronger player wins whatever the chance; near 0 = neither dominates (luck and the skill gap balance out, or play is noisy). Next to a low skill score it tells luck (high) from noisy play (near 0), and unlike luckShare it stays meaningful for players with no randomness of their own. Jackknife values per seed, so n counts seeds. Runs from before 2026-12-19 weren't true duplicates.",
    values: (rs) => luckSharePseudo(rs),
  },
];

export const METRIC_BY_ID: Record<string, MetricDef> = Object.fromEntries(METRICS.map((m) => [m.id, m]));

export function getMetric(id: string): MetricDef {
  const m = METRIC_BY_ID[id];
  if (!m) throw new Error(`Unknown metric "${id}"; have ${METRICS.map((x) => x.id).join(", ")}`);
  return m;
}

export interface Estimate {
  value: number;
  ci: [number, number];
  /** Number of games the metric was defined on. */
  n: number;
}

/** Point estimate and CI (z = 1.96 by default) from per-game values. */
export function estimate(def: MetricDef, values: number[], z = 1.96): Estimate {
  const n = values.length;
  if (n === 0) return { value: NaN, ci: [NaN, NaN], n };
  if (def.stat === "median") {
    const sorted = [...values].sort((a, b) => a - b);
    return { value: quantile(sorted, 0.5), ci: medianCI(sorted, z), n };
  }
  const value = mean(values);
  const ci = def.stat === "proportion" ? wilson(values.reduce((a, b) => a + b, 0), n, z) : meanCI(values, z);
  return { value, ci, n };
}

/** Half-width of a metric's CI (used by adaptive sampling). */
export const halfWidth = (e: Estimate) => (e.ci[1] - e.ci[0]) / 2;

// ---------------------------------------------------------------------------------------
// Convenience summary for CLIs and one-off scripts.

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
  /** Drama, from calibrated win probability (see calibration.ts). */
  leadChangesMean: number;
  comebackRate: number;
  mopUpFraction: number;
  calibration: Calibration;
  reasons: Record<string, number>;
}

/** Summary metrics for 2-player self-play (same agent in every seat: measures the rules). */
export function selfPlayMetrics(records: GameRecord[]): SelfPlayMetrics {
  const n = records.length;
  const w0 = records.filter((r) => r.winner === 0).length;
  const w1 = records.filter((r) => r.winner === 1).length;
  const lengths = records.map((r) => r.plies).sort((a, b) => a - b);
  const reasons: Record<string, number> = {};
  for (const r of records) reasons[r.reason] = (reasons[r.reason] ?? 0) + 1;
  const calibration = calibrate(records);
  const ctx = { calibration };
  const val = (id: string) => mean(getMetric(id).values(records, ctx));
  return {
    games: n,
    seat0WinRate: w0 / n,
    seat0WinCI: wilson(w0, n),
    seat1WinRate: w1 / n,
    drawRate: (n - w0 - w1) / n,
    firstPlayerShare: w0 + w1 > 0 ? w0 / (w0 + w1) : 0.5,
    lengthMean: mean(lengths),
    lengthP10: quantile(lengths, 0.1),
    lengthMedian: quantile(lengths, 0.5),
    lengthP90: quantile(lengths, 0.9),
    branchingMean: val("branchingMean"),
    leadChangesMean: val("leadChanges"),
    comebackRate: w0 + w1 > 0 ? val("comebackRate") : 0,
    mopUpFraction: w0 + w1 > 0 ? val("mopUpFraction") : 0,
    calibration,
    reasons,
  };
}

/**
 * Skill gradient: how often the stronger agent beats the weaker one (draws = half).
 * ~0.5 means skill barely matters (luck-driven or shallow); near 1.0 means the rules
 * reward better play.
 */
export function skillScore(records: GameRecord[], strongName: string): Estimate {
  const def = getMetric("skill");
  return estimate(def, def.values(records, { strong: strongName }));
}
