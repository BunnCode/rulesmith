import { describe, expect, it } from "vitest";
import { agentFromSpec } from "../src/agents/agents.js";
import type { AnyGame } from "../src/core/game.js";
import { keyedStreams, makeRng, type Rng } from "../src/core/rng.js";
import { makeGame, resolveRules } from "../src/games/registry.js";
import { iccJackknife, mean, variance } from "../src/analysis/stats.js";
import { estimate, getMetric, luckSharePseudo } from "../src/analysis/metrics.js";
import { analyzeSweep, type TaggedRecord } from "../src/analysis/report.js";
import { parseBrief } from "../src/analysis/brief.js";
import { runExperiment, SEED_OFFSETS, type Job } from "../src/experiments/driver.js";
import { expandVariants, parseExperiment, plannedGames } from "../src/experiments/experiment.js";
import { playGame, type GameRecord } from "../src/sim/runner.js";
import { replayMoves } from "../src/sim/replay.js";

/** Chance outcomes of a recorded game, per chance stream (in order). */
function chanceByKey(g: AnyGame, r: GameRecord): Record<string, string[]> {
  const { states } = replayMoves(g, r.moves!);
  const out: Record<string, string[]> = {};
  r.moves!.forEach((text, i) => {
    if (g.actor(states[i]) !== "chance") return;
    (out[g.chanceKey?.(states[i]) ?? ""] ??= []).push(text);
  });
  return out;
}

const prefixEqual = (a: string[], b: string[]) => {
  const n = Math.min(a.length, b.length);
  expect(n).toBeGreaterThan(3);
  expect(a.slice(0, n)).toEqual(b.slice(0, n));
};

describe("keyed chance streams", () => {
  it("a key's n-th number depends only on (seed, key, n)", () => {
    const a = keyedStreams(7), b = keyedStreams(7);
    const xs = [a("roll:0")(), a("roll:1")(), a("roll:0")()];
    const ys = [b("roll:1")(), b("roll:0")(), b("roll:0")()];
    expect([ys[1], ys[2]]).toEqual([xs[0], xs[2]]);
    expect(ys[0]).toBe(xs[1]);
    expect(keyedStreams(7)("")()).toBe(makeRng(7)()); // the default key is the seed's own stream
  });

  it("race: a player's dice don't depend on how the other player plays", () => {
    const g = makeGame({ family: "race", rules: resolveRules("race", "race24") });
    const opp = agentFromSpec("greedy");
    for (const seed of [1, 2, 3]) {
      const a = playGame(g, [agentFromSpec("random"), opp], seed, { recordMoves: true });
      const b = playGame(g, [agentFromSpec("ab1"), opp], seed, { recordMoves: true });
      expect(a.moves).not.toEqual(b.moves);
      const ca = chanceByKey(g, a), cb = chanceByKey(g, b);
      prefixEqual(ca["roll:0"], cb["roll:0"]);
      prefixEqual(ca["roll:1"], cb["roll:1"]);
    }
  });

  it("duel: a player's draws don't depend on how the other player plays", () => {
    const g = makeGame({ family: "duel", rules: { ...resolveRules("duel", "skirmish"), mulligan: "none" } });
    for (const seed of [1, 2]) {
      const a = playGame(g, [agentFromSpec("random"), agentFromSpec("random")], seed, { recordMoves: true });
      const b = playGame(g, [agentFromSpec("greedy"), agentFromSpec("random")], seed, { recordMoves: true });
      expect(a.moves).not.toEqual(b.moves);
      const ca = chanceByKey(g, a), cb = chanceByKey(g, b);
      prefixEqual(ca["draw:0"], cb["draw:0"]);
      prefixEqual(ca["draw:1"], cb["draw:1"]);
    }
  });

  it("replicates replay the same chance with fresh player randomness; replicate 0 is the plain game", () => {
    const g = makeGame({ family: "race", rules: resolveRules("race", "race24") });
    const seats = () => [agentFromSpec("random"), agentFromSpec("random")];
    const plain = playGame(g, seats(), 11, { recordMoves: true });
    expect(playGame(g, seats(), 11, { recordMoves: true, replicate: 0 })).toEqual(plain);
    const r1 = playGame(g, seats(), 11, { recordMoves: true, replicate: 1 });
    expect(r1.rep).toBe(1);
    expect(r1.seed).toBe(11);
    expect(r1.moves).not.toEqual(plain.moves);
    expect(r1.moves![0]).toBe(plain.moves![0]); // the first roll
    prefixEqual(chanceByKey(g, r1)["roll:0"], chanceByKey(g, plain)["roll:0"]);
  });
});

/** Groups of `reps` results [y, 1 − y] per seed: seed i wins with probability ps[i]. */
function bernoulliGroups(rng: Rng, ps: number[], reps: number): number[][][] {
  return ps.map((p) => Array.from({ length: reps }, () => {
    const y = rng() < p ? 1 : 0;
    return [y, 1 - y];
  }));
}

describe("luck share (intraclass correlation)", () => {
  it("is 1 when the seed fixes the result and near 0 when it doesn't matter", () => {
    const fixed = [[[1, 0], [1, 0]], [[0, 1], [0, 1]], [[1, 0], [1, 0]], [[0, 1], [0, 1]]];
    expect(iccJackknife(fixed)!.value).toBeCloseTo(1, 9);
    const rng = makeRng(3);
    const none = iccJackknife(bernoulliGroups(rng, new Array(400).fill(0.5), 4))!;
    const se = Math.sqrt(variance(none.pseudo) / none.pseudo.length);
    expect(Math.abs(mean(none.pseudo))).toBeLessThan(3 * se);
  });

  it("matches the ANOVA estimator by hand and recovers a known share", () => {
    // Balanced, 1-d: groups {1,1}, {0,1}, {0,0}: MSB = 0.5, MSW = 1/6, n0 = 2.
    const g = [[[1], [1]], [[0], [1]], [[0], [0]]];
    const sb = (0.5 - 1 / 6) / 2;
    expect(iccJackknife(g)!.value).toBeCloseTo(sb / (sb + 1 / 6), 12);
    // p_i ∈ {0.2, 0.8}: share = Var(p) / (p̄(1 − p̄)) = 0.09 / 0.25 = 0.36.
    const rng = makeRng(9);
    const ps = Array.from({ length: 600 }, (_, i) => (i % 2 ? 0.8 : 0.2));
    const r = iccJackknife(bernoulliGroups(rng, ps, 4))!;
    expect(mean(r.pseudo)).toBeGreaterThan(0.28);
    expect(mean(r.pseudo)).toBeLessThan(0.44);
    // Unbalanced groups still work.
    const ragged = bernoulliGroups(makeRng(4), ps.slice(0, 200), 3).map((grp, i) => grp.slice(0, 1 + (i % 3)));
    expect(Number.isFinite(iccJackknife(ragged)!.value)).toBe(true);
  });

  it("is undefined without variance, groups or chance", () => {
    expect(iccJackknife([[[1, 0]], [[1, 0]]])).toBeNull();
    expect(iccJackknife([[[0.5, 0.5], [0.5, 0.5]], [[0.5, 0.5]], [[0.5, 0.5]]])).toBeNull();
    const noChance: GameRecord = {
      seed: 1, agents: ["a", "a"], scores: [1, 0], results: [1, 0], winner: 0, reason: "x", plies: 2,
      actors: [0, 1], branching: [2, 2], evalTrace: [], searchTrace: [null, null],
    };
    expect(luckSharePseudo([noChance, { ...noChance, seed: 2 }, { ...noChance, seed: 3 }])).toEqual([]);
  });

  it("does not depend on record order", () => {
    const rs = luckRecords(makeRng(5), "ab2", 30, 3, 0.5);
    const shuffled = [...rs].reverse();
    expect(luckSharePseudo(shuffled)).toEqual(luckSharePseudo(rs));
  });
});

/**
 * Synthetic luck-stage games: `seeds` × `reps`, seed i's first player wins with probability
 * 0.5 ± spread/2 (alternating), so the true luck share is spread² / (4 · 0.25) = spread².
 */
function luckRecords(rng: Rng, agent: string, seeds: number, reps: number, spread: number, seedBase = 0): GameRecord[] {
  return Array.from({ length: seeds * reps }, (_, k) => {
    const seed = seedBase + Math.floor(k / reps), rep = k % reps;
    const p = 0.5 + (seed % 2 ? spread : -spread) / 2;
    const w = rng() < p ? 0 : 1;
    const results = w === 0 ? [1, 0] : [0, 1];
    return {
      seed, ...(rep ? { rep } : {}), agents: [agent, agent], scores: results, results, winner: w, reason: "win", plies: 4,
      actors: [-1, 0, -1, 1], branching: [3, 3], evalTrace: [], searchTrace: [null, 0.5, null, 0.5],
    };
  });
}

describe("duplicate luck (skill games)", () => {
  /** Duplicate pairs: seed i, strong in seat 0 then in seat 1. `decide(seat0Lucky, strongSeat)` gives seat 0's result. */
  function pairs(n: number, decide: (lucky: boolean, strongSeat: number, rng: Rng) => number): GameRecord[] {
    const rng = makeRng(17);
    return Array.from({ length: 2 * n }, (_, k) => {
      const seed = Math.floor(k / 2), strongSeat = k % 2, lucky = seed % 3 !== 0;
      const y = decide(lucky, strongSeat, rng);
      const agents = strongSeat === 0 ? ["ab2", "random"] : ["random", "ab2"];
      return {
        seed, agents, scores: [y, 1 - y], results: [y, 1 - y], winner: y === 1 ? 0 : 1, reason: "win", plies: 2,
        actors: [-1, 0], branching: [2], evalTrace: [], searchTrace: [null, 0.5],
      };
    });
  }
  const dup = (rs: GameRecord[]) => mean(getMetric("duplicateLuck").values(rs, { strong: "ab2" }));

  it("is 1 when the dice decide whoever has them and −1 when the stronger player always wins", () => {
    expect(dup(pairs(300, (lucky) => (lucky ? 1 : 0)))).toBeCloseTo(1, 6);
    expect(dup(pairs(300, (_lucky, strong) => (strong === 0 ? 1 : 0)))).toBeCloseTo(-1, 6);
    // Coin flips: a skill score near ½ that luck does not explain.
    expect(Math.abs(dup(pairs(300, (_l, _s, rng) => (rng() < 0.5 ? 1 : 0))))).toBeLessThan(0.15);
  });
});

describe("luck stage in sweeps", () => {
  const exp = parseExperiment({
    name: "t", description: "", family: "race", base: "race24",
    axes: [{ name: "x", values: [{ label: "a" }, { label: "b", set: { hitting: false } }] }],
    selfPlay: { agents: ["greedy", "ab1"], games: 20 },
    luck: { seeds: 12, replicates: 3 },
  });
  const variants = expandVariants(exp);

  it("plays seeds × replicates per variant and strength, on their own seeds", async () => {
    expect(plannedGames(exp, variants.length).luck).toBe(2 * 2 * 12 * 3);
    const log: Job[] = [];
    const run = async (jobs: Job[]) => {
      log.push(...jobs);
      return jobs.map((j) => {
        const r = luckRecords(makeRng(j.seed * 7 + (j.rep ?? 0)), j.agents[0], 1, 1, 0.8, j.seed)[0];
        return { ...r, ...(j.rep ? { rep: j.rep } : {}) };
      });
    };
    const { records, report } = await runExperiment(exp, variants, parseBrief({ name: "none", metrics: {} }), run, { seed: 1000 });
    const luck = records.filter((r) => r.kind === "luck");
    expect(luck).toHaveLength(2 * 2 * 12 * 3);
    const one = luck.filter((r) => r.variant === 1 && r.agents[0] === "ab1");
    expect(new Set(one.map((r) => r.seed)).size).toBe(12);
    expect(one.filter((r) => r.seed === 1000 + SEED_OFFSETS.luck).map((r) => r.rep ?? 0)).toEqual([0, 1, 2]);
    // Same chance seeds for every variant and strength (common random numbers).
    const seedsOf = (v: number, a: string) => luck.filter((r) => r.variant === v && r.agents[0] === a).map((r) => r.seed);
    expect(seedsOf(0, "greedy")).toEqual(seedsOf(1, "ab1"));
    const c = report.variants[1].conditions.find((x) => x.key === "ab1")!;
    expect(c.luckGames).toBe(36);
    expect(c.games).toBe(20);
    expect(c.estimates.luckShare.n).toBe(12);
    expect(Number.isFinite(c.estimates.luckShare.value)).toBe(true);
  });

  it("confirms a luck finding on fresh luck-stage seeds, not on self-play", () => {
    const vs = [{ name: "a", labels: {} }];
    const tagged = (kind: TaggedRecord["kind"], rs: GameRecord[]) => rs.map((r) => ({ ...r, variant: 0, kind }));
    const brief = parseBrief({ name: "luck", metrics: { luckShare: { max: 0.3, flag: "LUCKY" } } });
    const self = tagged("self", luckRecords(makeRng(1), "ab2", 60, 1, 0));
    const luck = tagged("luck", luckRecords(makeRng(2), "ab2", 200, 4, 0.9, 400_000));
    const before = analyzeSweep({ variants: vs, baseline: 0, agents: ["ab2"], brief, alpha: 0.05, seed: 1, records: [...self, ...luck] });
    const est = before.variants[0].conditions[0].estimates.luckShare;
    expect(est.value).toBeGreaterThan(0.6); // true share 0.81
    expect(before.findings[0].label).toMatch(/LUCKY/);
    expect(before.pendingConfirmations).toEqual([{ variant: 0, key: "ab2", stage: "luck" }]);
    // Self-play confirmation games don't confirm a luck finding.
    const selfConfirm = tagged("confirm", luckRecords(makeRng(3), "ab2", 120, 1, 0));
    const still = analyzeSweep({ variants: vs, baseline: 0, agents: ["ab2"], brief, alpha: 0.05, seed: 1, records: [...self, ...luck, ...selfConfirm] });
    expect(still.findings[0].status).toBe("unconfirmed");
    const confirmLuck = tagged("confirm-luck", luckRecords(makeRng(4), "ab2", 200, 4, 0.9, 700_000));
    const after = analyzeSweep({ variants: vs, baseline: 0, agents: ["ab2"], brief, alpha: 0.05, seed: 1, records: [...self, ...luck, ...confirmLuck] });
    expect(after.findings[0].status).toBe("confirmed");
    expect(after.findings[0].confirmation!.games).toBe(800);
    expect(after.variants[0].conditions[0].confirmation!.luckGames).toBe(800);
    expect(after.pendingConfirmations).toEqual([]);
    // The metric's estimate is the mean of per-seed jackknife values.
    const def = getMetric("luckShare");
    expect(estimate(def, def.values(luck, {})).value).toBeCloseTo(est.value, 12);
  });
});
