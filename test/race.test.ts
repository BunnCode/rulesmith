import { describe, expect, it } from "vitest";
import { agentFromSpec } from "../src/agents/agents.js";
import { solveValue } from "../src/agents/solver.js";
import { chanceDistribution } from "../src/core/game.js";
import { makeGame, resolveRules } from "../src/games/registry.js";
import type { Race, RMove, RState } from "../src/games/race/race.js";
import { getMetric } from "../src/analysis/metrics.js";
import { chanceLuck, playGame } from "../src/sim/runner.js";

const race = (preset: string, patch: object = {}) =>
  makeGame({ family: "race", rules: { ...resolveRules("race", preset), ...patch } }) as Race;

/** Play move texts ("roll 3-5", "S+3>3", …). */
function play(g: Race, texts: string[], s: RState = g.initialState()): RState {
  for (const t of texts) {
    const m = g.legalMoves(s).find((x) => g.moveToString(s, x) === t);
    if (!m) throw new Error(`illegal "${t}"; have ${g.legalMoves(s).map((x) => g.moveToString(s, x)).join(", ")}`);
    s = g.applyMove(s, m);
  }
  return s;
}
const texts = (g: Race, s: RState) => g.legalMoves(s).map((m: RMove) => g.moveToString(s, m));

describe("race rules", () => {
  it("rolls are chance nodes with multinomial weights", () => {
    const g = race("race24");
    const s = g.initialState();
    expect(g.actor(s)).toBe("chance");
    const dist = chanceDistribution(g, s);
    expect(dist.length).toBe(21);
    expect(dist.find((d) => g.moveToString(s, d.move) === "roll 3-5")!.p).toBeCloseTo(2 / 36);
    expect(dist.find((d) => g.moveToString(s, d.move) === "roll 4-4")!.p).toBeCloseTo(1 / 36);
  });

  it("split dice: one decision per die, then the turn passes", () => {
    const g = race("race24");
    let s = play(g, ["roll 2-5"]);
    expect(g.actor(s)).toBe(0);
    expect(texts(g, s)).toEqual(["S+2>2", "S+5>5"]);
    s = play(g, ["S+2>2"], s);
    expect(texts(g, s)).toEqual(["S+5>5", "2+5>7"]);
    s = play(g, ["2+5>7"], s);
    expect(g.actor(s)).toBe("chance");
    expect(s.toMove).toBe(1);
  });

  it("summed dice: one move by the total", () => {
    const g = race("race24", { splitDice: false });
    expect(texts(g, play(g, ["roll 2-5"]))).toEqual(["S+7>7"]);
  });

  it("hitting sends tokens back, except on safe cells", () => {
    const g = race("dash16", { safeCells: [6] });
    let s = play(g, ["roll 4", "S+4>4", "roll 4"]);
    expect(texts(g, s)).toEqual(["S+4>4*"]);
    s = play(g, ["S+4>4*"], s);
    expect(g.view(s).start).toEqual([2, 1]);
    // On a safe cell both stay.
    s = play(g, ["roll 6", "S+6>6", "roll 6", "S+6>6"], s);
    expect(g.view(s).cells[5]).toEqual([{ owner: 0, count: 1 }, { owner: 1, count: 1 }]);
  });

  it("blockades stop the opponent from passing", () => {
    const g = race("dash16", { blockades: true, bonusTurn: "highest" });
    // Player 0 enters on 3, player 1 on 2, player 0 stacks a second token on 3: a blockade.
    let s = play(g, ["roll 3", "S+3>3", "roll 2", "S+2>2", "roll 3", "S+3>3"]);
    expect(g.view(s).cells[2]).toEqual([{ owner: 0, count: 2 }]);
    // Player 1 rolls 4: 2→6 and S→4 would both pass cell 3, so the turn passes unplayed.
    expect(texts(g, play(g, ["roll 1"], s))).toEqual(["S+1>1"]); // 2→3 would land on it
    s = play(g, ["roll 4"], s);
    expect(g.actor(s)).toBe("chance");
    expect(s.toMove).toBe(0);
  });

  it("exact finish and entry rolls", () => {
    const g = race("dash16", { exactFinish: true, tokens: 1, trackLength: 4, hitting: false });
    let s = play(g, ["roll 3", "S+3>3", "roll 1", "S+1>1"]);
    s = play(g, ["roll 5"], s); // 3 + 5 overshoots: no move, turn passes
    expect(s.toMove).toBe(1);
    const e = race("dash16", { enterOn: "highest" });
    const s2 = play(e, ["roll 5"]);
    expect(e.actor(s2)).toBe("chance"); // cannot enter on a 5
    expect(texts(e, play(e, ["roll 6"]))).toEqual(["S+6>6"]);
  });

  it("bonus turns on doubles", () => {
    const g = race("race24", { bonusTurn: "doubles" });
    const s = play(g, ["roll 3-3", "S+3>3", "3+3>6"]);
    expect(g.actor(s)).toBe("chance");
    expect(s.toMove).toBe(0);
  });
});

describe("luck", () => {
  it("averages to zero over a roll's outcomes and is zero-sum for two players", () => {
    const g = race("race24");
    const s = play(g, ["roll 2-5", "S+2>2", "S+5>5"]);
    let mean = 0;
    for (const { move, p } of chanceDistribution(g, s)) {
      const l = chanceLuck(g, s, g.applyMove(s, move))!;
      expect(l[0] + l[1]).toBeCloseTo(0);
      mean += p * l[0];
    }
    expect(mean).toBeCloseTo(0, 10);
  });

  it("is recorded per chance ply and feeds luckyWinRate", () => {
    const g = race("race24");
    const recs = Array.from({ length: 200 }, (_, i) => playGame(g, [agentFromSpec("greedy"), agentFromSpec("greedy")], 100 + i));
    for (const r of recs) expect(r.luck!.length).toBe(r.actors.filter((a) => a === -1).length);
    const v = getMetric("luckyWinRate").values(recs, {});
    expect(v.length).toBe(recs.filter((r) => r.winner !== null).length);
    // A dice race: the luckier player wins more often than not (baselines/m1d: 59% [54–65] for greedy).
    expect(v.reduce((a, b) => a + b, 0) / v.length).toBeGreaterThan(0.5);
  });
});

describe("expectimax ground truth on a tiny race", () => {
  it("the solver handles chance; ab agents at full depth match it", () => {
    const g = race("dash16", { trackLength: 5, tokens: 1, faces: 3, hitting: true, maxTurns: 60 });
    const v = solveValue(g, g.initialState());
    expect(v).toBeGreaterThan(0.5); // moving first is an edge in a pure race
    expect(v).toBeLessThan(1);
    const n = 400;
    let p0 = 0;
    for (let i = 0; i < n; i++) p0 += playGame(g, [agentFromSpec("perfect"), agentFromSpec("perfect")], 7000 + i).results[0];
    expect(Math.abs(p0 / n - v)).toBeLessThan(0.08);
  });
});
