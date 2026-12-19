import { describe, expect, it } from "vitest";
import type { RuleProfile } from "../src/core/profile.js";
import { getFamily, makeGame, resolveRules } from "../src/games/registry.js";
import { raceBetween, raceProfile, soloRace, type SoloRace } from "../src/games/race/profile.js";
import type { RaceRules } from "../src/games/race/rules.js";
import { solveValue } from "../src/agents/solver.js";
import { agentFromSpec } from "../src/agents/agents.js";
import { playMatch } from "../src/sim/runner.js";

// The race family's rule profile (src/games/race/profile.ts), checked against the exact solver and the engine.
describe("race rule profile", () => {
  const race = (patch: Partial<RaceRules>): RaceRules =>
    resolveRules("race", { name: "t", hitting: false, safeCells: [], maxTurns: 40, trackLength: 6, tokens: 2, dice: 1, faces: 3, ...patch });
  const solo = (r: RaceRules) => soloRace(r) as SoloRace;

  it("reproduces the exact race24 numbers without hitting", () => {
    for (const [splitDice, share, turns] of [[true, 0.621, 11.2], [false, 0.620, 11.4]] as const) {
      const r = resolveRules("race", { ...resolveRules("race", "race24"), hitting: false, splitDice }) as RaceRules;
      const s = solo(r);
      expect(raceBetween(r, s.best, s.best).firstShare).toBeCloseTo(share, 3);
      expect(s.best.mean).toBeCloseTo(turns, 1);
    }
  });

  it("agrees with the exact game solver, which plays the real engine", () => {
    // Independent of the profile's own move rules, and fully adaptive play: the gap is what
    // "finish as fast as possible on average" gives up, plus any rule the profile got wrong.
    for (const patch of [
      {},
      { trackLength: 6, dice: 2, splitDice: false },
      { trackLength: 5, dice: 2, exactFinish: true },
      { trackLength: 4, dice: 2, enterOn: "highest", bonusTurn: "doubles" },
    ] as Partial<RaceRules>[]) {
      const r = race(patch);
      const s = solo(r);
      const o = raceBetween(r, s.best, s.best);
      const g = makeGame({ family: "race", rules: r }) as any;
      expect(Math.abs(o.first + o.neither / 2 - solveValue(g, g.initialState()))).toBeLessThan(0.001); // 0.1 points
    }
  });

  it("models random moves as the random agent plays them", () => {
    const r = race({ trackLength: 8, dice: 2 });
    const s = solo(r);
    const o = raceBetween(r, s.random, s.random);
    const recs = playMatch(makeGame({ family: "race", rules: r }), agentFromSpec("random"), agentFromSpec("random"), 4000, 1);
    // Seats alternate, so seat 0 is the first mover in every game.
    const first = recs.filter((x) => x.winner === 0).length / recs.length;
    const plies = recs.reduce((a, x) => a + x.plies, 0) / recs.length;
    expect(Math.abs(first - o.first)).toBeLessThan(3 * Math.sqrt(0.25 / recs.length));
    expect(Math.abs(plies - o.plies)).toBeLessThan(0.3);
  });

  it("reports inert rules and races that can never finish", () => {
    const texts = (p: RuleProfile, id: string) => p.sections.find((x) => x.id === id)!.items!.map((i) => `${i.level}: ${i.text}`);
    const allSafe = raceProfile(race({ hitting: true, safeCells: [1, 2, 3, 4, 5, 6] }));
    expect(texts(allSafe, "interaction").some((t) => t.startsWith("warn: Hitting is on, but every cell is safe"))).toBe(true);
    expect(allSafe.sections.find((x) => x.id === "race")!.method).toBe("exact");
    const stuck = raceProfile(race({ dice: 2, splitDice: false, exactFinish: true }));
    expect(texts(stuck, "interaction").some((t) => t.includes("can never finish"))).toBe(true);
    expect(stuck.sections.find((x) => x.id === "race")!.predictions).toBeUndefined();
    const hits = raceProfile(resolveRules("race", "race24"));
    expect(hits.sections.find((x) => x.id === "race")!.method).toBe("model");
  });

  it("is quick enough for the ruleset editor", () => {
    for (const name of Object.keys(getFamily("race").presets)) {
      const p = getFamily("race").profile!(resolveRules("race", name));
      expect(p.sections.length).toBe(3);
      expect(p.ms).toBeLessThan(4000); // ~0.15 s alone (race24); generous because test files run in parallel
    }
  });
});
