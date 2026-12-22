import { describe, expect, it } from "vitest";
import { randomAgent } from "../src/agents/agents.js";
import { DEFAULT_BRIEF } from "../src/analysis/brief.js";
import { analyzeSweep, limitLine } from "../src/analysis/report.js";
import { sanityCheck } from "../src/app/lib/engine.js";
import type { AnyGame } from "../src/core/game.js";
import { playGame } from "../src/sim/runner.js";

const endless = (over: object = {}): AnyGame => ({
  family: "test", name: "endless", numPlayers: 2, initialState: () => 0, actor: (s: number) => s % 2,
  legalMoves: () => [1], applyMove: (s: number, m: number) => s + m, outcome: () => null, moveToString: () => "go", ...over,
});
const play = (g: AnyGame, opts = {}) => playGame(g, [randomAgent, randomAgent], 1, opts);

describe("limits, turns and notes", () => {
  it("stops at 1,000 steps unless the game or the caller says otherwise", () => {
    const long = endless({ maxPlies: 5000, turnOf: (s: number) => 1 + Math.floor(s / 10) });
    expect(play(endless())).toMatchObject({ plies: 1000, reason: "safety-cap" });
    expect("turns" in play(endless())).toBe(false);
    expect(play(long)).toMatchObject({ plies: 5000, turns: 501 });
    expect(play(long, { maxPlies: 50 }).plies).toBe(50);
    expect(sanityCheck(long, 1).games[0].plies).toBe(5000);
  });

  it("says how many games a limit stopped", () => {
    expect(limitLine({ life: 97, "turn-limit": 2, "step-limit": 1 })).toBe("3 of 100 games stopped by a limit (turn-limit 2, step-limit 1)");
    expect(limitLine({ life: 100 })).toBeNull();
  });

  it("reports length in turns, and what is simplified", () => {
    const records = [7, 9, 12].map((turns, seed) => ({ ...play(endless()), seed, turns, variant: 0, kind: "self" as const, agents: ["ab1", "ab1"] }));
    const r = analyzeSweep({ variants: [{ name: "v", labels: {} }], baseline: 0, agents: ["ab1"], brief: DEFAULT_BRIEF, alpha: 0.05, seed: 1, records, notes: ["One fixed list."] });
    expect(r.variants[0].conditions[0].estimates.turnsMedian.value).toBe(9);
    expect(r.notes).toEqual(["One fixed list."]);
  });
});
