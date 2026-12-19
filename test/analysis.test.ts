import { describe, expect, it } from "vitest";
import { makeRng, type Rng } from "../src/core/rng.js";
import { fitLogistic, holm, normCdf, normQuantile, sigmoid, wilson, medianCI } from "../src/analysis/stats.js";
import { calibrate, decidedPly, probLeadChanges, winProbTrace } from "../src/analysis/calibration.js";
import { bandTest, DEFAULT_BRIEF, parseBrief } from "../src/analysis/brief.js";
import { estimate, getMetric } from "../src/analysis/metrics.js";
import { analyzeLadder, bradleyTerry, pairTable } from "../src/analysis/ladder.js";
import { analyzeSweep, type TaggedRecord } from "../src/analysis/report.js";
import { convergenceTest, convergenceVerdict } from "../src/analysis/evidence.js";
import { runExperiment, SEED_OFFSETS, type Job } from "../src/experiments/driver.js";
import { expandVariants, parseExperiment } from "../src/experiments/experiment.js";
import type { GameRecord } from "../src/sim/runner.js";

/** A synthetic 2-player record: who won, how long, and a player-0 value trace. */
function rec(agents: string[], winner: 0 | 1 | null, plies = 40, trace?: number[], seed = 0): GameRecord {
  const results = winner === null ? [0.5, 0.5] : winner === 0 ? [1, 0] : [0, 1];
  const actors = Array.from({ length: plies }, (_, i) => i % 2);
  const t = trace ?? new Array(plies).fill(0.5);
  return {
    seed, agents, scores: results, results, winner, reason: winner === null ? "draw" : "win", plies, actors,
    branching: new Array(Math.ceil(plies / 2)).fill(10),
    evalTrace: t.map((v) => [v, 1 - v]),
    // searchTrace is from the mover's view.
    searchTrace: t.map((v, i) => (actors[i] === 0 ? v : 1 - v)),
  };
}

/** n self-play games where player 0 wins with probability p0 and draws with probability d. */
function games(rng: Rng, n: number, agent: string, p0: number, d = 0, plies = () => 40): GameRecord[] {
  return Array.from({ length: n }, (_, i) => {
    const u = rng();
    const w: 0 | 1 | null = u < d ? null : rng() < p0 ? 0 : 1;
    const len = plies();
    // An informative trace that drifts towards the eventual result.
    const target = w === null ? 0.5 : w === 0 ? 0.8 : 0.2;
    const trace = Array.from({ length: len }, (_, k) => 0.5 + (target - 0.5) * (k / len) + (rng() - 0.5) * 0.1);
    return rec([agent, agent], w, len, trace, i);
  });
}

const tag = (variant: number, kind: TaggedRecord["kind"], rs: GameRecord[]): TaggedRecord[] =>
  rs.map((r) => ({ ...r, variant, kind }));

describe("stats", () => {
  it("normal quantile inverts the CDF", () => {
    expect(normQuantile(0.975)).toBeCloseTo(1.959964, 5);
    for (const z of [-2.5, -1, 0, 0.3, 3]) expect(normQuantile(normCdf(z))).toBeCloseTo(z, 4);
  });
  it("wilson interval contains p", () => {
    const [lo, hi] = wilson(50, 100);
    expect(lo).toBeLessThan(0.5);
    expect(hi).toBeGreaterThan(0.5);
  });
  it("Holm rejects step-down and stops at the first failure", () => {
    // alpha/4 = .0125, alpha/3 = .0167, alpha/2 = .025, alpha/1 = .05
    const { reject, adjusted } = holm([0.01, 0.04, 0.015, 0.03]);
    expect(reject).toEqual([true, false, true, false]);
    expect(adjusted[0]).toBeCloseTo(0.04);
    expect(adjusted[2]).toBeCloseTo(0.045);
  });
  it("logistic regression recovers known coefficients", () => {
    const rng = makeRng(3);
    const X: number[][] = [], y: number[] = [];
    for (let i = 0; i < 4000; i++) {
      const x = (rng() - 0.5) * 6;
      X.push([1, x]);
      y.push(rng() < sigmoid(-0.5 + 1.5 * x) ? 1 : 0);
    }
    const [a, b] = fitLogistic(X, y);
    expect(a).toBeCloseTo(-0.5, 0);
    expect(b).toBeCloseTo(1.5, 0);
  });
  it("median CI brackets the median", () => {
    const xs = Array.from({ length: 101 }, (_, i) => i);
    const [lo, hi] = medianCI(xs);
    expect(lo).toBeLessThan(50);
    expect(hi).toBeGreaterThan(50);
  });
});

describe("win-probability calibration", () => {
  it("fits an informative signal and maps it to probabilities", () => {
    const rs = games(makeRng(1), 300, "x", 0.5, 0.1);
    const cal = calibrate(rs);
    expect(cal.signal).toBe("search");
    expect(cal.b).toBeGreaterThan(0.5);
    expect(cal.brier).toBeLessThan(cal.brierBase);
    // Calibrated predictions agree with observed frequencies per bin.
    for (const bin of cal.bins.filter((b) => b.n > 500)) expect(Math.abs(bin.predicted - bin.observed)).toBeLessThan(0.1);
  });
  it("uses the mover's search value, flipped to player 0's view", () => {
    const r = rec(["x", "x"], 0, 4, [0.6, 0.7, 0.8, 0.9]);
    const wp = winProbTrace(r, { signal: "search", a: 0, b: 1, points: 0, games: 0, brier: 0, brierBase: 0, bins: [] });
    expect(wp.map((p) => +p.toFixed(3))).toEqual([0.6, 0.7, 0.8, 0.9]);
  });
  it("counts 50% crossings with hysteresis and finds the deciding ply", () => {
    expect(probLeadChanges([0.5, 0.65, 0.55, 0.45, 0.35, 0.5, 0.7])).toBe(2);
    expect(probLeadChanges([0.5, 0.58, 0.42, 0.58])).toBe(0);
    const r = rec(["x", "x"], 1, 6);
    expect(decidedPly(r, [0.5, 0.6, 0.3, 0.05, 0.08, 0.01])).toBe(3);
    expect(decidedPly(rec(["x", "x"], null, 2), [0.5, 0.5])).toBeNull();
  });
});

describe("design brief", () => {
  it("validates metric ids and bands", () => {
    expect(() => parseBrief({ name: "b", metrics: { nope: { max: 1 } } })).toThrow(/nope: unknown metric/);
    expect(() => parseBrief({ name: "b", metrics: { drawRate: {} } })).toThrow(/min, max or both/);
    expect(parseBrief(DEFAULT_BRIEF).metrics.firstPlayerShare.flag).toBe("SEAT-BIAS");
  });
  it("one-sided band tests: strong evidence gives a small p, a borderline value a large one", () => {
    const def = getMetric("drawRate");
    const xs = (k: number, n: number) => Array.from({ length: n }, (_, i) => (i < k ? 1 : 0));
    const clear = xs(120, 200), border = xs(85, 200);
    expect(bandTest(def, clear, estimate(def, clear), { max: 0.4 })!.p).toBeLessThan(1e-6);
    expect(bandTest(def, border, estimate(def, border), { max: 0.4 })!.p).toBeGreaterThan(0.2);
    expect(bandTest(def, xs(20, 200), estimate(def, xs(20, 200)), { max: 0.4 })).toBeNull();
  });
});

describe("agent ladder", () => {
  /** Games between rungs whose true Elo is `elo`. */
  function ladderGames(rng: Rng, agents: string[], elo: number[], perPair: number): GameRecord[] {
    const out: GameRecord[] = [];
    for (let i = 0; i < agents.length; i++) for (let j = i + 1; j < agents.length; j++) {
      const pi = 1 / (1 + 10 ** ((elo[j] - elo[i]) / 400));
      for (let g = 0; g < perPair; g++) {
        const iWins = rng() < pi;
        const seats = g % 2 === 0 ? [i, j] : [j, i];
        const winnerSeat = seats.indexOf(iWins ? i : j) as 0 | 1;
        out.push(rec(seats.map((s) => agents[s]), winnerSeat));
      }
    }
    return out;
  }
  it("Bradley–Terry recovers true ratings", () => {
    const agents = ["a", "b", "c", "d"];
    const elo = bradleyTerry(pairTable(agents, ladderGames(makeRng(5), agents, [0, 100, 250, 300], 2000)));
    expect(elo[0]).toBe(0);
    [100, 250, 300].forEach((e, i) => expect(Math.abs(elo[i + 1] - e)).toBeLessThan(30));
  });
  it("skill-chain depth counts only distinguishable steps", () => {
    const agents = ["a", "b", "c", "d"];
    const L = analyzeLadder(agents, ladderGames(makeRng(6), agents, [0, 400, 405, 800], 200), makeRng(1), 50);
    expect(L.steps.map((s) => s.distinct)).toEqual([true, false, true]);
    expect(L.depth).toBe(3);
    expect(L.elo[3].ci[0]).toBeLessThan(L.elo[3].elo);
  });
  it("stays finite when a rung never loses", () => {
    const L = analyzeLadder(["weak", "strong"], ladderGames(makeRng(7), ["weak", "strong"], [0, 5000], 50), makeRng(1), 20);
    expect(Number.isFinite(L.elo[1].elo)).toBe(true);
    expect(L.monotonic).toBe(true);
  });
});

describe("sweep report", () => {
  const variants = [{ name: "base", labels: {} }, { name: "biased", labels: {} }, { name: "long", labels: {} }];
  const rng = makeRng(11);
  const main: TaggedRecord[] = [
    ...tag(0, "self", games(rng, 600, "ab2", 0.5)),
    ...tag(1, "self", games(rng, 600, "ab2", 0.7)),
    ...tag(2, "self", games(rng, 600, "ab2", 0.5, 0, () => 80)),
    ...tag(0, "self", games(rng, 600, "ab3", 0.5)),
    ...tag(1, "self", games(rng, 600, "ab3", 0.5)),
    ...tag(2, "self", games(rng, 600, "ab3", 0.5, 0, () => 80)),
  ];
  // Only the seat band: the synthetic traces aren't realistic enough for drama bands.
  const brief = parseBrief({ name: "seat", metrics: { firstPlayerShare: DEFAULT_BRIEF.metrics.firstPlayerShare } });
  const input = { variants, baseline: 0, agents: ["ab2", "ab3"], brief, alpha: 0.05, seed: 1 };

  it("flags, compares with the baseline and asks for confirmation runs", () => {
    const r = analyzeSweep({ ...input, records: main });
    const biased = r.variants[1].conditions.find((c) => c.key === "ab2")!;
    expect(biased.checks.find((c) => c.metric === "firstPlayerShare")!.status).toBe("flag");
    expect(r.variants[1].conditions.find((c) => c.key === "ab3")!.checks.find((c) => c.metric === "firstPlayerShare")!.status).toBe("in");
    const long = r.variants[2].conditions[0].diffs.find((d) => d.metric === "lengthMean")!;
    expect(long.significant).toBe(true);
    expect(r.variants[0].conditions[0].diffs).toEqual([]);
    expect(r.findings.every((f) => f.status === "unconfirmed")).toBe(true);
    const pending = r.pendingConfirmations.map((p) => `${p.variant}|${p.key}`).sort();
    expect(pending).toEqual(["0|ab2", "0|ab3", "1|ab2", "2|ab2", "2|ab3"]);
  });

  it("only confirmed results become findings, with their scope across strengths", () => {
    const conf: TaggedRecord[] = [
      ...tag(0, "confirm", games(rng, 600, "ab2", 0.5)),
      ...tag(0, "confirm", games(rng, 600, "ab3", 0.5)),
      ...tag(1, "confirm", games(rng, 600, "ab2", 0.5)), // the seat bias does not replicate
      ...tag(2, "confirm", games(rng, 600, "ab2", 0.5, 0, () => 80)),
      ...tag(2, "confirm", games(rng, 600, "ab3", 0.5, 0, () => 80)),
    ];
    const r = analyzeSweep({ ...input, records: [...main, ...conf] });
    const seat = r.findings.find((f) => f.variant === "biased" && f.metric === "firstPlayerShare" && f.kind === "brief")!;
    expect(seat.status).toBe("not-confirmed");
    const len = r.findings.filter((f) => f.variant === "long" && f.metric === "lengthMean");
    expect(len.map((f) => f.status)).toEqual(["confirmed", "confirmed"]);
    expect(len[0].scope).toBe("all strengths");
    expect(len[0].direction).toBe("high");
    expect(r.pendingConfirmations).toEqual([]);
    // Length is player-relative: holding at every strength is enough for grade C.
    expect(len.map((f) => f.grade)).toEqual(["C", "C"]);
    expect(seat.grade).toBe("D");
  });
});

describe("evidence grades", () => {
  it("tests whether two strengths agree within a tolerance", () => {
    const ones = (n: number, k: number) => Array.from({ length: n }, (_, i) => (i < k ? 1 : 0));
    const same = convergenceTest(ones(4000, 2000), ones(4000, 2040), 0.05, 0.05);
    expect(same.pEquivalent).toBeLessThan(0.05);
    expect(convergenceVerdict(same, false, 0.05)).toBe("converged");
    const apart = convergenceTest(ones(4000, 2000), ones(4000, 3000), 0.05, 0.05);
    expect(apart.pEquivalent).toBeGreaterThan(0.5);
    expect(apart.pDiffer).toBeLessThan(1e-6);
    expect(apart.gamesNeeded).toBeNull();
    const few = convergenceTest(ones(100, 50), ones(100, 51), 0.05, 0.05);
    expect(convergenceVerdict(few, false, 0.05)).toBe("unresolved");
    // ±5 points at 1.645 SE on a proportion near ½: about 2 × 0.25 × (1.645 / 0.04)² games.
    expect(few.gamesNeeded).toBeGreaterThan(700);
    expect(few.gamesNeeded).toBeLessThan(1000);
  });

  it("grades a seat bias C only once the strengths agree on it", () => {
    const rng = makeRng(5);
    const variants = [{ name: "base", labels: {} }, { name: "stable", labels: {} }, { name: "drifting", labels: {} }];
    const play = (v: number, kind: "self" | "confirm", n: number, p: [number, number]) =>
      [...tag(v, kind, games(rng, n, "ab2", p[0])), ...tag(v, kind, games(rng, n, "ab3", p[1]))];
    const records = [
      ...play(0, "self", 3000, [0.5, 0.5]), ...play(0, "confirm", 3000, [0.5, 0.5]),
      ...play(1, "self", 3000, [0.75, 0.75]), ...play(1, "confirm", 3000, [0.75, 0.75]),
      ...play(2, "self", 3000, [0.65, 0.9]), ...play(2, "confirm", 3000, [0.65, 0.9]),
    ];
    const brief = parseBrief({ name: "seat", metrics: { firstPlayerShare: DEFAULT_BRIEF.metrics.firstPlayerShare } });
    const r = analyzeSweep({ variants, baseline: 0, agents: ["ab2", "ab3"], brief, alpha: 0.05, seed: 1, records });
    const flag = (v: string) => r.findings.find((f) => f.variant === v && f.kind === "brief" && f.metric === "firstPlayerShare")!;
    expect(flag("stable").status).toBe("confirmed");
    expect(flag("stable").grade).toBe("C");
    expect(flag("drifting").status).toBe("confirmed");
    expect(flag("drifting").grade).toBe("D");
    expect(flag("drifting").gradeReason).toMatch(/strengths disagree/);
    const conv = (v: number) => r.variants[v].convergence.find((c) => c.metric === "firstPlayerShare")!;
    expect(conv(1).verdict).toBe("converged");
    expect(conv(2).verdict).toBe("diverged");
    expect(conv(2).strengths).toEqual(["ab2", "ab3"]);
    // One strength: stability untested, so nothing reaches C.
    const one = analyzeSweep({ variants, baseline: 0, agents: ["ab3"], brief, alpha: 0.05, seed: 1, records });
    expect(one.findings.filter((f) => f.status === "confirmed").every((f) => f.grade === "D")).toBe(true);
    expect(one.variants[1].convergence).toEqual([]);
  });
});

describe("experiment driver", () => {
  const exp = parseExperiment({
    name: "t", description: "", base: "mini6",
    axes: [{ name: "x", values: [{ label: "a" }, { label: "b", set: { maxPlies: 150 } }] }],
    selfPlay: { agents: ["ab1", "ab2"], games: 50, adaptive: { halfWidth: 0.06, maxGames: 300, batch: 50 } },
  });
  const variants = expandVariants(exp);

  /** Fake runner: variant b's first player wins 80% under agent ab1 (unless confirming: then 50%). */
  function fakeRun(log: Job[][]) {
    return async (jobs: Job[]) => {
      log.push(jobs);
      return jobs.map((j) => {
        const rng = makeRng(j.seed);
        const confirming = j.seed >= 1000 + SEED_OFFSETS.confirm;
        const biased = (j.rules as any).maxPlies === 150 && j.agents[0] === "ab1" && !confirming;
        return { ...games(rng, 1, j.agents[0], biased ? 0.8 : 0.5)[0], seed: j.seed };
      });
    };
  }

  it("adds games until the CI is narrow enough, then confirms flags on fresh seeds", async () => {
    const log: Job[][] = [];
    const brief = parseBrief({ name: "seat", metrics: { firstPlayerShare: DEFAULT_BRIEF.metrics.firstPlayerShare } });
    const live: TaggedRecord[] = [];
    const stages: [string, number][] = [];
    const { records, report } = await runExperiment(exp, variants, brief, fakeRun(log), {
      seed: 1000, onGame: (r) => live.push(r), onStage: (label, n) => stages.push([label, n]),
    });
    // Live hooks see every game exactly once, tagged as saved, and every stage.
    expect(live).toHaveLength(records.length);
    expect(new Set(live)).toEqual(new Set(records));
    expect(stages.map((s) => s[1])).toEqual(log.map((b) => b.length));
    expect(stages[0][0]).toBe("self-play");
    const selfCount = (v: number, a: string) => records.filter((r) => r.kind === "self" && r.variant === v && r.agents[0] === a).length;
    // ±0.06 on a proportion near 0.5 needs ~270 games (cap 300); near 0.8 only ~170.
    expect([selfCount(0, "ab1"), selfCount(0, "ab2"), selfCount(1, "ab2")]).toEqual([300, 300, 300]);
    expect(selfCount(1, "ab1")).toBeLessThan(300);
    // Self-play seeds are shared across variants and strengths (common random numbers).
    const seeds = (v: number, a: string) => records.filter((r) => r.kind === "self" && r.variant === v && r.agents[0] === a).map((r) => r.seed).slice(0, 50);
    expect(seeds(1, "ab2")).toEqual(seeds(0, "ab1"));
    // The seat bias was flagged, re-tested on fresh seeds, and not confirmed.
    const confirm = records.filter((r) => r.kind === "confirm");
    expect(confirm.length).toBeGreaterThan(0);
    expect(Math.min(...confirm.map((r) => r.seed))).toBeGreaterThanOrEqual(1000 + SEED_OFFSETS.confirm);
    const seat = report.findings.find((f) => f.metric === "firstPlayerShare" && f.kind === "brief")!;
    expect(seat.condition).toBe("ab1");
    expect(seat.status).toBe("not-confirmed");
    expect(report.pendingConfirmations).toEqual([]);
  });

  it("validates new experiment fields", () => {
    const ok = { name: "t", description: "", base: "mini6", axes: [{ name: "x", values: [{ label: "a" }] }] };
    expect(() => parseExperiment({ ...ok, selfPlay: { agent: "ab2", agents: ["ab2"], games: 5 } })).toThrow(/exactly one/);
    expect(() => parseExperiment({ ...ok, selfPlay: { agent: "ab2", games: 5, adaptive: { metric: "fun", halfWidth: 0.1, maxGames: 9 } } }))
      .toThrow(/unknown metric/);
    expect(() => parseExperiment({ ...ok, selfPlay: { agent: "ab2", games: 5 }, baseline: { x: "zz" } })).toThrow(/no value labelled "zz"/);
  });
});
