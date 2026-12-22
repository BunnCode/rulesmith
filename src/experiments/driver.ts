import { roundRobinPairs } from "../analysis/ladder.js";
import { estimate, getMetric, halfWidth } from "../analysis/metrics.js";
import { calibrate } from "../analysis/calibration.js";
import { analyzeSweep, type AnalyzeInput, type RecordKind, type SweepReport, type TaggedRecord } from "../analysis/report.js";
import type { Brief } from "../analysis/brief.js";
import { pairSeats, type GameRecord } from "../sim/runner.js";
import { getFamily, makeGame } from "../games/registry.js";
import {
  baselineIndex, metaEntries, metaPairGames, metaPairs, metaSeating, selfPlayAgents, type Experiment, type Variant,
} from "./experiment.js";

/** One game to play. Plain data only, so it can go to a worker thread or Web Worker. */
export interface Job {
  family: string;
  rules: unknown;
  /** Agent spec per seat. */
  agents: string[];
  seed: number;
  /** Replicate (luck stage): same chance streams as the seed, fresh player randomness. Default 0. */
  rep?: number;
  /**
   * Which variant and stage the game belongs to, and for meta games the entry (deck) each
   * seat plays (for live displays; not used to play it: `rules` already seats the lineup).
   */
  meta?: { variant: number; kind: RecordKind; lineup?: string[] };
}

/**
 * Plays jobs (in parallel, wherever) and returns their records in the same order.
 * `onRecord` (optional) is called as each game finishes, for live progress and dashboards.
 */
export type RunJobs = (jobs: Job[], label: string, onRecord?: (i: number, r: GameRecord) => void) => Promise<GameRecord[]>;

/**
 * Seed ranges per record kind, offsets from the run's base seed. Self-play seeds are
 * shared by every variant and strength (common random numbers); confirmation runs use
 * seeds no earlier stage touched.
 */
export const SEED_OFFSETS = {
  self: 0, skill: 100_000, ladder: 200_000, luck: 400_000, confirm: 500_000, "confirm-skill": 600_000, "confirm-luck": 700_000,
  meta: 800_000, "confirm-meta": 900_000,
} as const;

export interface RunOptions {
  seed: number;
  /** Overrides selfPlay.games (and the adaptive batch). */
  games?: number;
  log?: (msg: string) => void;
  /** A stage (batch of games) is about to start. */
  onStage?: (label: string, games: number) => void;
  /** One game finished (completion order), already tagged and compacted as it will be saved. */
  onGame?: (r: TaggedRecord) => void;
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** How a variant's seats are laid out: player count and teams. */
export interface SeatShape { numPlayers: number; teams?: number[][] }

export function seatShape(family: string, rules: unknown): SeatShape {
  const g = makeGame({ family, rules });
  return { numPlayers: g.numPlayers, teams: g.teams };
}

/** Self-play: the same agent in every seat. */
export const selfSeats = (shape: SeatShape, agent: string): string[] => new Array(shape.numPlayers).fill(agent);

/**
 * Skill game g: the strong agent takes one seat (or one whole team) and the weak agent the
 * rest, rotating through every seat (team) in turn. Each rotation shares one seed, so in
 * games with chance every seating sees the same dice and deals (duplicate play).
 */
export function skillSeating(shape: SeatShape, strong: string, weak: string, g: number): { seats: string[]; seedOffset: number } {
  const groups = shape.teams ?? Array.from({ length: shape.numPlayers }, (_, p) => [p]);
  const t = g % groups.length;
  const seats = new Array<string>(shape.numPlayers).fill(weak);
  for (const p of groups[t]) seats[p] = strong;
  return { seats, seedOffset: Math.floor(g / groups.length) };
}

/** Ladder game g between rungs a and b: seats alternate a, b, a, b… and swap every game. */
export const pairSeating = (shape: SeatShape, a: string, b: string, g: number): string[] => pairSeats(shape.numPlayers, a, b, g);

/**
 * Round traces to 3 decimals, as they are saved. Done before analysis, so the report a
 * sweep prints is exactly what `npm run analyze` recomputes from the saved records.
 */
export function compactRecord(r: GameRecord): GameRecord {
  return {
    ...r,
    evalTrace: r.evalTrace.map((e) => e.map(r3)),
    searchTrace: r.searchTrace.map((v) => (v === null ? null : r3(v))),
    ...(r.luck ? { luck: r.luck.map((e) => e.map(r3)) } : {}),
  };
}

/** Everything needed to re-analyse a run later. */
export function analyzeInput(exp: Experiment, variants: Variant[], brief: Brief, records: TaggedRecord[], seed: number): AnalyzeInput {
  const fam = getFamily(exp.family);
  return {
    variants: variants.map((v) => ({ name: v.name, labels: v.labels })),
    baseline: baselineIndex(exp, variants),
    agents: selfPlayAgents(exp),
    skill: exp.skill ? { strong: exp.skill.strong, weak: exp.skill.weak } : undefined,
    ladder: exp.ladder ? { agents: exp.ladder.agents } : undefined,
    brief, alpha: exp.alpha, records, seed,
    family: exp.family,
    notes: fam.notes ? [...new Set(variants.flatMap((v) => fam.notes!(v.rules)))] : undefined,
    meta: exp.meta && fam.meta ? { entries: metaEntries(exp, variants), noun: fam.meta.noun } : undefined,
    lineups: fam.meta ? variants.map((v) => fam.meta!.lineup(v.rules)) : undefined,
  };
}

/**
 * Run a whole experiment:
 *  1. self-play for every variant at every strength (adaptive: more batches until the key
 *     CI is narrow enough or maxGames is reached);
 *  2. skill games, the agent ladder and the luck stage, if configured;
 *  3. analysis, then confirmation runs on fresh seeds for every condition with a flag or
 *     a significant baseline difference (plus the baseline it was compared with);
 *  4. final analysis, in which only confirmed results are findings.
 */
export async function runExperiment(
  exp: Experiment, variants: Variant[], brief: Brief, run: RunJobs, opts: RunOptions,
): Promise<{ records: TaggedRecord[]; report: SweepReport }> {
  const log = opts.log ?? (() => {});
  const agents = selfPlayAgents(exp);
  const records: TaggedRecord[] = [];
  const job = (v: number, seats: string[], seed: number): Job => ({ family: exp.family, rules: variants[v].rules, agents: seats, seed });
  const shapes = variants.map((v) => seatShape(exp.family, v.rules));

  async function play(label: string, batch: { v: number; kind: RecordKind; job: Job; lineup?: string[] }[]) {
    if (!batch.length) return;
    opts.onStage?.(label, batch.length);
    const tagged: TaggedRecord[] = new Array(batch.length);
    const tag = (i: number, r: GameRecord) => (tagged[i] ??= {
      variant: batch[i].v, kind: batch[i].kind, ...(batch[i].lineup ? { lineup: batch[i].lineup } : {}), ...compactRecord(r),
    });
    // (tag first: an optional call `onGame?.(tag())` would skip tagging when there is no listener)
    const report = (i: number, r: GameRecord) => { const t = tag(i, r); opts.onGame?.(t); };
    const out = await run(batch.map((b) => ({ ...b.job, meta: { variant: b.v, kind: b.kind, ...(b.lineup ? { lineup: b.lineup } : {}) } })), label, report);
    // Runners that don't report games as they finish: tag (and report) them now.
    out.forEach((r, i) => { if (!tagged[i]) report(i, r); });
    records.push(...tagged);
  }
  const selfJobs = (v: number, agent: string, from: number, count: number, kind: "self" | "confirm") =>
    Array.from({ length: count }, (_, g) => ({ v, kind, job: job(v, selfSeats(shapes[v], agent), opts.seed + SEED_OFFSETS[kind] + from + g) }));
  // Luck stage: `seeds` chance seeds, each played `replicates` times with fresh player randomness.
  const luckJobs = (v: number, agent: string, seeds: number, kind: "luck" | "confirm-luck") => {
    const reps = exp.luck!.replicates;
    return Array.from({ length: seeds * reps }, (_, g) => ({
      v, kind, job: { ...job(v, selfSeats(shapes[v], agent), opts.seed + SEED_OFFSETS[kind] + Math.floor(g / reps)), rep: g % reps },
    }));
  };
  // Meta stage: every pair of entries, self-play at one strength, both seatings of a pair on
  // one seed. Seeds are shared by every pair, variant and strength (common random numbers).
  // Scheduled seed by seed (every pair's seed k before any seed k+1), so a live or stopped
  // run always has an even matrix.
  const fam = getFamily(exp.family);
  const entries = metaEntries(exp, variants);
  const metaJobs = (v: number, agent: string, games: number, kind: "meta" | "confirm-meta") => {
    const pairs = metaPairs(entries.length, exp.meta!.mirrors);
    const rounds = Math.max(...pairs.map(([i, j]) => metaPairGames(games, i === j)));
    const out: { v: number; kind: RecordKind; job: Job; lineup: string[] }[] = [];
    for (let g = 0; g < rounds; g++) {
      for (const [i, j] of pairs) {
        if (g >= metaPairGames(games, i === j)) continue;
        const { lineup, seedOffset } = metaSeating(entries[i], entries[j], g);
        const rules = fam.meta!.seat(variants[v].rules, lineup);
        out.push({ v, kind, lineup, job: { family: exp.family, rules, agents: selfSeats(shapes[v], agent), seed: opts.seed + SEED_OFFSETS[kind] + seedOffset } });
      }
    }
    return out;
  };

  // 1. Self-play, adaptive.
  const first = opts.games ?? exp.selfPlay.games;
  const played = new Map<string, number>();
  const conds = variants.flatMap((_, v) => agents.map((a) => ({ v, a })));
  await play("self-play", conds.flatMap(({ v, a }) => { played.set(`${v}|${a}`, first); return selfJobs(v, a, 0, first, "self"); }));
  const ad = exp.selfPlay.adaptive;
  if (ad) {
    const def = getMetric(ad.metric);
    if (def.source !== "self") throw new Error(`adaptive.metric must be a self-play metric, not ${ad.metric}`);
    const batch = opts.games ?? ad.batch ?? exp.selfPlay.games;
    for (let round = 1; ; round++) {
      const need = conds.filter(({ v, a }) => {
        const n = played.get(`${v}|${a}`)!;
        if (n >= ad.maxGames) return false;
        const recs = records.filter((r) => r.variant === v && r.kind === "self" && r.agents[0] === a);
        const e = estimate(def, def.values(recs, { calibration: calibrate(recs) }));
        return !(halfWidth(e) <= ad.halfWidth);
      });
      if (!need.length) break;
      log(`adaptive round ${round}: ${need.length} condition(s) above ±${ad.halfWidth} on ${ad.metric}`);
      await play(`adaptive ${round}`, need.flatMap(({ v, a }) => {
        const n = played.get(`${v}|${a}`)!;
        const add = Math.min(batch, ad.maxGames - n);
        played.set(`${v}|${a}`, n + add);
        return selfJobs(v, a, n, add, "self");
      }));
    }
  }

  // 2. Skill and ladder.
  if (exp.skill) {
    const s = exp.skill;
    await play("skill", variants.flatMap((_, v) => Array.from({ length: s.games }, (_, g) => {
      const { seats, seedOffset } = skillSeating(shapes[v], s.strong, s.weak, g);
      return { v, kind: "skill" as const, job: job(v, seats, opts.seed + SEED_OFFSETS.skill + seedOffset) };
    })));
  }
  if (exp.ladder) {
    const L = exp.ladder;
    const pairs = roundRobinPairs(L.agents);
    await play("ladder", variants.flatMap((_, v) => pairs.flatMap(([a, b], pi) => Array.from({ length: L.games }, (_, g) => ({
      v, kind: "ladder" as const, job: job(v, pairSeating(shapes[v], a, b, g), opts.seed + SEED_OFFSETS.ladder + pi * 1000 + g),
    })))));
  }

  if (exp.luck) {
    const seeds = exp.luck.seeds;
    await play("luck", conds.flatMap(({ v, a }) => luckJobs(v, a, seeds, "luck")));
  }
  if (exp.meta) {
    const games = exp.meta.games;
    await play("meta", conds.flatMap(({ v, a }) => metaJobs(v, a, games, "meta")));
  }

  // 3. Analyse, then confirm.
  let report = analyzeSweep(analyzeInput(exp, variants, brief, records, opts.seed));
  if (exp.confirm.enabled && report.pendingConfirmations.length) {
    // At least as many games as the sweep could give a condition, so confirmation never has less power.
    const cg = exp.confirm.games ?? Math.max(2 * (opts.games ?? exp.selfPlay.games), opts.games ? 0 : exp.selfPlay.adaptive?.maxGames ?? 0);
    const sg = exp.confirm.skillGames ?? 2 * (exp.skill?.games ?? 0);
    const todo = report.pendingConfirmations;
    log(`confirming ${todo.length} condition(s) on fresh seeds`);
    await play("confirm", todo.flatMap(({ variant: v, key, stage }): { v: number; kind: RecordKind; job: Job; lineup?: string[] }[] => {
      if (stage === "luck") return luckJobs(v, key, exp.confirm.luckSeeds ?? 2 * exp.luck!.seeds, "confirm-luck");
      if (stage === "meta") return metaJobs(v, key, exp.confirm.metaGames ?? 2 * exp.meta!.games, "confirm-meta");
      if (agents.includes(key)) return selfJobs(v, key, 0, cg, "confirm");
      const s = exp.skill!;
      return Array.from({ length: sg }, (_, g) => {
        const { seats, seedOffset } = skillSeating(shapes[v], s.strong, s.weak, g);
        return { v, kind: "confirm-skill" as const, job: job(v, seats, opts.seed + SEED_OFFSETS["confirm-skill"] + seedOffset) };
      });
    }));
    report = analyzeSweep(analyzeInput(exp, variants, brief, records, opts.seed));
  }
  return { records, report };
}
