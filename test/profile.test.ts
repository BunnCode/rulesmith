import { describe, expect, it } from "vitest";
import { raceOutcome, type RuleProfile } from "../src/core/profile.js";
import { getFamily, resolveRules } from "../src/games/registry.js";
import { duelProfile } from "../src/games/duel/profile.js";
import type { DuelRules } from "../src/games/duel/rules.js";

const section = (p: RuleProfile, id: string) => p.sections.find((s) => s.id === id)!;
const duel = (preset: string, over: Partial<DuelRules> = {}): DuelRules => ({ ...resolveRules("duel", preset), ...over });
/** Own-turn-t row of the resource table: [turn, P1 mean, P1 on curve, P1 2+ behind, P2 mean, P2 on curve, P2 2+ behind]. */
const devRow = (p: RuleProfile, t: number) => section(p, "resources").table!.rows[t - 1] as number[];

describe("race between players who don't interact", () => {
  it("gives the first mover the ties", () => {
    const r = raceOutcome([0.5, 0.5], [0.5, 0.5]);
    expect(r.first).toBeCloseTo(0.75);
    expect(r.second).toBeCloseTo(0.25);
    expect(r.neither).toBeCloseTo(0);
    // First: turn 2 or never; second: turn 1 or never. First wins 0.5 × 0.5, second 0.5.
    expect(raceOutcome([0, 0.5], [0.5]).firstShare).toBeCloseTo(1 / 3);
    expect(raceOutcome([0.2], [0.2]).neither).toBeCloseTo(0.8 * 0.8);
  });
});

describe("duel rule profile", () => {
  it("matches the exact resource-card odds and the compensation ordering", () => {
    const none = { mulligan: "none" as const };
    const both = duelProfile(duel("blockade", none), { samples: 20 });
    // docs/measurement-strategy.md §6: on curve at own turn 4 with the default compensation, 21% / 44%.
    expect(devRow(both, 4)[2]).toBeCloseTo(0.21, 1);
    expect(devRow(both, 4)[5]).toBeCloseTo(0.44, 1);
    const fair = duelProfile(duel("blockade", { ...none, firstPlayerSkipsDraw: false, secondPlayerExtraCards: 0 }), { samples: 20 });
    for (let t = 1; t <= 8; t++) expect(devRow(fair, t)[2]).toBeCloseTo(devRow(fair, t)[5], 9);
    expect(devRow(both, 4)[2]).toBeLessThan(devRow(fair, 4)[2]);
    expect(devRow(both, 4)[5]).toBeGreaterThan(devRow(fair, 4)[5]);
    // Any card as a resource, or a steady gain: always on curve.
    for (const p of [duelProfile(duel("skirmish"), { samples: 20 }), duelProfile(duel("steady"), { samples: 20 })]) {
      for (let t = 1; t <= 4; t++) { expect(devRow(p, t)[2]).toBeCloseTo(1, 9); expect(devRow(p, t)[5]).toBeCloseTo(1, 9); }
    }
  });

  it("finds inert keywords and effects", () => {
    const text = (p: RuleProfile) => (section(p, "lint").items ?? []).map((i) => i.text).join("\n");
    expect(text(duelProfile(duel("colours"), { samples: 20 }))).toMatch(/acrossUnit .*Sentry/);
    expect(text(duelProfile(duel("lanes", { seats: ["control", "control"] }), { samples: 20 }))).not.toMatch(/acrossUnit/);
    expect(text(duelProfile(duel("blockade", { seats: ["control", "midrange"] }), { samples: 20 }))).toMatch(/guard does nothing under blocks/);
    expect(text(duelProfile(duel("skirmish", { seats: ["control", "midrange"] }), { samples: 20 }))).not.toMatch(/guard does nothing/);
  });

  it("predicts the first-player share from the goldfish clocks, reproducibly", () => {
    const share = (r: DuelRules) => section(duelProfile(r, { samples: 150 }), "goldfish").predictions![0].value;
    const a = share(duel("steady"));
    expect(share(duel("steady"))).toBe(a);
    // Compensation helps the second player; without it the first player is ahead.
    const off = { firstPlayerSkipsDraw: false, secondPlayerExtraCards: 0 };
    expect(share(duel("skirmish", off))).toBeGreaterThan(share(duel("skirmish")));
    expect(share(duel("skirmish", off))).toBeGreaterThan(0.5);
  });

  it("is quick enough for the ruleset editor", () => {
    for (const name of Object.keys(getFamily("duel").presets)) {
      const p = getFamily("duel").profile!(resolveRules("duel", name));
      expect(p.sections.length).toBeGreaterThanOrEqual(5);
      expect(p.ms).toBeLessThan(4000); // ~0.15 s alone; generous because test files run in parallel
    }
  });
});
