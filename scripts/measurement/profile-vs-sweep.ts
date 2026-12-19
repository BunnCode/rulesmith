// Rule-profile predictions against what a sweep measured (docs/measurement-strategy.md §8), for
// every variant of a saved run of any family with a profile: the run's main games, as the report
// shows them (pass "confirm" to use the confirmation games instead, where the sweep played them).
// A stand-in for phase C's prediction-vs-measurement in the report.
// Run: npx tsx scripts/measurement/profile-vs-sweep.ts results/<run>.json [samples] [confirm]
import { analyzeSweep } from "../../src/analysis/report.js";
import { getMetric, type Estimate } from "../../src/analysis/metrics.js";
import { analyzeInput } from "../../src/experiments/driver.js";
import { getFamily } from "../../src/games/registry.js";
import { loadRun, readRecords } from "../../src/node/runs.js";

const [file, samples, which] = process.argv.slice(2);
if (!file) throw new Error("usage: profile-vs-sweep.ts <results/run.json> [samples]");
const run = loadRun(file);
const family = getFamily(run.exp.family);
if (!family.profile) throw new Error(`the ${run.exp.family} family has no rule profile`);
const report = analyzeSweep(analyzeInput(run.exp, run.variants, run.brief, readRecords(file), run.seed));

type Bound = "atLeast" | "atMost" | undefined;
const rows = new Map<string, { variant: string; predicted: number; bound: Bound; method: string; measured: { key: string; e: Estimate }[] }[]>();
for (const [i, v] of run.variants.entries()) {
  const prof = family.profile(v.rules, { samples: samples && samples !== "-" ? Number(samples) : undefined });
  for (const s of prof.sections) for (const p of s.predictions ?? []) {
    const def = getMetric(p.metric);
    const conds = report.variants[i].conditions.filter((c) => c.kind === def.source);
    const measured = conds.map((c) => ({ key: c.key, e: which === "confirm" ? c.confirmation?.estimates[p.metric] : c.estimates[p.metric] }))
      .filter((m): m is { key: string; e: Estimate } => !!m.e);
    if (!rows.has(p.metric)) rows.set(p.metric, []);
    rows.get(p.metric)!.push({ variant: v.name, predicted: p.value, bound: p.bound, method: s.method, measured });
  }
}

for (const [metric, list] of rows) {
  const def = getMetric(metric);
  const f = (x: number) => (def.format === "pct" ? `${(100 * x).toFixed(1)}%` : x.toFixed(1));
  const keys = [...new Set(list.flatMap((r) => r.measured.map((m) => m.key)))];
  console.log(`\n${metric} (${def.description})`);
  const w = Math.max(8, ...list.map((r) => r.variant.length)) + 2;
  console.log("  " + "variant".padEnd(w) + "predicted".padEnd(18) + keys.map((k) => k.padEnd(30)).join(""));
  const inside = new Map<string, number>(), err = new Map<string, number[]>();
  for (const r of list) {
    const cells = keys.map((k) => {
      const m = r.measured.find((x) => x.key === k);
      if (!m) return "-".padEnd(30);
      // A bound is contradicted only when the whole CI lies on the wrong side of it.
      const ok = r.bound === "atLeast" ? m.e.ci[1] >= r.predicted : r.bound === "atMost" ? m.e.ci[0] <= r.predicted
        : m.e.ci[0] <= r.predicted && r.predicted <= m.e.ci[1];
      if (ok) inside.set(k, (inside.get(k) ?? 0) + 1);
      const gap = r.bound === "atLeast" ? Math.max(0, r.predicted - m.e.value) : r.bound === "atMost" ? Math.max(0, m.e.value - r.predicted) : Math.abs(m.e.value - r.predicted);
      err.set(k, [...(err.get(k) ?? []), gap]);
      return `${f(m.e.value)} [${f(m.e.ci[0])}-${f(m.e.ci[1])}]${ok ? "" : " ×"}`.padEnd(30);
    });
    const sign = r.bound === "atLeast" ? "≥ " : r.bound === "atMost" ? "≤ " : "";
    console.log("  " + r.variant.padEnd(w) + `${sign}${f(r.predicted)} (${r.method})`.padEnd(18) + cells.join(""));
  }
  console.log("  " + "consistent (95% CI)".padEnd(w + 18) + keys.map((k) => {
    const e = err.get(k) ?? [];
    return `${inside.get(k) ?? 0}/${e.length}, mean |error| ${f(e.reduce((a, b) => a + b, 0) / Math.max(1, e.length))}`.padEnd(30);
  }).join(""));
}
