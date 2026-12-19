import type { Method, NumberKind } from "../core/profile.js";
import type { MetricDef } from "./metrics.js";
import { normQuantile, pGreater, pTwoSided, twoSampleZ, variance } from "./stats.js";

/**
 * Evidence: what kind of number something is, how it was obtained, and how far a finding
 * can be trusted (docs/measurement-strategy.md §2, P5 and P8).
 *
 * Bot self-play measures rules + bots. Confirmation on fresh seeds removes noise, not bot
 * bias, so a finding is only as good as the evidence that the bots did not make it:
 *  - game values (seat advantage, draws) are defined by optimal play, so a simulated value
 *    counts only once two strengths agree on it (it has *converged*);
 *  - player-relative numbers (drama, skill, luck, length) depend on who plays by definition,
 *    so they count when they hold at every strength measured, and read as a curve over skill.
 */

export type { Method, NumberKind };

/** What a number is a property of. */
export const NUMBER_KINDS: Record<NumberKind, { label: string; description: string }> = {
  rule: {
    label: "rule property",
    description: "Fixed by the rules alone (resource odds, symmetry, inert knobs): computed, no play needed.",
  },
  value: {
    label: "game value",
    description: "Defined by optimal play (seat advantage, forced draws). Bots only estimate it: a simulated value counts once two strengths agree on it.",
  },
  player: {
    label: "player-relative",
    description: "Depends on who plays, by definition (drama, skill gradient, luck, length). Read it as a curve over strength, not as one number.",
  },
};

/** How a number was obtained. */
export const METHODS: Record<Method, string> = {
  exact: "computed or solved exactly",
  bound: "a proved range",
  model: "an analysis with stated assumptions",
  simulation: "bot self-play at a stated strength",
};

/** How far a finding can be trusted. Only A–C are findings; D is a hypothesis. */
export type Grade = "A" | "B" | "C" | "D";
export const GRADES: Record<Grade, string> = {
  A: "exact or proved (solver, theorem, exact probability)",
  B: "predicted by an analysis, then confirmed by simulation at two or more strengths",
  C: "simulation, confirmed on fresh seeds and stable across strengths",
  D: "simulation that is not shown stable across strengths (or contradicts a theorem): a hypothesis, not a finding",
};

/** Do the two strongest self-play strengths agree on a metric for one variant? */
export interface MetricConvergence {
  metric: string;
  /** The two strongest self-play strengths, weaker first. */
  strengths: [string, string];
  values: [number, number];
  /** Games the metric was defined on, per strength. */
  n: [number, number];
  /** Stronger minus weaker. */
  diff: number;
  /** (1 − 2α) interval of the difference: inside ±tolerance means converged (TOST). */
  ci: [number, number];
  tolerance: number;
  /** Equivalence test (TOST): p for "the gap is within ±tolerance". Per test, see the verdict. */
  pEquivalent: number;
  /** Two-sided p for "the strengths differ", and its Holm-adjusted value across the sweep. */
  pDiffer: number;
  pDifferAdj: number;
  /**
   * converged: equivalent within ±tolerance at level α (TOST);
   * diverged: the strengths differ, significant after Holm across every convergence test of the sweep;
   * unresolved: neither (too few games to tell).
   */
  verdict: "converged" | "diverged" | "unresolved";
  /**
   * Unresolved only: games per strength that would likely show convergence if the gap stays
   * as measured; null when the gap is at the tolerance or beyond (more than MAX_GAMES_NEEDED).
   */
  gamesNeeded?: number | null;
}

/** Above this many games per strength, "games needed" is reported as "the gap is at the tolerance". */
export const MAX_GAMES_NEEDED = 1_000_000;

/** Default tolerances: 5 points for shares, 10% of the value for counts. */
export const DEFAULT_TOLERANCE = { pct: 0.05, numRelative: 0.1 };

/** How far apart two strengths may be for a metric to count as converged. */
export function toleranceFor(def: MetricDef, a: number, b: number, override?: number): number {
  if (override !== undefined) return override;
  if (def.tolerance !== undefined) return def.tolerance;
  if (def.format === "pct") return DEFAULT_TOLERANCE.pct;
  return Math.max(1e-9, DEFAULT_TOLERANCE.numRelative * (Math.abs(a) + Math.abs(b)) / 2);
}

/**
 * Equivalence and difference tests of one metric between two strengths (per-game values xs
 * from the weaker, ys from the stronger). Self-play strengths share seeds, so the samples
 * are positively correlated; the unpaired test used here is conservative.
 * The verdict is left to the caller, which Holm-corrects pDiffer across the sweep.
 */
export function convergenceTest(xs: number[], ys: number[], tolerance: number, alpha: number):
  Pick<MetricConvergence, "diff" | "ci" | "pEquivalent" | "pDiffer" | "gamesNeeded"> {
  const t = twoSampleZ(ys, xs);
  const z = normQuantile(1 - alpha);
  const pEquivalent = Math.max(pGreater((t.diff + tolerance) / t.se), pGreater((tolerance - t.diff) / t.se));
  const gap = tolerance - Math.abs(t.diff);
  const v = variance(xs) + variance(ys);
  const needed = gap > 0 ? Math.ceil(v * (z / gap) ** 2) : Infinity;
  return {
    diff: t.diff,
    ci: [t.diff - z * t.se, t.diff + z * t.se],
    pEquivalent,
    pDiffer: pTwoSided(t.z),
    gamesNeeded: needed <= MAX_GAMES_NEEDED ? needed : null,
  };
}

export function convergenceVerdict(c: Pick<MetricConvergence, "pEquivalent">, differs: boolean, alpha: number): MetricConvergence["verdict"] {
  if (c.pEquivalent <= alpha) return "converged";
  return differs ? "diverged" : "unresolved";
}

export interface GradeInput {
  status: "confirmed" | "not-confirmed" | "unconfirmed";
  kind: NumberKind;
  /** The skill test (strong vs weak) rather than self-play. */
  skillTest: boolean;
  /** Every self-play strength of the sweep, weakest first. */
  strengths: string[];
  /** Strengths at which this effect was confirmed. */
  confirmedAt: string[];
  /** Convergence of the metric at the variant (and at the baseline variant, for differences from it). */
  convergence: (MetricConvergence | undefined)[];
  /** Formats a value of the metric, and a gap between two values (e.g. "5 points"). */
  fmt: (x: number) => string;
  fmtGap: (x: number) => string;
}

/**
 * The evidence grade of a sweep finding (C or D; A and B need an exact result or a
 * prediction, which come from rule profiles and solvers, not from self-play alone).
 */
export function gradeFinding(g: GradeInput): { grade: Grade; reason: string } {
  const D = (reason: string) => ({ grade: "D" as const, reason });
  if (g.status === "not-confirmed") return D("not confirmed on fresh seeds: likely a false positive");
  if (g.status === "unconfirmed") return D("awaiting a confirmation run");
  if (g.skillTest) return D("one pair of players: whether the gradient changes with stronger players is untested (run a ladder)");
  if (g.strengths.length < 2) return D(`one self-play strength (${g.strengths[0] ?? "?"}): stability across strengths untested`);
  if (g.confirmedAt.length < g.strengths.length) {
    return D(`confirmed only at ${g.confirmedAt.join(", ") || "no strength"}: depends on strength`);
  }
  if (g.kind !== "value") return { grade: "C", reason: `player-relative; holds at every strength (${g.strengths.join(", ")})` };
  const cs = g.convergence;
  const show = (c: MetricConvergence) => `${c.strengths[0]} ${g.fmt(c.values[0])} vs ${c.strengths[1]} ${g.fmt(c.values[1])}`;
  if (cs.some((c) => !c)) return D("convergence not measured");
  const all = cs as MetricConvergence[];
  const diverged = all.find((c) => c.verdict === "diverged");
  if (diverged) return D(`strengths disagree (${show(diverged)}): bot-limited`);
  const open = all.filter((c) => c.verdict === "unresolved");
  if (open.length) {
    const need = open.map((c) => c.gamesNeeded);
    const most = need.some((n) => n === null) ? null : Math.max(...(need as number[]));
    return D(`not shown stable across strengths (${open.map(show).join("; ")}, tolerance ±${g.fmtGap(open[0].tolerance)}): ` +
      (most === null ? "the gap is at the tolerance or beyond" : `about ${most.toLocaleString("en-US")} games per strength would settle it`));
  }
  return { grade: "C", reason: `strengths agree within ±${g.fmtGap(all[0].tolerance)} (${all.map(show).join("; ")})` };
}
