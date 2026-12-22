import { describe, expect, it } from "vitest";
import { agentFromSpec } from "../src/agents/agents.js";
import type { ContentLog } from "../src/core/content.js";
import { makeRng, shuffle } from "../src/core/rng.js";
import { parseBrief, DEFAULT_BRIEF } from "../src/analysis/brief.js";
import { contentOf } from "../src/analysis/cards.js";
import { entropy, maxEntNash } from "../src/analysis/nash.js";
import { analyzeSweep, type AnalyzeInput, type TaggedRecord } from "../src/analysis/report.js";
import { runExperiment, SEED_OFFSETS, type Job } from "../src/experiments/driver.js";
import { applyOps, expandVariants, metaSeating, metaStageGames, parseExperiment, plannedGames } from "../src/experiments/experiment.js";
import type { DMove, DState, Duel } from "../src/games/duel/duel.js";
import { duelContent } from "../src/games/duel/content.js";
import { vanillaStats } from "../src/games/duel/family.js";
import { getFamily, makeGame, parseRules, resolveRules } from "../src/games/registry.js";
import { replayMoves } from "../src/sim/replay.js";
import { playGame, type GameRecord } from "../src/sim/runner.js";

/** Antisymmetric payoff from the upper triangle (row beats column by x). */
function anti(m: number, upper: Record<string, number>): number[][] {
  const A = Array.from({ length: m }, () => new Array<number>(m).fill(0));
  for (const [k, x] of Object.entries(upper)) {
    const [i, j] = k.split(",").map(Number);
    A[i][j] = x;
    A[j][i] = -x;
  }
  return A;
}
const close = (p: number[], q: number[], eps = 1e-4) => p.forEach((x, i) => expect(x).toBeCloseTo(q[i], -Math.log10(eps)));

describe("maximum-entropy Nash equilibrium", () => {
  it("solves the textbook cases", () => {
    close(maxEntNash(anti(3, { "0,1": 0.5, "1,2": 0.5, "0,2": -0.5 })), [1 / 3, 1 / 3, 1 / 3]); // rock-paper-scissors
    close(maxEntNash(anti(3, { "0,1": 0.3, "0,2": 0.2, "1,2": 0.1 })), [1, 0, 0]); // a dominant entry
    close(maxEntNash(anti(3, {})), [1 / 3, 1 / 3, 1 / 3]); // all ties: every mix is optimal, the uniform one has most entropy
    // Generalised RPS [[0, a, −b], [−a, 0, c], [b, −c, 0]]: p ∝ (c, b, a).
    close(maxEntNash(anti(3, { "0,1": 0.1, "0,2": -0.2, "1,2": 0.3 })), [3 / 6, 2 / 6, 1 / 6]);
    // An entry that loses to everything is left out.
    close(maxEntNash(anti(4, { "0,1": 0.5, "1,2": 0.5, "0,2": -0.5, "0,3": 0.1, "1,3": 0.1, "2,3": 0.1 })), [1 / 3, 1 / 3, 1 / 3, 0]);
  });

  it("picks the most diverse of many equilibria", () => {
    // 0 and 1 tie; 2 beats 1 by b and loses to 0 by a. Equilibria: (1 − q, q, 0) with q ≤ a/(a+b).
    close(maxEntNash(anti(3, { "0,2": 0.1, "1,2": -0.3 })), [0.75, 0.25, 0]); // q capped at 0.25
    close(maxEntNash(anti(3, { "0,2": 0.3, "1,2": -0.1 })), [0.5, 0.5, 0]); // the cap (0.75) doesn't bind
  });

  it("returns an equilibrium on random matrices", () => {
    const rng = makeRng(3);
    for (let t = 0; t < 40; t++) {
      const m = 2 + (t % 7);
      const A = Array.from({ length: m }, () => new Array<number>(m).fill(0));
      for (let i = 0; i < m; i++) for (let j = i + 1; j < m; j++) { A[i][j] = (rng() - 0.5) * 0.8; A[j][i] = -A[i][j]; }
      const p = maxEntNash(A);
      expect(p.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
      // No entry does better than ½ (0 here) against the equilibrium mix.
      for (const row of A) expect(row.reduce((a, x, j) => a + x * p[j], 0)).toBeLessThan(1e-4);
      expect(Math.exp(entropy(p))).toBeGreaterThanOrEqual(1 - 1e-9);
    }
  });
});

/**
 * Synthetic meta records: for every seed and pair a < b, a plays first then second; a wins
 * with probability P[a][b] ± seat. One uniform per game, drawn from the seed's own stream in
 * pair order, so two variants on the same seeds are paired (common random numbers).
 */
function metaRecords(entries: string[], P: number[][], o: {
  seeds: number; seat?: number; agent?: string; variant?: number; kind?: "meta" | "confirm-meta"; salt?: number;
}): TaggedRecord[] {
  const out: TaggedRecord[] = [];
  const base = o.kind === "confirm-meta" ? SEED_OFFSETS["confirm-meta"] : SEED_OFFSETS.meta;
  const seat = o.seat ?? 0;
  const rec = (lineup: string[], seed: number, r0: number): TaggedRecord => ({
    variant: o.variant ?? 0, kind: o.kind ?? "meta", lineup, seed, agents: [o.agent ?? "ab2", o.agent ?? "ab2"],
    results: [r0, 1 - r0], winner: r0 === 1 ? 0 : 1, reason: "life", plies: 30, actors: [], branching: [],
    evalTrace: [], searchTrace: [], scores: null,
  });
  for (let k = 0; k < o.seeds; k++) {
    const rng = makeRng(base + k + 1_000_003 * (o.salt ?? 0));
    for (let a = 0; a < entries.length; a++) {
      for (let b = a + 1; b < entries.length; b++) {
        const first = rng() < P[a][b] + seat ? 1 : 0; // a seated first
        const second = rng() < P[a][b] - seat ? 1 : 0; // a seated second
        out.push(rec([entries[a], entries[b]], base + k, first));
        out.push(rec([entries[b], entries[a]], base + k, 1 - second));
      }
    }
  }
  return out;
}

const E3 = ["rock", "paper", "scissors"];
const RPS = [[0.5, 0.8, 0.2], [0.2, 0.5, 0.8], [0.8, 0.2, 0.5]];
const DOM = [[0.5, 0.65, 0.65], [0.35, 0.5, 0.5], [0.35, 0.5, 0.5]];

function input(records: TaggedRecord[], over: Partial<AnalyzeInput> = {}): AnalyzeInput {
  return {
    variants: [{ name: "base", labels: {} }], baseline: 0, agents: ["ab2"], brief: DEFAULT_BRIEF, alpha: 0.05, seed: 1,
    records, meta: { entries: E3, noun: "deck" }, ...over,
  };
}

describe("meta analysis", () => {
  it("measures matchups with the seat advantage cancelled, and finds the meta", () => {
    const rep = analyzeSweep(input(metaRecords(E3, RPS, { seeds: 300, seat: 0.1 })));
    const c = rep.meta!.variants[0].conditions[0];
    expect(c.games).toBe(300 * 3 * 2);
    expect(c.matrix[0][1]).toBeCloseTo(0.8, 1);
    expect(c.matrix[1][0]).toBeCloseTo(1 - c.matrix[0][1], 12);
    const rp = c.pairs.find((p) => p.a === 0 && p.b === 1)!;
    expect(rp.n).toBe(300);
    expect(rp.aFirst - rp.aSecond).toBeGreaterThan(0.1); // true seat swing 0.2
    expect(c.firstSeat.value).toBeGreaterThan(0.55); // true 0.6
    for (const d of c.decks) {
      expect(d.field).toBeCloseTo(0.5, 1);
      expect(d.weight).toBeGreaterThan(0.2);
      expect(d.support).toBeGreaterThan(0.9);
      expect(d.rating).toBeCloseTo(0.5, 3);
    }
    expect(c.nash!.diversity).toBeGreaterThan(2.8);
    expect(c.nash!.bootstrap).toBe(200);
    expect(c.nash!.seeds).toBe(300);
    // Every matchup is 80/20: lopsided against the default band (0.3–0.7).
    const flags = rep.findings.filter((f) => f.kind === "meta");
    expect(flags.map((f) => f.metric)).toEqual(["matchup", "matchup", "matchup"]);
    expect(flags.map((f) => f.subject).sort()).toEqual(["paper vs scissors", "rock vs paper", "rock vs scissors"]);
    expect(flags.find((f) => f.subject === "rock vs scissors")!.label).toBe("LOPSIDED-MATCHUP (scissors over rock)");
    expect(flags.every((f) => f.status === "unconfirmed")).toBe(true);
    expect(rep.pendingConfirmations).toEqual([{ variant: 0, key: "ab2", stage: "meta" }]);
  });

  it("confirms meta flags on confirm-meta records; one strength stays a hypothesis", () => {
    const records = [...metaRecords(E3, RPS, { seeds: 300 }), ...metaRecords(E3, RPS, { seeds: 300, kind: "confirm-meta" })];
    const rep = analyzeSweep(input(records));
    const flags = rep.findings.filter((f) => f.kind === "meta");
    expect(flags).toHaveLength(3);
    for (const f of flags) {
      expect(f.status).toBe("confirmed");
      expect(f.confirmation!.games).toBe(600);
      expect(f.grade).toBe("D");
      expect(f.scope).toBe("single strength (ab2)");
    }
    expect(rep.pendingConfirmations).toEqual([]);
    expect(rep.meta!.variants[0].conditions[0].confirmation!.games).toBe(1800);
  });

  it("grades a meta finding C when two strengths agree", () => {
    const agents = ["ab2", "ab3"];
    const records = agents.flatMap((agent, s) => [
      ...metaRecords(E3, RPS, { seeds: 1500, agent, salt: s }),
      ...metaRecords(E3, RPS, { seeds: 1500, agent, salt: s, kind: "confirm-meta" }),
    ]);
    const rep = analyzeSweep(input(records, { agents }));
    const conv = rep.meta!.variants[0].convergence;
    expect(conv.map((c) => c.metric).sort()).toEqual(["deck", "deck", "deck", "matchup", "matchup", "matchup"]);
    expect(conv.every((c) => c.verdict === "converged")).toBe(true);
    const f = rep.findings.filter((x) => x.kind === "meta" && x.condition === "ab3");
    expect(f).toHaveLength(3);
    for (const x of f) {
      expect(x.scope).toBe("all strengths");
      expect(x.grade).toBe("C");
      expect(Object.keys(x.byStrength!)).toEqual(agents);
    }
  });

  it("flags a dominant entry and an overpowered one; the meta collapses to it", () => {
    const rep = analyzeSweep(input(metaRecords(E3, DOM, { seeds: 400 })));
    const c = rep.meta!.variants[0].conditions[0];
    expect(c.decks[0].weight).toBeGreaterThan(0.99);
    expect(c.nash!.diversity).toBeLessThan(1.05);
    expect(c.decks[0].rating).toBeCloseTo(0.5, 6);
    expect(c.decks[1].rating!).toBeLessThan(0.45);
    const labels = rep.findings.map((f) => f.label).sort();
    expect(labels).toEqual(["DOMINANT-DECK (rock)", "OVERPOWERED-DECK (rock)"]);
    expect(rep.findings.find((f) => f.metric === "dominance")!.sweep.value).toBeCloseTo(Math.min(c.matrix[0][1], c.matrix[0][2]), 12);
    // Briefs without meta bands still flag dominance.
    const plain = analyzeSweep(input(metaRecords(E3, DOM, { seeds: 400 }), { brief: parseBrief({ name: "x", metrics: {} }) }));
    expect(plain.findings.map((f) => f.label)).toEqual(["DOMINANT-DECK (rock)"]);
  });

  it("tests field scores against the baseline variant paired by seed (ban tests)", () => {
    const nerfed = [[0.5, 0.55, 0.55], [0.45, 0.5, 0.5], [0.45, 0.5, 0.5]];
    const records = [...metaRecords(E3, DOM, { seeds: 300 }), ...metaRecords(E3, nerfed, { seeds: 300, variant: 1 })];
    const rep = analyzeSweep(input(records, {
      variants: [{ name: "base", labels: { ban: "none" } }, { name: "ban", labels: { ban: "card" } }],
      brief: parseBrief({ name: "x", metrics: {} }),
    }));
    const d = rep.meta!.variants[1].conditions[0].decks[0].diff!;
    expect(d.diff).toBeCloseTo(-0.1, 1);
    expect(d.significant).toBe(true);
    // Common random numbers: the paired interval is much narrower than an unpaired one.
    const width = (v: number) => { const ci = rep.meta!.variants[v].conditions[0].decks[0].ci; return ci[1] - ci[0]; };
    expect(d.ci[1] - d.ci[0]).toBeLessThan(0.6 * Math.hypot(width(0), width(1)));
    const f = rep.findings.find((x) => x.metric === "deckVsBaseline" && x.subject === "rock")!;
    expect(f.label).toBe("rock weaker than in the baseline");
    expect(f.direction).toBe("low");
    // Both variants' meta stages need a confirmation run (the difference is re-tested on fresh seeds of both).
    expect(rep.pendingConfirmations.map((p) => `${p.variant}|${p.key}|${p.stage}`).sort()).toEqual(["0|ab2|meta", "1|ab2|meta"]);
  });

  it("is independent of record order, and waits for complete seeds", () => {
    const records = metaRecords(E3, RPS, { seeds: 120, seat: 0.1 });
    const a = analyzeSweep(input(records));
    const b = analyzeSweep(input(shuffle(makeRng(9), [...records])));
    expect(JSON.stringify(b.meta)).toBe(JSON.stringify(a.meta));
    // A seed with one seating only is left out of the matrix (it would carry the seat advantage).
    const c = analyzeSweep(input(records.slice(0, -1))).meta!.variants[0].conditions[0];
    expect(c.pairs.find((p) => p.a === 1 && p.b === 2)!.n).toBe(119);
    expect(c.decks[1].n).toBe(119);
  });
});

describe("meta stage in experiments", () => {
  const exp = parseExperiment({
    name: "meta-test", description: "", family: "duel", base: "skirmish",
    axes: [{ name: "x", values: [{ label: "a" }] }],
    selfPlay: { agents: ["random", "greedy"], games: 0 },
    meta: { entries: ["aggro", "control", "swarm"], games: 3 },
    confirm: { enabled: false },
  });
  const variants = expandVariants(exp);

  it("plans and schedules both seatings of every pair on shared seeds, seed by seed", async () => {
    expect(metaStageGames(3, 3, false)).toBe(3 * 4); // odd games round up to whole seat pairs
    expect(plannedGames(exp, 1).meta).toBe(2 * 12);
    expect(metaSeating("a", "b", 3)).toEqual({ lineup: ["b", "a"], seedOffset: 1 });
    const jobs: Job[] = [];
    const run = async (js: Job[]) => {
      jobs.push(...js);
      return js.map((j): GameRecord => ({
        seed: j.seed, agents: j.agents, results: [1, 0], winner: 0, reason: "life", plies: 9, actors: [], branching: [],
        evalTrace: [], searchTrace: [], scores: null,
      }));
    };
    const { records, report } = await runExperiment(exp, variants, DEFAULT_BRIEF, run, { seed: 7 });
    expect(jobs).toHaveLength(24);
    const lineups = jobs.slice(0, 12).map((j) => j.meta!.lineup!.join("-"));
    expect(lineups.slice(0, 6)).toEqual(["aggro-control", "aggro-swarm", "control-swarm", "control-aggro", "swarm-aggro", "swarm-control"]);
    for (const j of jobs) expect((j.rules as { seats: string[] }).seats).toEqual(j.meta!.lineup);
    expect(jobs.slice(0, 6).every((j) => j.seed === 7 + SEED_OFFSETS.meta)).toBe(true);
    expect(jobs[6].seed).toBe(7 + SEED_OFFSETS.meta + 1);
    expect(records.every((r) => r.kind === "meta" && r.lineup?.length === 2)).toBe(true);
    // The first seat always wins here: every matchup is even once seatings are paired.
    const c = report.meta!.variants[0].conditions.find((x) => x.agent === "greedy")!;
    expect(c.pairs.map((p) => p.value)).toEqual([0.5, 0.5, 0.5]);
    expect(c.firstSeat.value).toBe(1);
    expect(report.meta!.entries).toEqual(["aggro", "control", "swarm"]);
  });

  it("validates the meta stage", () => {
    const base = { name: "m", description: "", family: "duel", base: "skirmish", axes: [], selfPlay: { agent: "random", games: 0 } };
    expect(() => parseExperiment(base)).toThrow(/needs a meta stage/);
    expect(() => parseExperiment({ ...base, family: "race", base: "race24", meta: { games: 2 } })).toThrow(/no per-seat entries/);
    expect(() => expandVariants(parseExperiment({ ...base, meta: { games: 2, entries: ["aggro", "nope"] } }))).toThrow(/no deck "nope"/);
    expect(() => expandVariants(parseExperiment({ ...base, meta: { games: 2, entries: ["aggro", "aggro"] } }))).toThrow(/listed twice/);
    // Default entries: every deck of the base ruleset.
    expect(plannedGames(parseExperiment({ ...base, meta: { games: 2 } }), 1, undefined, 6).meta).toBe(15 * 2);
  });
});

describe("duel content parser", () => {
  it("reads deals, draws, casts and resource plays as the engine made them, on every preset", () => {
    for (const name of Object.keys(getFamily("duel").presets)) {
      const g = makeGame({ family: "duel", rules: resolveRules("duel", name) }) as Duel;
      for (let k = 0; k < 3; k++) {
        const r = playGame(g, [agentFromSpec("random"), agentFromSpec("random")], 11 + k, { recordMoves: true });
        const { states, played } = replayMoves(g, r.moves!);
        const want: ContentLog = { opening: [[], []], drawn: [[], []], played: [[], []], other: [[], []] };
        const decided = [false, false];
        const firstHand: string[][] = [[], []];
        played.forEach((m: DMove, i) => {
          const s: DState = states[i];
          const a = r.actors[i];
          if (a >= 0 && !decided[a]) firstHand[a] = s.sides[a].hand.map((c) => g.cards[c].name);
          if (m.k === "draw") {
            const p = (s.queue[0] as { p: number }).p;
            (decided[p] ? want.drawn : want.opening)[p].push(g.cards[m.c].name);
          }
          if (a < 0) return;
          decided[a] = true;
          if (m.k === "play") want.played[a].push(g.cards[m.c].name);
          if (m.k === "res") want.other[a].push(g.cards[m.c].name);
        });
        const got = duelContent(r.moves!, r.actors);
        expect(got, `${name} game ${k}`).toEqual(want);
        // The opening deal is the hand each player held at their first decision.
        for (const p of [0, 1]) expect([...got.opening[p]].sort()).toEqual([...firstHand[p]].sort());
        expect(got.played[0].length + got.played[1].length).toBeGreaterThan(0);
        // Analysis reads it through the family, once per record.
        const tagged = { ...r, variant: 0, kind: "self" as const };
        expect(contentOf("duel", tagged)).toEqual(got);
        expect(contentOf("duel", tagged)).toBe(contentOf("duel", tagged));
      }
    }
  });
});

describe("ban test transform", () => {
  const skirmish = resolveRules("duel", "skirmish");
  const ban = (args: Record<string, unknown>) => parseRules("duel", applyOps("duel", skirmish, [{ transform: "banCard", args }]));
  const size = (d: Record<string, number>) => Object.values(d).reduce((a, b) => a + b, 0);

  it("replaces a card with a plain unit of the same cost, keeping deck size and curve", () => {
    const r = ban({ card: "Blast", deck: "aggro" });
    expect(r.decks.aggro.Blast).toBeUndefined();
    expect(r.decks.aggro["Vanilla 3"]).toBe(2);
    expect(r.decks.midrange.Blast).toBe(2);
    expect(size(r.decks.aggro)).toBe(size(skirmish.decks.aggro));
    expect(r.cards["Vanilla 3"]).toMatchObject({ type: "unit", cost: 3, attack: 3, health: 4, keywords: [], effects: [] });
    // Fitted on the pool's plain units (about 2 × cost + 1 stats here).
    expect(vanillaStats(skirmish, 4)).toEqual({ attack: 4, health: 5 });
  });

  it("bans from every deck, or replaces with a named card or nothing; refuses bans that change nothing", () => {
    const all = ban({ card: "Spark" });
    for (const d of Object.keys(all.decks)) expect(all.decks[d].Spark).toBeUndefined();
    expect(ban({ card: "Spark", deck: "burn", replaceWith: "Hound" }).decks.burn.Hound).toBe(3);
    expect(size(ban({ card: "Spark", deck: "burn", replaceWith: "none" }).decks.burn)).toBe(21);
    expect(() => ban({ card: "Nope" })).toThrow(/unknown card/);
    expect(() => ban({ card: "Colossus", deck: "aggro" })).toThrow(/no deck "aggro" has "Colossus"/);
    expect(() => ban({ card: "Spark", replaceWith: "Spark" })).toThrow(/itself/);
  });
});

describe("card impact", () => {
  it("estimates the opening-deal effect of a card, and reports seen/played results as associations", () => {
    const rng = makeRng(5);
    const records: TaggedRecord[] = [];
    for (let k = 0; k < 4000; k++) {
      const lineup = k % 2 ? ["A", "B"] : ["B", "A"];
      const pA = lineup.indexOf("A");
      const ace = rng() < 0.4, dud = rng() < 0.4;
      const win = rng() < 0.4 + (ace ? 0.2 : 0) + (pA === 0 ? 0.05 : 0) ? 1 : 0;
      const content: ContentLog = { opening: [["Filler"], ["Filler"]], drawn: [[], []], played: [[], []], other: [[], []] };
      if (ace) { content.opening[pA].push("Ace"); content.played[pA].push("Ace"); }
      if (dud) content.opening[pA].push("Dud");
      const results = pA === 0 ? [win, 1 - win] : [1 - win, win];
      records.push({
        variant: 0, kind: "meta", lineup, seed: k, agents: ["ab2", "ab2"], results, winner: results[0] ? 0 : 1, reason: "life",
        plies: 20, actors: [], branching: [], evalTrace: [], searchTrace: [], scores: null, content,
      });
    }
    const rep = analyzeSweep(input(records, { family: "duel", meta: undefined }));
    const deck = rep.cards!.conditions[0].decks.find((d) => d.entry === "A")!;
    expect(deck.games).toBe(4000);
    const card = (name: string) => deck.cards.find((c) => c.card === name)!;
    expect(card("Ace").opening!.effect).toBeCloseTo(0.2, 1);
    expect(card("Ace").opening!.significant).toBe(true);
    expect(card("Ace").seen).toBeCloseTo(0.4, 1);
    expect(card("Ace").resultPlayed - card("Ace").resultNotPlayed).toBeGreaterThan(0.1);
    expect(Math.abs(card("Dud").opening!.effect)).toBeLessThan(0.05);
    expect(card("Dud").opening!.significant).toBe(false);
    expect(card("Filler").opening).toBeNull(); // in every opening deal: nothing to compare with
    expect(rep.cards!.tests).toBe(2);
  });
});
