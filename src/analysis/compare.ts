import { METRIC_BY_ID, type Estimate } from "./metrics.js";
import type { SweepReport } from "./report.js";
import { holm, pTwoSided } from "./stats.js";

/**
 * Compare two saved sweep reports (e.g. a run before and after a rules change, or a
 * refactor against a baseline), variant by variant and condition by condition, on every
 * metric both reports estimated. Works from the reports alone (no records needed), so
 * baselines/ files compare too:
 *  - proportions: pooled two-proportion z-test on the counts (value × n);
 *  - means and medians: z-test on the difference, with each standard error taken from the
 *    estimate's 95% CI half-width (approximate for medians).
 * Holm correction runs across every test in the comparison.
 */

export interface CompareRow {
  variant: string;
  /** Condition: self-play strength, or "strong>weak" for skill. */
  key: string;
  metric: string;
  a: Estimate;
  b: Estimate;
  diff: number;
  p: number;
  pAdj: number;
  significant: boolean;
}

export interface Comparison {
  alpha: number;
  rows: CompareRow[];
  /** Variants (by name) found in only one of the two reports. */
  onlyA: string[];
  onlyB: string[];
  tests: number;
  differing: number;
}

const Z95 = 1.959964;
const finite = (e?: Estimate): e is Estimate => !!e && Number.isFinite(e.value) && e.n > 0;

/** Two-sided p-value for the difference of two estimates (see the module comment). */
export function estimateDiffP(stat: string, a: Estimate, b: Estimate): number {
  if (stat === "proportion") {
    const x1 = Math.round(a.value * a.n), x2 = Math.round(b.value * b.n);
    const p = (x1 + x2) / (a.n + b.n);
    const se = Math.sqrt(p * (1 - p) * (1 / a.n + 1 / b.n));
    return se === 0 ? (a.value === b.value ? 1 : 0) : pTwoSided((a.value - b.value) / se);
  }
  const se = (e: Estimate) => (Number.isFinite(e.ci[0]) && Number.isFinite(e.ci[1]) ? (e.ci[1] - e.ci[0]) / (2 * Z95) : NaN);
  const s = Math.hypot(se(a), se(b));
  if (!Number.isFinite(s)) return NaN;
  return s === 0 ? (a.value === b.value ? 1 : 0) : pTwoSided((a.value - b.value) / s);
}

export function compareReports(a: SweepReport, b: SweepReport, alpha = 0.05): Comparison {
  const byName = new Map(b.variants.map((v) => [v.variant, v]));
  const aNames = new Set(a.variants.map((v) => v.variant));
  const rows: Omit<CompareRow, "pAdj" | "significant">[] = [];
  for (const va of a.variants) {
    const vb = byName.get(va.variant);
    if (!vb) continue;
    for (const ca of va.conditions) {
      const cb = vb.conditions.find((c) => c.key === ca.key && c.kind === ca.kind);
      if (!cb) continue;
      for (const [metric, ea] of Object.entries(ca.estimates)) {
        const eb = cb.estimates[metric];
        const def = METRIC_BY_ID[metric];
        if (!def || !finite(ea) || !finite(eb)) continue;
        const p = estimateDiffP(def.stat, ea, eb);
        if (!Number.isFinite(p)) continue;
        rows.push({ variant: va.variant, key: ca.key, metric, a: ea, b: eb, diff: ea.value - eb.value, p });
      }
    }
  }
  const h = holm(rows.map((r) => r.p), alpha);
  const out = rows.map((r, i) => ({ ...r, pAdj: h.adjusted[i], significant: h.reject[i] }));
  return {
    alpha, rows: out,
    onlyA: a.variants.filter((v) => !byName.has(v.variant)).map((v) => v.variant),
    onlyB: b.variants.filter((v) => !aNames.has(v.variant)).map((v) => v.variant),
    tests: out.length, differing: out.filter((r) => r.significant).length,
  };
}
