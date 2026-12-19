import { describe, expect, it } from "vitest";
import { mergeCounts, probeActivation, summarizeActivation } from "../src/analysis/activation.js";
import { resolveRules } from "../src/games/registry.js";

// The rule-activation probe (src/analysis/activation.ts, docs/measurement-strategy.md P7).
describe("rule activation probe", () => {
  const race = (patch: object) => ({ ...resolveRules("race", "dash16"), ...patch });
  const both = (family: string, a: unknown, b: unknown, games = 30) => [
    summarizeActivation(probeActivation(family, a, b, { games })),
    summarizeActivation(probeActivation(family, b, a, { games })),
  ];

  it("finds inert knobs: no game differs at any ply", () => {
    // Safe cells do nothing without hitting.
    for (const s of both("race", race({ hitting: false, safeCells: [] }), race({ hitting: false, safeCells: [4, 8, 12] }))) {
      expect(s.verdict).toBe("inert");
      expect(s.plies).toBeGreaterThan(30 * 10);
    }
    // No line longer than k fits on 3x3 with k = 3, so the overline rule never matters.
    const line3 = resolveRules("lines", "line3");
    for (const s of both("lines", line3, { ...line3, overline: "doesNotWin" })) expect(s.verdict).toBe("inert");
  });

  it("measures how often an active rule matters, and what differs", () => {
    const [ab] = both("race", race({ hitting: true }), race({ hitting: false }));
    expect(ab.verdict).toBe("common");
    expect(ab.gameShare).toBeGreaterThan(0.5);
    expect(ab.kinds.map((k) => k.kind)).toContain("moves"); // a hit is a different move ("4+2>6*")
    // The pie rule only matters on the second player's first turn.
    const line43 = resolveRules("lines", "line43");
    const [pie] = both("lines", line43, { ...line43, pie: true });
    expect(pie.gameShare).toBe(1);
    expect(pie.firstPlyMedian).toBe(1);
  });

  it("finds rule sets that differ from the first ply", () => {
    const [s] = both("lines", resolveRules("lines", "line3"), resolveRules("lines", "line43"), 5);
    expect(s.gameShare).toBe(1);
    expect(s.firstPlyMedian).toBe(0);
  });

  it("ignores data a position stores but never uses", () => {
    // colours: the control deck has guard units, which matter in "targets" combat only.
    const colours = resolveRules("duel", "colours");
    const noGuard = structuredClone(colours);
    for (const c of Object.values(noGuard.cards) as { keywords?: string[] }[]) if (c.keywords) c.keywords = c.keywords.filter((k) => k !== "guard");
    const blocks = (r: typeof colours) => ({ ...r, combat: { ...r.combat, model: "blocks" } });
    expect(both("duel", colours, noGuard, 15)[0].verdict).not.toBe("inert");
    for (const s of both("duel", blocks(colours), blocks(noGuard), 15)) expect(s.verdict).toBe("inert");
  });

  it("gives the same counts in batches as in one run", () => {
    const a = race({ hitting: true }), b = race({ safeCells: [5, 10] });
    const whole = probeActivation("race", a, b, { games: 20, seed: 3 });
    const parts = mergeCounts(probeActivation("race", a, b, { games: 10, seed: 3 }), probeActivation("race", a, b, { games: 10, seed: 3, from: 10 }));
    expect({ ...parts, examples: [] }).toEqual({ ...whole, examples: [] });
  });
});
