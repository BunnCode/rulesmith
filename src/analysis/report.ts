import { deriveSeed, makeRng } from "../core/rng.js";
import type { GameRecord } from "../sim/runner.js";
import { bandStatus, bandTest, flagName, type Brief } from "./brief.js";
import { calibrate, type Calibration } from "./calibration.js";
import { convergenceTest, convergenceVerdict, gradeFinding, toleranceFor, type Grade, type MetricConvergence } from "./evidence.js";
import { analyzeLadder, type LadderResult } from "./ladder.js";
import type { ContentLog } from "../core/content.js";
import { analyzeCards, type CardReport } from "./cards.js";
import { analyzeMeta, gradeMetaFindings, type MetaReport } from "./meta.js";
import { estimate, METRIC_BY_ID, METRICS, type Estimate, type MetricContext, type MetricDef } from "./metrics.js";
import { holm, pGreater, pTwoSided, twoSampleZ } from "./stats.js";

/**
 * Turns the tagged records of a sweep into a report. Pure and deterministic, so the same
 * records always give the same report, and new metrics or a new brief can be applied to
 * old runs (`npm run analyze`).
 *
 * A *condition* is one variant measured one way: self-play at one strength (key = the
 * agent, e.g. "ab2"), or the skill test (key = "ab3>ab2"). Within a sweep:
 *  - brief checks: one-sided tests against the band edge, Holm-corrected across every check;
 *  - baseline differences: two-sided tests vs the same condition on the baseline variant,
 *    Holm-corrected across every comparison;
 *  - confirmations: the same hypotheses re-tested on fresh-seed records (kind "confirm" /
 *    "confirm-skill"), Holm-corrected across every confirmation;
 *  - convergence: per variant and metric, do the two strongest strengths agree (equivalence
 *    test within a tolerance), or differ (Holm across every convergence test)?
 *  - evidence grades (evidence.ts): a confirmed result is a finding (grade C) only if it is
 *    stable across strengths; otherwise it is bot-limited or unsettled (grade D).
 */

/**
 * self / confirm: self-play (fresh seeds for confirm); skill / confirm-skill: strong vs weak;
 * ladder: round robin; luck / confirm-luck: self-play replicates on shared chance seeds;
 * meta / confirm-meta: self-play of two entries (decks…) seated by `lineup` (meta.ts).
 */
export type RecordKind = "self" | "skill" | "ladder" | "luck" | "confirm" | "confirm-skill" | "confirm-luck" | "meta" | "confirm-meta";
export interface TaggedRecord extends GameRecord {
  variant: number;
  kind: RecordKind;
  /** Meta games: the entry (deck…) each seat played. Other games play the variant's own seats (AnalyzeInput.lineups). */
  lineup?: string[];
  /**
   * In memory only, never saved: the game's content log, for holders that drop `moves` (the app
   * server). Card impact otherwise parses it from the moves (cards.ts `contentOf`).
   */
  content?: ContentLog;
}

export interface AnalyzeInput {
  variants: { name: string; labels: Record<string, string> }[];
  baseline: number;
  /** Self-play strengths, in order. */
  agents: string[];
  skill?: { strong: string; weak: string };
  ladder?: { agents: string[] };
  brief: Brief;
  alpha: number;
  records: TaggedRecord[];
  /** What the rulesets simplify (Family.notes), every variant's notes, each once. */
  notes?: string[];
  /** Seeds the ladder and Nash bootstraps. */
  seed: number;
  /** The game family (card impact reads move texts through its `content` parser). Absent in runs before M3b. */
  family?: string;
  /** The meta stage's entries and what an entry is ("deck"), when the experiment has one. */
  meta?: { entries: string[]; noun: string };
  /** Per variant, the entry each seat plays outside the meta stage (families with entries). */
  lineups?: string[][];
}

export interface BriefCheck {
  metric: string;
  flag: string;
  status: "in" | "watch" | "flag";
  side?: "low" | "high";
  edge?: number;
  p?: number;
  pAdj?: number;
}

export interface BaselineDiff {
  metric: string;
  value: number;
  baseline: number;
  diff: number;
  ci: [number, number];
  p: number;
  pAdj: number;
  significant: boolean;
}

export interface ConditionReport {
  key: string;
  kind: "self" | "skill";
  games: number;
  estimates: Record<string, Estimate>;
  checks: BriefCheck[];
  diffs: BaselineDiff[];
  calibration?: Calibration;
  /** How games ended (ending reason -> count). */
  reasons: Record<string, number>;
  /** Self-play: games of the luck stage at this strength (luck metrics come from these). */
  luckGames?: number;
  /** Confirmation run on fresh seeds, when one was played. */
  confirmation?: { games: number; luckGames?: number; estimates: Record<string, Estimate> };
}

export interface VariantReport {
  variant: string;
  labels: Record<string, string>;
  isBaseline: boolean;
  conditions: ConditionReport[];
  /** Agreement of the two strongest self-play strengths, per metric (empty with one strength). */
  convergence: MetricConvergence[];
  ladder?: LadderResult;
}

export interface Finding {
  variant: string;
  condition: string;
  /** meta: from the meta stage (metric matchup | deck | dominance | deckVsBaseline, see meta.ts). */
  kind: "brief" | "baseline" | "meta";
  metric: string;
  /** Meta findings: the matchup ("a vs b") or entry it is about. */
  subject?: string;
  /** e.g. "SEAT-BIAS (high)" or "lengthMean lower than baseline". */
  label: string;
  direction: "low" | "high";
  sweep: { value: number; reference: number; pAdj: number };
  confirmation: { value: number; reference: number; p: number; pAdj: number; games: number } | null;
  status: "confirmed" | "not-confirmed" | "unconfirmed";
  /**
   * For self-play findings measured at several strengths: where the effect was confirmed.
   * "all strengths", "only ab2", or "single strength" when only one was measured.
   */
  scope: string;
  /** The same metric at every self-play strength: value, reference and status there. */
  byStrength?: Record<string, { value: number; reference: number; status: string }>;
  /** Evidence grade (evidence.ts): C = a finding; D = a hypothesis (unconfirmed, bot-limited or unsettled). */
  grade: Grade;
  gradeReason: string;
}

export interface SweepReport {
  brief: Brief;
  alpha: number;
  baseline: string;
  agents: string[];
  variants: VariantReport[];
  findings: Finding[];
  /** What the rulesets simplify (AnalyzeInput.notes). */
  notes?: string[];
  /**
   * Conditions that would need a confirmation run but have none (e.g. confirm disabled).
   * stage "luck": the luck stage at that strength (luck metrics); "meta": the meta stage at
   * that strength; otherwise self-play or skill games.
   */
  pendingConfirmations: PendingConfirmation[];
  /** The meta stage: matchup matrices, Nash equilibria, entry ratings (meta.ts). */
  meta?: MetaReport;
  /** Card impact per entry and strength (cards.ts), for families with a content parser. */
  cards?: CardReport;
}

export interface PendingConfirmation { variant: number; key: string; stage?: "luck" | "meta" }

interface Cond {
  v: number;
  key: string;
  kind: "self" | "skill";
  recs: GameRecord[];
  confirmRecs: GameRecord[];
  /** Self-play conditions: luck stage records at this strength (main and confirmation). */
  luckRecs: GameRecord[];
  confirmLuckRecs: GameRecord[];
  ctx: MetricContext;
  confirmCtx: MetricContext;
  values: Record<string, number[]>;
  confirmValues: Record<string, number[]>;
  report: ConditionReport;
}

const skillKey = (s: { strong: string; weak: string }) => `${s.strong}>${s.weak}`;

function countReasons(rs: GameRecord[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rs) out[r.reason] = (out[r.reason] ?? 0) + 1;
  return out;
}

/** "3 of 100 games stopped by a limit (…)" from a condition's ending reasons; null if none was. */
export function limitLine(reasons: Record<string, number>): string | null {
  const limits = Object.entries(reasons).filter(([k]) => k === "safety-cap" || k === "effect-loop" || k.endsWith("-limit"));
  if (!limits.length) return null;
  const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);
  return `${sum(limits.map(([, n]) => n))} of ${sum(Object.values(reasons))} games stopped by a limit (${limits.map(([k, n]) => `${k} ${n}`).join(", ")})`;
}

const fmtNum = (x: number) => (Math.abs(x) >= 100 ? x.toFixed(0) : Math.abs(x) >= 1 ? x.toFixed(1) : x.toFixed(2));
const fmtValue = (def: MetricDef, x: number) => (def.format === "pct" ? `${(x * 100).toFixed(0)}%` : fmtNum(x));
const fmtGap = (def: MetricDef, x: number) => (def.format === "pct" ? `${+(x * 100).toFixed(1)} points` : fmtNum(x));

/** The condition a metric is reported with: luck metrics belong to the self-play condition of their strength. */
const condKind = (def: MetricDef): "self" | "skill" => (def.source === "skill" ? "skill" : "self");

function metricsFor(kind: "self" | "skill") {
  return METRICS.filter((m) => condKind(m) === kind);
}

function valuesFor(kind: "self" | "skill", recs: GameRecord[], luckRecs: GameRecord[], ctx: MetricContext): Record<string, number[]> {
  return Object.fromEntries(metricsFor(kind).map((m) => {
    const rs = m.source === "luck" ? luckRecs : recs;
    return [m.id, rs.length ? m.values(rs, ctx) : []];
  }));
}

/** Confirmation records a metric of a condition is re-tested on. */
const confirmRecsFor = (c: Cond, def: MetricDef) => (def.source === "luck" ? c.confirmLuckRecs : c.confirmRecs);

export function analyzeSweep(input: AnalyzeInput): SweepReport {
  const { variants, baseline, agents, brief, alpha, records } = input;
  const byVariant = variants.map(() => [] as TaggedRecord[]);
  for (const r of records) byVariant[r.variant]?.push(r);

  // 1. Conditions with estimates.
  const conds: Cond[] = [];
  variants.forEach((_, v) => {
    const recs = byVariant[v];
    const keys: {
      key: string; kind: "self" | "skill"; strong?: string;
      pick: (r: TaggedRecord, confirm: boolean) => boolean;
      pickLuck?: (r: TaggedRecord, confirm: boolean) => boolean;
    }[] = agents.map((a) => ({
      key: a, kind: "self" as const,
      pick: (r: TaggedRecord, confirm: boolean) => r.kind === (confirm ? "confirm" : "self") && r.agents[0] === a,
      pickLuck: (r: TaggedRecord, confirm: boolean) => r.kind === (confirm ? "confirm-luck" : "luck") && r.agents[0] === a,
    }));
    if (input.skill) {
      keys.push({ key: skillKey(input.skill), kind: "skill", strong: input.skill.strong,
        pick: (r, confirm) => r.kind === (confirm ? "confirm-skill" : "skill") });
    }
    for (const k of keys) {
      const main = recs.filter((r) => k.pick(r, false));
      const conf = recs.filter((r) => k.pick(r, true));
      const luck = k.pickLuck ? recs.filter((r) => k.pickLuck!(r, false)) : [];
      const confLuck = k.pickLuck ? recs.filter((r) => k.pickLuck!(r, true)) : [];
      const ctx: MetricContext = k.kind === "self" ? { calibration: calibrate(main) } : { strong: k.strong };
      const confirmCtx: MetricContext = k.kind === "self" ? { calibration: calibrate(conf) } : { strong: k.strong };
      const values = valuesFor(k.kind, main, luck, ctx);
      const report: ConditionReport = {
        key: k.key, kind: k.kind, games: main.length,
        estimates: Object.fromEntries(Object.entries(values).map(([id, xs]) => [id, estimate(METRIC_BY_ID[id], xs)])),
        checks: [], diffs: [],
        calibration: k.kind === "self" ? ctx.calibration : undefined,
        reasons: countReasons(main),
        ...(luck.length ? { luckGames: luck.length } : {}),
      };
      const cv = valuesFor(k.kind, conf, confLuck, confirmCtx);
      if (conf.length || confLuck.length) {
        report.confirmation = {
          games: conf.length,
          ...(confLuck.length ? { luckGames: confLuck.length } : {}),
          estimates: Object.fromEntries(Object.entries(cv).map(([id, xs]) => [id, estimate(METRIC_BY_ID[id], xs)])),
        };
      }
      conds.push({
        v, key: k.key, kind: k.kind, recs: main, confirmRecs: conf, luckRecs: luck, confirmLuckRecs: confLuck,
        ctx, confirmCtx, values, confirmValues: cv, report,
      });
    }
  });
  const condOf = (v: number, key: string) => conds.find((c) => c.v === v && c.key === key);

  // 1b. Convergence: do the two strongest self-play strengths agree on each metric?
  const convergence: MetricConvergence[][] = variants.map(() => []);
  if (agents.length >= 2) {
    const pair: [string, string] = [agents[agents.length - 2], agents[agents.length - 1]];
    variants.forEach((_, v) => {
      const a = condOf(v, pair[0]), b = condOf(v, pair[1]);
      if (!a || !b) return;
      for (const def of metricsFor("self")) {
        if (def.stat === "median") continue;
        const xs = a.values[def.id], ys = b.values[def.id];
        if (xs.length < 2 || ys.length < 2) continue;
        const values: [number, number] = [a.report.estimates[def.id].value, b.report.estimates[def.id].value];
        const tolerance = toleranceFor(def, values[0], values[1], brief.metrics[def.id]?.tolerance);
        convergence[v].push({
          metric: def.id, strengths: pair, values, n: [xs.length, ys.length], tolerance,
          ...convergenceTest(xs, ys, tolerance, alpha), pDifferAdj: 1, verdict: "unresolved",
        });
      }
    });
    const all = convergence.flat();
    const h = holm(all.map((c) => c.pDiffer), alpha);
    all.forEach((c, i) => {
      c.pDifferAdj = h.adjusted[i];
      c.verdict = convergenceVerdict(c, h.reject[i], alpha);
      if (c.verdict !== "unresolved") delete c.gamesNeeded;
    });
  }

  // 2. Brief checks, Holm across all.
  const checkTests: { c: Cond; check: BriefCheck; p: number }[] = [];
  for (const c of conds) {
    for (const [id, band] of Object.entries(brief.metrics)) {
      const def = METRIC_BY_ID[id];
      if (condKind(def) !== c.kind) continue;
      const est = c.report.estimates[id];
      if (!est || est.n === 0) continue;
      const side = bandStatus(est, band);
      const check: BriefCheck = { metric: id, flag: flagName(id, band, side === "low" ? "low" : "high"), status: "in" };
      if (side !== "in") {
        const t = bandTest(def, c.values[id], est, band)!;
        Object.assign(check, { status: "watch", side, edge: t.edge, p: t.p });
        checkTests.push({ c, check, p: t.p });
      }
      c.report.checks.push(check);
    }
  }
  const hc = holm(checkTests.map((t) => t.p), alpha);
  checkTests.forEach((t, i) => {
    t.check.pAdj = hc.adjusted[i];
    if (hc.reject[i]) t.check.status = "flag";
  });

  // 3. Differences from the baseline variant, Holm across all.
  const diffTests: { c: Cond; d: BaselineDiff }[] = [];
  for (const c of conds) {
    if (c.v === baseline) continue;
    const b = condOf(baseline, c.key);
    if (!b) continue;
    for (const def of metricsFor(c.kind)) {
      if (def.stat === "median") continue;
      const xs = c.values[def.id], ys = b.values[def.id];
      if (xs.length < 2 || ys.length < 2) continue;
      const t = twoSampleZ(xs, ys);
      const d: BaselineDiff = {
        metric: def.id, value: c.report.estimates[def.id].value, baseline: b.report.estimates[def.id].value,
        diff: t.diff, ci: [t.diff - 1.96 * t.se, t.diff + 1.96 * t.se], p: pTwoSided(t.z), pAdj: 1, significant: false,
      };
      c.report.diffs.push(d);
      diffTests.push({ c, d });
    }
  }
  const hd = holm(diffTests.map((t) => t.d.p), alpha);
  diffTests.forEach((t, i) => { t.d.pAdj = hd.adjusted[i]; t.d.significant = hd.reject[i]; });

  // 4. Confirmations of every flag and significant difference.
  interface Candidate { finding: Finding; c: Cond; p: number | null }
  const cands: Candidate[] = [];
  const pending = new Map<string, PendingConfirmation>();
  const needConfirm = (v: number, key: string, def: MetricDef) => {
    const luck = def.source === "luck";
    pending.set(`${v}|${key}|${luck ? "luck" : ""}`, { variant: v, key, ...(luck ? { stage: "luck" as const } : {}) });
  };
  for (const { c, check } of checkTests) {
    if (check.status !== "flag") continue;
    const def = METRIC_BY_ID[check.metric];
    let conf: Finding["confirmation"] = null, p: number | null = null;
    const confirmRecs = confirmRecsFor(c, def);
    if (confirmRecs.length) {
      const xs = c.confirmValues[check.metric];
      const est = estimate(def, xs);
      const band = check.side === "high" ? { max: check.edge } : { min: check.edge };
      // Force the same side even if the confirmation estimate is back inside the band.
      const forced = check.side === "high" ? { ...est, value: Math.max(est.value, check.edge! + 1e-12) }
        : { ...est, value: Math.min(est.value, check.edge! - 1e-12) };
      const t = bandTest(def, xs, forced, band);
      p = t ? t.p : 1;
      conf = { value: est.value, reference: check.edge!, p, pAdj: 1, games: confirmRecs.length };
    } else needConfirm(c.v, c.key, def);
    cands.push({
      c, p,
      finding: {
        variant: variants[c.v].name, condition: c.key, kind: "brief", metric: check.metric,
        label: `${check.flag} (${check.side})`, direction: check.side!,
        sweep: { value: c.report.estimates[check.metric].value, reference: check.edge!, pAdj: check.pAdj! },
        confirmation: conf, status: "unconfirmed", scope: "", grade: "D", gradeReason: "",
      },
    });
  }
  for (const { c, d } of diffTests) {
    if (!d.significant) continue;
    const b = condOf(baseline, c.key)!;
    const def = METRIC_BY_ID[d.metric];
    const dir: "low" | "high" = d.diff > 0 ? "high" : "low";
    let conf: Finding["confirmation"] = null, p: number | null = null;
    const cRecs = confirmRecsFor(c, def), bRecs = confirmRecsFor(b, def);
    if (cRecs.length && bRecs.length) {
      const xs = c.confirmValues[d.metric];
      const ys = b.confirmValues[d.metric];
      if (xs.length >= 2 && ys.length >= 2) {
        const t = twoSampleZ(xs, ys);
        p = pGreater(dir === "high" ? t.z : -t.z);
        conf = { value: estimate(def, xs).value, reference: estimate(def, ys).value, p, pAdj: 1, games: cRecs.length };
      } else p = 1;
    } else {
      if (!cRecs.length) needConfirm(c.v, c.key, def);
      if (!bRecs.length) needConfirm(b.v, b.key, def);
    }
    cands.push({
      c, p,
      finding: {
        variant: variants[c.v].name, condition: c.key, kind: "baseline", metric: d.metric,
        label: `${d.metric} ${dir === "high" ? "higher" : "lower"} than baseline`, direction: dir,
        sweep: { value: d.value, reference: d.baseline, pAdj: d.pAdj },
        confirmation: conf, status: "unconfirmed", scope: "", grade: "D", gradeReason: "",
      },
    });
  }
  // The meta stage's flags and differences (meta.ts) join the same confirmation family.
  const meta = input.meta && input.meta.entries.length >= 2
    ? analyzeMeta({ ...input.meta, variants, baseline, agents, brief, alpha, records, seed: input.seed })
    : null;
  for (const p of meta?.pending ?? []) pending.set(`${p.variant}|${p.key}|meta`, p);
  const tested = [...cands, ...(meta?.candidates ?? [])].filter((x) => x.p !== null);
  const hconf = holm(tested.map((x) => x.p!), alpha);
  tested.forEach((x, i) => {
    x.finding.confirmation!.pAdj = hconf.adjusted[i];
    x.finding.status = hconf.reject[i] ? "confirmed" : "not-confirmed";
  });
  if (meta) gradeMetaFindings(meta.candidates, agents);

  // 5. Scope across strengths (metrics as a function of skill).
  const confirmedAtOf = (v: number, f: Finding) => agents.filter((a) => cands.some((o) => o.finding.status === "confirmed" && o.c.v === v &&
    o.finding.condition === a && o.finding.kind === f.kind && o.finding.metric === f.metric && o.finding.direction === f.direction));
  for (const { finding: f, c } of cands) {
    if (c.kind !== "self") { f.scope = "n/a"; continue; }
    if (agents.length === 1) { f.scope = `single strength (${agents[0]})`; }
    const confirmedAt = confirmedAtOf(c.v, f);
    if (agents.length > 1) {
      f.scope = confirmedAt.length === agents.length ? "all strengths"
        : confirmedAt.length ? `only ${confirmedAt.join(", ")}` : "none";
    }
    f.byStrength = Object.fromEntries(agents.map((a) => {
      const o = condOf(c.v, a);
      const est = o?.report.estimates[f.metric];
      if (f.kind === "brief") {
        const chk = o?.report.checks.find((x) => x.metric === f.metric);
        return [a, { value: est?.value ?? NaN, reference: f.sweep.reference, status: chk ? (chk.status === "in" ? "in band" : `${chk.status} ${chk.side}`) : "-" }];
      }
      const d = o?.report.diffs.find((x) => x.metric === f.metric);
      const status = !d ? "-" : d.significant ? `significant ${d.diff > 0 ? "higher" : "lower"}` : "no significant difference";
      return [a, { value: est?.value ?? NaN, reference: d?.baseline ?? NaN, status }];
    }));
  }

  // 6. Evidence grades.
  for (const { finding: f, c } of cands) {
    const def = METRIC_BY_ID[f.metric];
    const conv = (v: number) => convergence[v].find((x) => x.metric === f.metric);
    const g = gradeFinding({
      status: f.status, kind: def.kind, skillTest: c.kind === "skill", strengths: agents,
      confirmedAt: c.kind === "self" ? confirmedAtOf(c.v, f) : [],
      convergence: f.kind === "baseline" ? [conv(c.v), conv(baseline)] : [conv(c.v)],
      fmt: (x) => fmtValue(def, x), fmtGap: (x) => fmtGap(def, x),
    });
    f.grade = g.grade;
    f.gradeReason = g.reason;
  }

  // 7. Ladders.
  const ladderRng = makeRng(deriveSeed(input.seed, 77));
  const variantReports: VariantReport[] = variants.map((v, vi) => {
    const lrecs = byVariant[vi].filter((r) => r.kind === "ladder");
    return {
      variant: v.name, labels: v.labels, isBaseline: vi === baseline,
      conditions: conds.filter((c) => c.v === vi).map((c) => c.report),
      convergence: convergence[vi],
      ladder: input.ladder && lrecs.length ? analyzeLadder(input.ladder.agents, lrecs, ladderRng) : undefined,
    };
  });

  // 8. Card impact (families that can read cards from move texts).
  const cards = input.family ? analyzeCards({ family: input.family, variants, agents, lineups: input.lineups, records, alpha }) : null;

  const order = { confirmed: 0, "not-confirmed": 1, unconfirmed: 2 };
  const byGrade = (f: Finding) => (f.status === "confirmed" ? (f.grade === "D" ? 1 : 0) : 0);
  return {
    brief, alpha, baseline: variants[baseline]?.name ?? "", agents,
    variants: variantReports,
    findings: [...cands, ...(meta?.candidates ?? [])].map((x) => x.finding)
      .sort((a, b) => order[a.status] - order[b.status] || byGrade(a) - byGrade(b)),
    pendingConfirmations: [...pending.values()],
    ...(input.notes?.length ? { notes: input.notes } : {}),
    ...(meta ? { meta: meta.report } : {}),
    ...(cards ? { cards } : {}),
  };
}
