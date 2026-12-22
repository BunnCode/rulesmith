import { z } from "zod";
import { METRIC_BY_ID, METRICS, type Estimate, type MetricDef } from "./metrics.js";
import { mean, pGreater, variance } from "./stats.js";

/**
 * A design brief: the target band for each metric. The same object drives red flags,
 * search objectives (M4) and dashboard colours, so "what a good game looks like" is
 * written down once, by the designer, instead of hard-coded thresholds.
 *
 * A metric outside its band is a *flag* only when a one-sided test against the band
 * edge is significant after Holm correction across every check in the run; otherwise it
 * is "watch" (point estimate outside, evidence weak). Flags then need a confirmation run
 * on fresh seeds before they count as findings.
 */
export const BandSchema = z.strictObject({
  min: z.number().optional().describe("Lowest acceptable value"),
  max: z.number().optional().describe("Highest acceptable value"),
  flag: z.string().regex(/^[A-Z0-9-]+$/).optional().describe("Flag name shown when the metric is outside the band"),
  tolerance: z.number().positive().optional()
    .describe("Largest gap between the two strongest self-play strengths that still counts as converged (default: 0.05 for shares, 10% of the value for counts)"),
  note: z.string().optional(),
}).refine((b) => b.min !== undefined || b.max !== undefined, "a band needs min, max or both")
  .refine((b) => b.min === undefined || b.max === undefined || b.min <= b.max, "min must be <= max");

export const BriefSchema = z.strictObject({
  $schema: z.string().optional(),
  name: z.string().regex(/^[\w.-]+$/),
  description: z.string().default(""),
  /** Metric id -> target band. Ids are those in src/analysis/metrics.ts. */
  metrics: z.record(z.string(), BandSchema).superRefine((m, ctx) => {
    for (const id of Object.keys(m)) {
      if (!METRIC_BY_ID[id]) {
        ctx.addIssue({ code: "custom", path: [id], message: `unknown metric; have ${METRICS.map((x) => x.id).join(", ")}` });
      }
    }
  }),
  /** Bands for the meta stage (experiments with `meta`). */
  meta: z.strictObject({
    matchup: BandSchema.optional()
      .describe("Every matchup: each entry's score against each other one. Both sides are held to the band, so the favoured side is tested against min(max, 1 − min); flag default LOPSIDED-MATCHUP"),
    deck: BandSchema.optional()
      .describe("Each entry's mean score against the field (every other entry, equally weighted); flags default OVERPOWERED-DECK / UNDERPOWERED-DECK"),
  }).optional().describe("Meta stage bands (decks, factions…). An entry that beats every other one is always flagged (DOMINANT-DECK)"),
});
export type Brief = z.output<typeof BriefSchema>;
export type Band = z.output<typeof BandSchema>;

/**
 * The default brief: generic sanity bands that reproduce the M0 red flags. It is a
 * starting point; write your own in briefs/<name>.json and reference it from an experiment.
 */
export const DEFAULT_BRIEF: Brief = {
  name: "default",
  description: "Generic sanity bands (the M0 red-flag thresholds plus a seat-balance band).",
  metrics: {
    firstPlayerShare: { min: 0.45, max: 0.55, flag: "SEAT-BIAS" },
    drawRate: { max: 0.4, flag: "DRAWISH" },
    lengthMedian: { min: 20, flag: "SHORT" },
    branchingMean: { min: 6, flag: "CRAMPED" },
    mopUpFraction: { max: 0.4, flag: "LONG-MOP-UP" },
    skill: { min: 0.7, flag: "LOW-SKILL-GRADIENT" },
  },
  meta: {
    matchup: { min: 0.3, max: 0.7, flag: "LOPSIDED-MATCHUP" },
    deck: { min: 0.4, max: 0.6 },
  },
};

export function parseBrief(json: unknown): Brief {
  const r = BriefSchema.safeParse(json);
  if (!r.success) {
    const issues = r.error.issues.map((i) => `  ${i.path.join(".") || "(root)"}: ${i.message}`).join("\n");
    throw new Error(`Invalid brief:\n${issues}`);
  }
  return r.data;
}

export const flagName = (metric: string, band: Band, side: "low" | "high") =>
  band.flag ?? `${metric}-${side === "low" ? "LOW" : "HIGH"}`.toUpperCase();

export interface BandTest {
  metric: string;
  side: "low" | "high";
  /** The edge being tested. */
  edge: number;
  /** One-sided p-value for "the true value is beyond the edge". */
  p: number;
}

/**
 * One-sided test of "metric is beyond the band edge" for a metric whose point estimate
 * is outside the band. Proportions: score test against the edge. Means: z test.
 * Medians: sign test (share of games beyond the edge vs ½).
 */
export function bandTest(def: MetricDef, values: number[], est: Estimate, band: Band): BandTest | null {
  const n = values.length;
  if (n === 0) return null;
  let side: "low" | "high";
  let edge: number;
  if (band.max !== undefined && est.value > band.max) { side = "high"; edge = band.max; }
  else if (band.min !== undefined && est.value < band.min) { side = "low"; edge = band.min; }
  else return null;
  const dir = side === "high" ? 1 : -1;
  let z: number;
  if (def.stat === "proportion") {
    const p0 = Math.min(1 - 1e-9, Math.max(1e-9, edge));
    z = (dir * (mean(values) - p0)) / Math.sqrt((p0 * (1 - p0)) / n);
  } else if (def.stat === "mean") {
    const se = Math.sqrt(variance(values) / n);
    z = se > 0 ? (dir * (mean(values) - edge)) / se : Infinity;
  } else {
    const beyond = values.filter((v) => dir * (v - edge) > 0).length;
    z = (beyond - n / 2) / (Math.sqrt(n) / 2);
  }
  return { metric: def.id, side, edge, p: pGreater(z) };
}

/** Where an estimate sits relative to its band, ignoring significance. */
export function bandStatus(est: Estimate, band: Band): "in" | "low" | "high" {
  if (band.min !== undefined && est.value < band.min) return "low";
  if (band.max !== undefined && est.value > band.max) return "high";
  return "in";
}
