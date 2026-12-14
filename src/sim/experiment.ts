import type { ChesslikeRules } from "../games/chesslike/rules.js";

/**
 * An experiment = a base ruleset + axes of variation. The sweep runs the
 * cartesian product of all axis values and measures each variant.
 */
export interface AxisValue {
  label: string;
  patch: (r: ChesslikeRules) => ChesslikeRules;
}

export interface Axis {
  name: string;
  values: AxisValue[];
}

export interface Experiment {
  name: string;
  description: string;
  base: ChesslikeRules;
  axes: Axis[];
  /** Agent used for both seats in self-play balance measurement. */
  selfPlayAgent: string;
  selfPlayGames: number;
  /** Optional skill-gradient test: strong vs weak with alternating seats. */
  skill?: { strong: string; weak: string; games: number };
}

export interface Variant {
  name: string;
  labels: Record<string, string>;
  rules: ChesslikeRules;
}

export function expandVariants(exp: Experiment): Variant[] {
  let out: Variant[] = [{ name: "", labels: {}, rules: exp.base }];
  for (const axis of exp.axes) {
    out = out.flatMap((v) => axis.values.map((val) => ({
      name: v.name ? `${v.name} | ${axis.name}=${val.label}` : `${axis.name}=${val.label}`,
      labels: { ...v.labels, [axis.name]: val.label },
      rules: val.patch(v.rules),
    })));
  }
  for (const v of out) v.rules = { ...v.rules, name: `${exp.base.name} [${v.name || "base"}]` };
  return out;
}
