/**
 * Rule profiles: what a ruleset implies before anyone plays it (docs/measurement-strategy.md,
 * P1). A family's `profile(rules)` computes rule properties exactly where it can (draw odds,
 * lint), and models with stated assumptions where it can't (a race without interaction).
 * The ruleset editor shows the profile on every edit, and its predictions are what a sweep
 * should confirm.
 *
 * Plain JSON data, like `Game.view()`: the app draws it without family-specific code.
 */

/** What a number is a property of: the rules alone, optimal play, or the players. */
export type NumberKind = "rule" | "value" | "player";
/** How a number was obtained. */
export type Method = "exact" | "bound" | "model" | "simulation";

export type CellFormat = "pct" | "num" | "int" | "text";

export interface ProfileTable {
  columns: string[];
  /** How to show each column's numbers (default: text for strings, num for numbers). */
  formats?: CellFormat[];
  rows: (string | number | null)[][];
}

export interface ProfileItem {
  level: "info" | "warn";
  text: string;
}

/** A value the profile expects a sweep metric to take (metric ids as in src/analysis/metrics.ts). */
export interface Prediction {
  metric: string;
  value: number;
  /** The model's own uncertainty (e.g. sampling), if any. It does not cover the model's assumptions. */
  interval?: [number, number];
  /** The model and its main assumption, in one line. */
  basis: string;
  /** How to show the value (default pct, as most metrics are shares). */
  format?: CellFormat;
  /** A one-sided prediction: the metric should be at least (or at most) `value`. */
  bound?: "atLeast" | "atMost";
}

export interface ProfileSection {
  id: string;
  title: string;
  /** What this is and how to read it. */
  note: string;
  kind: NumberKind;
  method: Method;
  /** Everything the numbers assume (empty for exact rule properties). */
  assumptions: string[];
  table?: ProfileTable;
  items?: ProfileItem[];
  predictions?: Prediction[];
}

export interface RuleProfile {
  sections: ProfileSection[];
  /** Milliseconds it took. */
  ms?: number;
}

export interface ProfileOptions {
  /** Samples for the parts that are sampled (e.g. deals per seat); more = slower and tighter. */
  samples?: number;
  /** Largest exact computation to attempt, in the family's own units (race: token states × rolls). The default keeps a profile under about a second. */
  budget?: number;
}

/**
 * A race between two players who don't interact: the first mover finishes on their own turn
 * t with probability first[t - 1] (t = 1, 2, …; the rest of the mass = never), the second
 * mover likewise. The first mover's turn t comes before the second's turn t, so the first
 * mover wins when T1 <= T2. Returns win probabilities and the first mover's share of decided races.
 */
export function raceOutcome(first: number[], second: number[]): { first: number; second: number; neither: number; firstShare: number } {
  const n = Math.max(first.length, second.length);
  const at = (d: number[], t: number) => d[t] ?? 0;
  // P(T >= t) for t = 1..n (index t - 1), with "never" included.
  const tail = (d: number[]) => {
    const out = new Array<number>(n + 1).fill(0);
    let rest = 1;
    for (let t = 0; t <= n; t++) { out[t] = rest; rest -= at(d, t); }
    return out;
  };
  const t1 = tail(first), t2 = tail(second);
  let w1 = 0, w2 = 0;
  for (let t = 0; t < n; t++) {
    w1 += at(first, t) * t2[t]; // first finishes at turn t+1, second not before turn t+1
    w2 += at(second, t) * t1[t + 1]; // second finishes at turn t+1, first not by turn t+1
  }
  const neither = Math.max(0, 1 - w1 - w2);
  return { first: w1, second: w2, neither, firstShare: w1 + w2 > 0 ? w1 / (w1 + w2) : 0.5 };
}
