import { deriveSeed, makeRng } from "../core/rng.js";
import type { Band, Brief } from "./brief.js";
import { convergenceTest, convergenceVerdict, gradeFinding, type MetricConvergence } from "./evidence.js";
import { entropy, maxEntNash, mixScores } from "./nash.js";
import type { BaselineDiff, Finding, PendingConfirmation, TaggedRecord } from "./report.js";
import { holm, mean, meanCI, pGreater, pTwoSided, quantile, variance } from "./stats.js";

/**
 * The meta stage (M3b): matchups between the entries (decks…) of one ruleset, played as
 * seat-swapped duplicates at every self-play strength (each pair plays both seatings of a
 * seed, so the seat advantage cancels within the seed).
 *
 * Per variant and strength:
 *  - matchup matrix: entry a's mean score against b (per seed, the mean of both seatings),
 *    with a CI over seeds and the seat split;
 *  - field score: each entry's mean score against every other entry, equally weighted; per
 *    seed, so the CI accounts for an entry's draws being shared across its pairs;
 *  - the meta: the maximum-entropy Nash equilibrium of the matrix (nash.ts), each entry's
 *    weight and rating (its score against the Nash mix), and diversity = exp(entropy), the
 *    effective number of entries. A bootstrap over seeds (every pair resampled together, as
 *    they share seeds) gives intervals and how often each entry is in the equilibrium;
 *  - checks against the brief's meta bands (lopsided matchups, entries over or under the
 *    field band) and dominance (an entry that beats every other one: the meta collapses to
 *    it), Holm-corrected across every meta check of the run;
 *  - differences from the baseline variant (ban tests): each entry's field score, paired by
 *    seed, Holm-corrected across every meta difference;
 *  - convergence: do the two strongest strengths agree on each matchup and field score?
 * Flags and differences are re-tested on fresh seeds (records of kind confirm-meta), like
 * every other finding; report.ts runs one Holm correction across all confirmations.
 */

/** Bootstrap replicates of the Nash equilibrium per condition. */
export const META_BOOTSTRAP = 200;
/** Weight from which an entry counts as part of a (bootstrap) equilibrium. */
export const SUPPORT_MIN = 0.005;
/** Default convergence tolerance for matchup and field scores (5 points). */
const DEFAULT_TOLERANCE = 0.05;

export interface MetaCheck {
  status: "in" | "watch" | "flag";
  flag: string;
  side?: "low" | "high";
  edge?: number;
  p?: number;
  pAdj?: number;
}

/** One matchup, entries a < b (indices into the entries). */
export interface MetaPair {
  a: number;
  b: number;
  /** a's mean score against b: per seed the mean of both seatings, averaged over seeds. */
  value: number;
  ci: [number, number];
  /** Seeds with both seatings played. */
  n: number;
  /** a's mean score when seated first, and when seated second (b's are 1 minus the other). */
  aFirst: number;
  aSecond: number;
  /** Brief check: side "high" = a above the band, "low" = b above it. */
  check?: MetaCheck;
}

export interface MetaDeck {
  entry: string;
  /** Mean score against the other entries, each weighing the same (seeds with every pair of the entry played). */
  field: number;
  ci: [number, number];
  /** Seeds the field score is defined on. */
  n: number;
  /** Games against other entries. */
  games: number;
  /** Mean score when seated first and when seated second, against any other entry. */
  first: number;
  second: number;
  check?: MetaCheck;
  /** Beats every other entry (only tested when its point estimates do). */
  dominance?: MetaCheck;
  /** Weight in the maximum-entropy Nash equilibrium (the meta), bootstrap interval. */
  weight?: number;
  weightCi?: [number, number];
  /** Share of bootstrap equilibria the entry is part of (weight ≥ 0.5%). */
  support?: number;
  /** Score against the Nash mix: ½ for entries in the meta, below for the others. */
  rating?: number;
  ratingCi?: [number, number];
  /** Mirror games (meta.mirrors): the first seat's mean result. */
  mirror?: { value: number; ci: [number, number]; games: number };
  /** Field score against the same entry in the baseline variant, paired by seed. */
  diff?: BaselineDiff;
}

export interface MetaNash {
  /** exp(entropy) of the equilibrium: the effective number of entries in the meta. */
  diversity: number;
  diversityCi?: [number, number];
  /** Bootstrap replicates (0: none) and the seeds they resampled (those with every pair played). */
  bootstrap: number;
  seeds: number;
}

export interface MetaCondition {
  /** The self-play strength. */
  agent: string;
  games: number;
  /** matrix[i][j]: entry i's score against j (½ on the diagonal, NaN/null where unplayed). */
  matrix: number[][];
  pairs: MetaPair[];
  decks: MetaDeck[];
  /** Missing until every pair has games. */
  nash?: MetaNash;
  /** The first seat's mean result over all meta games (mirrors included). */
  firstSeat: { value: number; ci: [number, number]; games: number };
  /** The same on the confirmation records (fresh seeds), when there are any. */
  confirmation?: Omit<MetaCondition, "confirmation">;
}

/** Convergence of one matchup ("a vs b") or one entry's field score between the two strongest strengths. */
export interface MetaConvergence extends MetricConvergence {
  subject: string;
}

export interface MetaVariant {
  variant: string;
  labels: Record<string, string>;
  isBaseline: boolean;
  conditions: MetaCondition[];
  convergence: MetaConvergence[];
}

export interface MetaReport {
  /** What an entry is ("deck"). */
  noun: string;
  entries: string[];
  bands: { matchup?: Band; deck?: Band };
  variants: MetaVariant[];
}

export interface MetaInput {
  entries: string[];
  noun: string;
  variants: { name: string; labels: Record<string, string> }[];
  baseline: number;
  agents: string[];
  brief: Brief;
  alpha: number;
  records: TaggedRecord[];
  seed: number;
}

/** A meta flag or baseline difference on its way to being a finding. */
export interface MetaCandidate {
  v: number;
  agent: string;
  finding: Finding;
  /** One-sided p of the confirmation test; null without confirmation records. */
  p: number | null;
  /** The convergence the grade depends on. */
  convergence: (MetaConvergence | undefined)[];
}

export interface MetaAnalysis {
  report: MetaReport;
  candidates: MetaCandidate[];
  pending: PendingConfirmation[];
}

/** Per-seed values of one pair (a < b): seeds sorted, a's result seated first / second, and their mean. */
interface PairSeeds { seeds: number[]; firsts: number[]; seconds: number[]; xs: number[] }

interface Stats {
  pairs: PairSeeds[][];
  /** Per entry: field score per seed (seeds with every pair of the entry played). */
  field: { seeds: number[]; values: number[] }[];
  report: Omit<MetaCondition, "confirmation">;
}

interface MCond {
  v: number;
  agent: string;
  main: Stats;
  confirm: Stats | null;
  report: MetaCondition;
}

const clampCI = ([lo, hi]: [number, number]): [number, number] => [Math.max(0, lo), Math.min(1, hi)];
const ciOf = (xs: number[]): [number, number] => (xs.length >= 2 ? clampCI(meanCI(xs)) : [NaN, NaN]);
const pct = (x: number) => `${(x * 100).toFixed(0)}%`;
const points = (x: number) => `${+(x * 100).toFixed(1)} points`;

/** One-sided p for "the mean of xs is above edge" (normal approximation over seeds). */
function pAbove(xs: number[], edge: number): number {
  if (xs.length < 2) return 1;
  const m = mean(xs), se = Math.sqrt(variance(xs) / xs.length);
  if (!(se > 0)) return m > edge ? 0 : 1;
  return pGreater((m - edge) / se);
}
const pBelow = (xs: number[], edge: number) => pAbove(xs.map((x) => -x), -edge);

/** The edge a matchup's favoured side is tested against: the band is applied to both sides' scores. */
export const matchupEdge = (band: Band) => Math.min(band.max ?? 1, 1 - (band.min ?? 0));

/** Per-seed values of entry i against j (any order), oriented for i. */
function rowValues(s: Stats, i: number, j: number): number[] {
  return i < j ? s.pairs[i][j].xs : s.pairs[j][i].xs.map((x) => 1 - x);
}

/** Paired difference of per-seed values (seeds in both): x − y. */
function pairedDiff(x: { seeds: number[]; values: number[] }, y: { seeds: number[]; values: number[] }) {
  const ym = new Map(y.seeds.map((s, k) => [s, y.values[k]]));
  const xs: number[] = [], ys: number[] = [];
  x.seeds.forEach((s, k) => {
    const v = ym.get(s);
    if (v !== undefined) { xs.push(x.values[k]); ys.push(v); }
  });
  if (xs.length < 2) return null;
  const d = xs.map((v, k) => v - ys[k]);
  const diff = mean(d);
  const se = Math.sqrt(variance(d) / d.length);
  const z = se > 0 ? diff / se : diff === 0 ? 0 : Math.sign(diff) * Infinity;
  return { value: mean(xs), baseline: mean(ys), diff, se, z, n: d.length };
}

function conditionStats(recs: TaggedRecord[], entries: string[], agent: string, bootstrap: number, bootSeed: number | null): Stats {
  const m = entries.length;
  const index = new Map(entries.map((e, i) => [e, i]));
  const raw = Array.from({ length: m }, () => Array.from({ length: m }, () => new Map<number, (number | undefined)[]>()));
  const mirrors = Array.from({ length: m }, () => [] as number[]);
  const seat = Array.from({ length: m }, () => ({ first: [] as number[], second: [] as number[] }));
  const firstSeat: number[] = [];
  for (const r of recs) {
    const x = r.lineup ? index.get(r.lineup[0]) : undefined;
    const y = r.lineup ? index.get(r.lineup[1]) : undefined;
    if (x === undefined || y === undefined || r.results.length !== 2) continue;
    firstSeat.push(r.results[0]);
    if (x === y) { mirrors[x].push(r.results[0]); continue; }
    seat[x].first.push(r.results[0]);
    seat[y].second.push(r.results[1]);
    // a = the lower index; slot = the seat a sat in (0 = first), so a's result is results[slot].
    const [a, b, slot] = x < y ? [x, y, 0] : [y, x, 1];
    const e = raw[a][b].get(r.seed) ?? [undefined, undefined];
    e[slot] = r.results[slot];
    raw[a][b].set(r.seed, e);
  }

  const pairs: PairSeeds[][] = Array.from({ length: m }, () => []);
  const pairList: MetaPair[] = [];
  for (let a = 0; a < m; a++) {
    for (let b = a + 1; b < m; b++) {
      const done = [...raw[a][b]].filter(([, e]) => e[0] !== undefined && e[1] !== undefined).sort((p, q) => p[0] - q[0]);
      const ps: PairSeeds = {
        seeds: done.map(([s]) => s),
        firsts: done.map(([, e]) => e[0]!),
        seconds: done.map(([, e]) => e[1]!),
        xs: done.map(([, e]) => (e[0]! + e[1]!) / 2),
      };
      pairs[a][b] = ps;
      if (ps.xs.length) {
        pairList.push({ a, b, value: mean(ps.xs), ci: ciOf(ps.xs), n: ps.xs.length, aFirst: mean(ps.firsts), aSecond: mean(ps.seconds) });
      }
    }
  }
  const matrix = Array.from({ length: m }, (_, i) => Array.from({ length: m }, (_, j) => (i === j ? 0.5 : NaN)));
  for (const p of pairList) { matrix[p.a][p.b] = p.value; matrix[p.b][p.a] = 1 - p.value; }

  const field = entries.map((_, i) => {
    const acc = new Map<number, { sum: number; count: number }>();
    for (let j = 0; j < m; j++) {
      if (j === i) continue;
      const ps = i < j ? pairs[i][j] : pairs[j][i];
      ps.seeds.forEach((s, k) => {
        const v = i < j ? ps.xs[k] : 1 - ps.xs[k];
        const e = acc.get(s);
        if (e) { e.sum += v; e.count++; } else acc.set(s, { sum: v, count: 1 });
      });
    }
    const seeds = [...acc].filter(([, e]) => e.count === m - 1).map(([s]) => s).sort((p, q) => p - q);
    return { seeds, values: seeds.map((s) => acc.get(s)!.sum / (m - 1)) };
  });

  const decks: MetaDeck[] = entries.map((entry, i) => ({
    entry,
    field: field[i].values.length ? mean(field[i].values) : NaN,
    ci: ciOf(field[i].values),
    n: field[i].values.length,
    games: seat[i].first.length + seat[i].second.length,
    first: mean(seat[i].first),
    second: mean(seat[i].second),
    ...(mirrors[i].length ? { mirror: { value: mean(mirrors[i]), ci: ciOf(mirrors[i]), games: mirrors[i].length } } : {}),
  }));

  let nash: MetaNash | undefined;
  if (m >= 2 && pairList.length === (m * (m - 1)) / 2) {
    const p = maxEntNash(matrix.map((row) => row.map((x) => x - 0.5)));
    const ratings = mixScores(matrix, p);
    decks.forEach((d, i) => { d.weight = p[i]; d.rating = ratings[i]; });
    nash = { diversity: Math.exp(entropy(p)), bootstrap: 0, seeds: 0 };
    const bs = bootstrap > 0 && bootSeed !== null ? bootstrapNash(pairs, m, bootstrap, bootSeed) : null;
    if (bs) {
      const col = (rows: number[][], i: number) => rows.map((r) => r[i]).sort((x, y) => x - y);
      const ci = (sorted: number[]): [number, number] => [quantile(sorted, 0.025), quantile(sorted, 0.975)];
      decks.forEach((d, i) => {
        d.weightCi = ci(col(bs.weights, i));
        d.ratingCi = ci(col(bs.ratings, i));
        d.support = bs.weights.filter((w) => w[i] >= SUPPORT_MIN).length / bs.weights.length;
      });
      nash.diversityCi = ci([...bs.diversity].sort((x, y) => x - y));
      nash.bootstrap = bs.weights.length;
      nash.seeds = bs.seeds;
    }
  }

  return {
    pairs, field,
    report: {
      agent, games: firstSeat.length, matrix, pairs: pairList, decks, ...(nash ? { nash } : {}),
      firstSeat: { value: mean(firstSeat), ci: ciOf(firstSeat), games: firstSeat.length },
    },
  };
}

type Bootstrap = { seeds: number; weights: number[][]; ratings: number[][]; diversity: number[] };
/**
 * Bootstraps by their exact inputs (the per-seed values and the rng seed): the app server
 * re-analyses a growing run every few seconds, and a condition whose games are all in gives
 * the same bootstrap each time. Bounded; oldest entries go first.
 */
const bootstrapMemo = new Map<string, Bootstrap | null>();
const MEMO_MAX = 64;

/** Nash equilibria of matrices resampled over seeds (every pair together: they share seeds). */
function bootstrapNash(pairs: PairSeeds[][], m: number, B: number, rngSeed: number): Bootstrap | null {
  const list: [number, number][] = [];
  for (let a = 0; a < m; a++) for (let b = a + 1; b < m; b++) list.push([a, b]);
  const count = new Map<number, number>();
  for (const [a, b] of list) for (const s of pairs[a][b].seeds) count.set(s, (count.get(s) ?? 0) + 1);
  const seeds = [...count].filter(([, c]) => c === list.length).map(([s]) => s).sort((x, y) => x - y);
  const K = seeds.length;
  if (K < 10) return null;
  const pos = new Map(seeds.map((s, k) => [s, k]));
  const X = list.map(([a, b]) => {
    const row = new Float64Array(K);
    pairs[a][b].seeds.forEach((s, t) => { const k = pos.get(s); if (k !== undefined) row[k] = pairs[a][b].xs[t]; });
    return row;
  });
  const key = `${rngSeed}|${m}|${B}|${K}|${X.map((row) => row.join(",")).join(";")}`;
  const hit = bootstrapMemo.get(key);
  if (hit !== undefined) return hit;
  const rng = makeRng(rngSeed);
  const idx = new Int32Array(K);
  const weights: number[][] = [], ratings: number[][] = [], diversity: number[] = [];
  for (let r = 0; r < B; r++) {
    for (let k = 0; k < K; k++) idx[k] = Math.floor(rng() * K);
    const M = Array.from({ length: m }, (_, i) => Array.from({ length: m }, (_, j): number => (i === j ? 0.5 : 0)));
    list.forEach(([a, b], pi) => {
      let s = 0;
      for (let k = 0; k < K; k++) s += X[pi][idx[k]];
      M[a][b] = s / K;
      M[b][a] = 1 - s / K;
    });
    const p = maxEntNash(M.map((row) => row.map((x) => x - 0.5)));
    weights.push(p);
    ratings.push(mixScores(M, p));
    diversity.push(Math.exp(entropy(p)));
  }
  const out = { seeds: K, weights, ratings, diversity };
  if (bootstrapMemo.size >= MEMO_MAX) bootstrapMemo.delete(bootstrapMemo.keys().next().value!);
  bootstrapMemo.set(key, out);
  return out;
}

export function analyzeMeta(input: MetaInput): MetaAnalysis {
  const { entries, variants, baseline, agents, brief, alpha } = input;
  const m = entries.length;
  const bands = { matchup: brief.meta?.matchup, deck: brief.meta?.deck };
  const NOUN = input.noun.toUpperCase().replace(/[^A-Z0-9]+/g, "-");
  const pairName = (a: number, b: number) => `${entries[a]} vs ${entries[b]}`;
  const deckFlag = (side: "low" | "high") => bands.deck?.flag ?? (side === "low" ? `UNDERPOWERED-${NOUN}` : `OVERPOWERED-${NOUN}`);
  const dominantFlag = `DOMINANT-${NOUN}`;

  // 1. Conditions: (variant, strength), main and confirmation records.
  const groups = new Map<string, TaggedRecord[]>();
  for (const r of input.records) {
    if (r.kind !== "meta" && r.kind !== "confirm-meta") continue;
    const k = `${r.variant}|${r.agents[0]}|${r.kind}`;
    const g = groups.get(k);
    if (g) g.push(r); else groups.set(k, [r]);
  }
  const conds: MCond[] = [];
  variants.forEach((_, v) => agents.forEach((agent, ai) => {
    const main = groups.get(`${v}|${agent}|meta`);
    if (!main?.length) return;
    const conf = groups.get(`${v}|${agent}|confirm-meta`) ?? [];
    const s = conditionStats(main, entries, agent, META_BOOTSTRAP, deriveSeed(input.seed, 5000 + v * 64 + ai));
    const c = conf.length ? conditionStats(conf, entries, agent, 0, null) : null;
    conds.push({ v, agent, main: s, confirm: c, report: { ...s.report, ...(c ? { confirmation: c.report } : {}) } });
  }));
  const condAt = (v: number, agent: string) => conds.find((c) => c.v === v && c.agent === agent);

  // 2. Checks: matchups and field scores against the brief's bands, dominance; Holm across all.
  type Check = { c: MCond; check: MetaCheck; p: number } & ({ what: "matchup"; a: number; b: number } | { what: "deck" | "dominance"; i: number });
  const checks: Check[] = [];
  for (const c of conds) {
    const R = c.main.report;
    if (bands.matchup) {
      const u = matchupEdge(bands.matchup);
      const flag = bands.matchup.flag ?? "LOPSIDED-MATCHUP";
      for (const pr of R.pairs) {
        pr.check = { status: "in", flag };
        if (pr.n < 2) continue;
        const xs = c.main.pairs[pr.a][pr.b].xs;
        if (pr.value > u) {
          Object.assign(pr.check, { status: "watch", side: "high", edge: u });
          checks.push({ c, check: pr.check, p: pAbove(xs, u), what: "matchup", a: pr.a, b: pr.b });
        } else if (pr.value < 1 - u) {
          Object.assign(pr.check, { status: "watch", side: "low", edge: 1 - u });
          checks.push({ c, check: pr.check, p: pBelow(xs, 1 - u), what: "matchup", a: pr.a, b: pr.b });
        }
      }
    }
    R.decks.forEach((d, i) => {
      const xs = c.main.field[i].values;
      if (bands.deck && xs.length >= 2) {
        const { min, max } = bands.deck;
        const side = max !== undefined && d.field > max ? "high" : min !== undefined && d.field < min ? "low" : null;
        d.check = { status: "in", flag: deckFlag(side ?? "high") };
        if (side) {
          const edge = side === "high" ? max! : min!;
          Object.assign(d.check, { status: "watch", side, edge });
          checks.push({ c, check: d.check, p: side === "high" ? pAbove(xs, edge) : pBelow(xs, edge), what: "deck", i });
        }
      }
      // Dominance (3+ entries): beats every other entry. Intersection-union test: the largest
      // one-sided p of its matchups.
      if (m >= 3) {
        const rows = entries.map((_, j) => (j === i ? null : rowValues(c.main, i, j))).filter((x): x is number[] => x !== null);
        if (rows.every((xs) => xs.length >= 2 && mean(xs) > 0.5)) {
          d.dominance = { status: "watch", flag: dominantFlag, side: "high", edge: 0.5 };
          checks.push({ c, check: d.dominance, p: Math.max(...rows.map((xs) => pAbove(xs, 0.5))), what: "dominance", i });
        }
      }
    });
  }
  const hc = holm(checks.map((t) => t.p), alpha);
  checks.forEach((t, k) => {
    t.check.p = t.p;
    t.check.pAdj = hc.adjusted[k];
    if (hc.reject[k]) t.check.status = "flag";
  });

  // 3. Field scores against the baseline variant (ban tests), paired by seed; Holm across all.
  const diffs: { c: MCond; b: MCond; i: number; d: BaselineDiff }[] = [];
  for (const c of conds) {
    if (c.v === baseline) continue;
    const b = condAt(baseline, c.agent);
    if (!b) continue;
    for (let i = 0; i < m; i++) {
      const t = pairedDiff(c.main.field[i], b.main.field[i]);
      if (!t) continue;
      const d: BaselineDiff = {
        metric: "deckVsBaseline", value: t.value, baseline: t.baseline, diff: t.diff,
        ci: [t.diff - 1.96 * t.se, t.diff + 1.96 * t.se], p: pTwoSided(t.z), pAdj: 1, significant: false,
      };
      c.main.report.decks[i].diff = d;
      diffs.push({ c, b, i, d });
    }
  }
  const hd = holm(diffs.map((t) => t.d.p), alpha);
  diffs.forEach((t, k) => { t.d.pAdj = hd.adjusted[k]; t.d.significant = hd.reject[k]; });

  // 4. Convergence of the two strongest strengths, per matchup and field score.
  const convergence: MetaConvergence[][] = variants.map(() => []);
  if (agents.length >= 2) {
    const strengths: [string, string] = [agents[agents.length - 2], agents[agents.length - 1]];
    variants.forEach((_, v) => {
      const A = condAt(v, strengths[0]), B = condAt(v, strengths[1]);
      if (!A || !B) return;
      const add = (metric: string, subject: string, xs: number[], ys: number[], tolerance: number) => {
        if (xs.length < 2 || ys.length < 2) return;
        convergence[v].push({
          metric, subject, strengths, values: [mean(xs), mean(ys)], n: [xs.length, ys.length], tolerance,
          ...convergenceTest(xs, ys, tolerance, alpha), pDifferAdj: 1, verdict: "unresolved",
        });
      };
      for (let a = 0; a < m; a++) {
        for (let b = a + 1; b < m; b++) {
          add("matchup", pairName(a, b), A.main.pairs[a][b].xs, B.main.pairs[a][b].xs, bands.matchup?.tolerance ?? DEFAULT_TOLERANCE);
        }
      }
      for (let i = 0; i < m; i++) {
        add("deck", entries[i], A.main.field[i].values, B.main.field[i].values, bands.deck?.tolerance ?? DEFAULT_TOLERANCE);
      }
    });
    const all = convergence.flat();
    const h = holm(all.map((c) => c.pDiffer), alpha);
    all.forEach((c, k) => {
      c.pDifferAdj = h.adjusted[k];
      c.verdict = convergenceVerdict(c, h.reject[k], alpha);
      if (c.verdict !== "unresolved") delete c.gamesNeeded;
    });
  }
  const convOf = (v: number, metric: string, subject: string) => convergence[v].find((c) => c.metric === metric && c.subject === subject);

  // 5. Candidates: every flag and significant difference, with its confirmation test.
  const candidates: MetaCandidate[] = [];
  const pending = new Map<string, PendingConfirmation>();
  const needConfirm = (v: number, agent: string) => pending.set(`${v}|${agent}`, { variant: v, key: agent, stage: "meta" });
  const status = (chk?: MetaCheck) => (!chk ? "-" : chk.status === "in" ? "in band" : `${chk.status} ${chk.side}`);
  const minRow = (s: Stats, i: number) => Math.min(...entries.map((_, j) => (j === i ? Infinity : mean(rowValues(s, i, j)))));
  const gamesOf = (s: Stats, i: number) => s.report.decks[i].games;

  for (const t of checks) {
    if (t.check.status !== "flag") continue;
    const { c } = t;
    const side = t.check.side!, edge = t.check.edge!;
    const conf = c.confirm;
    let confirmation: Finding["confirmation"] = null, p: number | null = null;
    let finding: Omit<Finding, "confirmation" | "status" | "scope" | "grade" | "gradeReason" | "byStrength">;
    let byStrength: Finding["byStrength"];
    let conv: (MetaConvergence | undefined)[];
    if (t.what === "matchup") {
      const { a, b } = t;
      const [fav, other] = side === "high" ? [a, b] : [b, a];
      const pr = c.main.report.pairs.find((x) => x.a === a && x.b === b)!;
      finding = {
        variant: variants[c.v].name, condition: c.agent, kind: "meta", metric: "matchup", subject: pairName(a, b),
        label: `${t.check.flag} (${entries[fav]} over ${entries[other]})`, direction: side,
        sweep: { value: pr.value, reference: edge, pAdj: t.check.pAdj! },
      };
      if (conf) {
        const xs = conf.pairs[a][b].xs;
        p = side === "high" ? pAbove(xs, edge) : pBelow(xs, edge);
        confirmation = { value: mean(xs), reference: edge, p, pAdj: 1, games: 2 * xs.length };
      }
      byStrength = Object.fromEntries(agents.map((ag) => {
        const o = condAt(c.v, ag)?.main.report.pairs.find((x) => x.a === a && x.b === b);
        return [ag, { value: o?.value ?? NaN, reference: edge, status: status(o?.check) }];
      }));
      conv = [convOf(c.v, "matchup", pairName(a, b))];
    } else if (t.what === "deck") {
      const { i } = t;
      const d = c.main.report.decks[i];
      finding = {
        variant: variants[c.v].name, condition: c.agent, kind: "meta", metric: "deck", subject: entries[i],
        label: `${t.check.flag} (${entries[i]})`, direction: side,
        sweep: { value: d.field, reference: edge, pAdj: t.check.pAdj! },
      };
      if (conf) {
        const xs = conf.field[i].values;
        p = side === "high" ? pAbove(xs, edge) : pBelow(xs, edge);
        confirmation = { value: mean(xs), reference: edge, p, pAdj: 1, games: gamesOf(conf, i) };
      }
      byStrength = Object.fromEntries(agents.map((ag) => {
        const o = condAt(c.v, ag)?.main.report.decks[i];
        return [ag, { value: o?.field ?? NaN, reference: edge, status: status(o?.check) }];
      }));
      conv = [convOf(c.v, "deck", entries[i])];
    } else {
      const { i } = t;
      finding = {
        variant: variants[c.v].name, condition: c.agent, kind: "meta", metric: "dominance", subject: entries[i],
        label: `${t.check.flag} (${entries[i]})`, direction: "high",
        sweep: { value: minRow(c.main, i), reference: 0.5, pAdj: t.check.pAdj! },
      };
      if (conf) {
        const rows = entries.map((_, j) => (j === i ? null : rowValues(conf, i, j))).filter((x): x is number[] => x !== null);
        p = Math.max(...rows.map((xs) => pAbove(xs, 0.5)));
        confirmation = { value: minRow(conf, i), reference: 0.5, p, pAdj: 1, games: gamesOf(conf, i) };
      }
      byStrength = Object.fromEntries(agents.map((ag) => {
        const o = condAt(c.v, ag);
        return [ag, { value: o ? minRow(o.main, i) : NaN, reference: 0.5, status: o ? (o.main.report.decks[i].dominance ? status(o.main.report.decks[i].dominance) : "not dominant") : "-" }];
      }));
      conv = entries.map((_, j) => (j === i ? null : convOf(c.v, "matchup", pairName(Math.min(i, j), Math.max(i, j)))))
        .filter((x) => x !== null) as (MetaConvergence | undefined)[];
    }
    if (!conf) needConfirm(c.v, c.agent);
    candidates.push({
      v: c.v, agent: c.agent, p, convergence: conv,
      finding: { ...finding, confirmation, status: "unconfirmed", scope: "", byStrength, grade: "D", gradeReason: "" },
    });
  }

  for (const { c, b, i, d } of diffs) {
    if (!d.significant) continue;
    const dir: "low" | "high" = d.diff > 0 ? "high" : "low";
    let confirmation: Finding["confirmation"] = null, p: number | null = null;
    if (c.confirm && b.confirm) {
      const t = pairedDiff(c.confirm.field[i], b.confirm.field[i]);
      p = t ? pGreater(dir === "high" ? t.z : -t.z) : 1;
      confirmation = { value: t?.value ?? NaN, reference: t?.baseline ?? NaN, p, pAdj: 1, games: gamesOf(c.confirm, i) };
    } else {
      if (!c.confirm) needConfirm(c.v, c.agent);
      if (!b.confirm) needConfirm(b.v, b.agent);
    }
    const byStrength = Object.fromEntries(agents.map((ag) => {
      const o = condAt(c.v, ag)?.main.report.decks[i];
      const od = o?.diff;
      return [ag, {
        value: od?.value ?? NaN, reference: od?.baseline ?? NaN,
        status: !od ? "-" : od.significant ? `significant ${od.diff > 0 ? "higher" : "lower"}` : "no significant difference",
      }];
    }));
    candidates.push({
      v: c.v, agent: c.agent, p,
      convergence: [convOf(c.v, "deck", entries[i]), convOf(baseline, "deck", entries[i])],
      finding: {
        variant: variants[c.v].name, condition: c.agent, kind: "meta", metric: "deckVsBaseline", subject: entries[i],
        label: `${entries[i]} ${dir === "high" ? "stronger" : "weaker"} than in the baseline`, direction: dir,
        sweep: { value: d.value, reference: d.baseline, pAdj: d.pAdj },
        confirmation, status: "unconfirmed", scope: "", byStrength, grade: "D", gradeReason: "",
      },
    });
  }

  return {
    report: {
      noun: input.noun, entries, bands,
      variants: variants.map((v, vi) => ({
        variant: v.name, labels: v.labels, isBaseline: vi === baseline,
        conditions: conds.filter((c) => c.v === vi).map((c) => c.report),
        convergence: convergence[vi],
      })),
    },
    candidates,
    pending: [...pending.values()],
  };
}

/**
 * Scope and evidence grade of meta findings, once confirmation statuses are known (report.ts
 * Holm-corrects every confirmation of the run together). Matchups and field scores are game
 * values: defined by optimal play, so a finding needs the strengths to agree (grade C).
 */
export function gradeMetaFindings(cands: MetaCandidate[], agents: string[]) {
  const confirmedAt = (x: MetaCandidate) => agents.filter((a) => cands.some((o) => o.finding.status === "confirmed" &&
    o.v === x.v && o.agent === a && o.finding.metric === x.finding.metric && o.finding.subject === x.finding.subject &&
    o.finding.direction === x.finding.direction));
  for (const x of cands) {
    const f = x.finding;
    const at = confirmedAt(x);
    f.scope = agents.length === 1 ? `single strength (${agents[0]})`
      : at.length === agents.length ? "all strengths" : at.length ? `only ${at.join(", ")}` : "none";
    const g = gradeFinding({
      status: f.status, kind: "value", skillTest: false, strengths: agents, confirmedAt: at,
      convergence: x.convergence, fmt: pct, fmtGap: points,
    });
    f.grade = g.grade;
    f.gradeReason = g.reason;
  }
}
