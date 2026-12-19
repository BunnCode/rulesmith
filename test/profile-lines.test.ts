import { describe, expect, it } from "vitest";
import { getFamily, resolveRules } from "../src/games/registry.js";
import { findPairing, linesBounds, winningLines } from "../src/games/lines/profile.js";
import { Lines } from "../src/games/lines/lines.js";
import type { LinesRules } from "../src/games/lines/rules.js";
import { solveValue } from "../src/agents/solver.js";

// The lines family's rule profile (src/games/lines/profile.ts): theorems against the exact solver.
// The full check over ~4,300 small rulesets is scripts/measurement/lines-theorem-check.ts.
describe("lines rule profile", () => {
  const lines = (patch: Partial<LinesRules>): LinesRules => resolveRules("lines", { name: "t", width: 3, height: 3, k: 3, ...patch });
  const solve = (r: LinesRules) => { const g = new Lines(r); return solveValue(g, g.initialState()); };

  it("states only bounds the exact search agrees with", () => {
    const cases: [Partial<LinesRules>, string, number | null][] = [
      [{}, "Strategy stealing", null], // 3x3: a draw, and the first player at least draws
      [{ width: 4, pie: true }, "Pie rule", null],
      [{ width: 4, height: 3, gravity: true, pie: true }, "Pie rule", null],
      [{ k: 2, firstTurnStones: 2, stonesPerTurn: 2 }, "Opening win", 1],
      [{ k: 2, firstTurnStones: 2, stonesPerTurn: 2, pie: true }, "Opening win", 1], // the game ends before any swap
      [{ k: 2, stonesPerTurn: 2 }, "Reply win", 0],
      [{ width: 5, height: 2, k: 5 }, "Pairing strategy", 0.5],
      [{ width: 5, height: 2, k: 5, fullBoard: "firstLoses" }, "Pairing strategy", 0],
    ];
    for (const [patch, theorem, settled] of cases) {
      const r = lines(patch);
      const b = linesBounds(r);
      expect(b.applied).toContain(theorem);
      if (settled !== null) expect([b.lo, b.hi]).toEqual([settled, settled]);
      const v = solve(r);
      expect(v).toBeGreaterThanOrEqual(b.lo);
      expect(v).toBeLessThanOrEqual(b.hi);
    }
    // Gravity breaks strategy stealing and the pairing argument; misère breaks all but the pie rule.
    expect(linesBounds(lines({ gravity: true })).applied).toEqual([]);
    expect(linesBounds(lines({ misere: true, pie: true })).applied).toEqual(["Pie rule"]);
  });

  it("finds pairing certificates", () => {
    const six = lines({ width: 6, height: 6, k: 6 });
    const pairs = findPairing(36, winningLines(six).cells)!;
    expect(pairs).toHaveLength(14);
    const used = pairs.flat();
    expect(new Set(used).size).toBe(28);
    winningLines(six).cells.forEach((l, i) => expect(pairs[i].every((c) => l.includes(c))).toBe(true));
    expect(findPairing(9, winningLines(lines({})).cells)).toBeNull();
    // A 36-cell board is far too big to search; the theorems settle it.
    expect(linesBounds(six)).toMatchObject({ lo: 0.5, hi: 0.5 });
  });

  it("solves the small presets and is quick enough for the ruleset editor", () => {
    const want: Record<string, number | undefined> = { line3: 0.5, line43: 1, line4: 1, drop54: 0.5 };
    for (const name of Object.keys(getFamily("lines").presets)) {
      const p = getFamily("lines").profile!(resolveRules("lines", name));
      expect(p.ms).toBeLessThan(4000); // ~0.6 s alone (drop54); generous because test files run in parallel
      const solved = p.sections.find((s) => s.id === "solved");
      expect(solved?.predictions?.find((x) => x.metric === "firstSeatResult")?.value).toBe(want[name]);
    }
  });
});
