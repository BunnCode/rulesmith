import { describe, expect, it } from "vitest";
import { agentFromSpec } from "../src/agents/agents.js";
import { solveMoves, solveValue } from "../src/agents/solver.js";
import { results, type AnyGame } from "../src/core/game.js";
import { makeGame, resolveRules } from "../src/games/registry.js";
import { SWAP, type Lines, type LState } from "../src/games/lines/lines.js";
import { playGame } from "../src/sim/runner.js";

const lines = (preset: string, patch: object = {}) =>
  makeGame({ family: "lines", rules: { ...resolveRules("lines", preset), ...patch } }) as Lines;

/** Play cells by name ("a1", "swap"). */
function playCells(g: Lines, cells: string[], s: LState = g.initialState()): LState {
  for (const c of cells) {
    const m = g.legalMoves(s).find((x) => g.moveToString(s, x) === c);
    if (m === undefined) throw new Error(`illegal ${c}`);
    s = g.applyMove(s, m);
  }
  return s;
}

/** Plain minimax without pruning or bounds (memoised by position): the reference the solver must agree with. */
function naive(g: AnyGame, s: any, memo = new Map<string, number>()): number {
  const k = g.stateKey!(s);
  const hit = memo.get(k);
  if (hit !== undefined) return hit;
  const a = g.actor(s);
  const v = a === null ? results(g.outcome(s)!)[0]
    : (a === 0 ? Math.max : Math.min)(...g.legalMoves(s).map((m: any) => naive(g, g.applyMove(s, m), memo)));
  memo.set(k, v);
  return v;
}

describe("lines rules", () => {
  it("detects rows, columns and both diagonals", () => {
    const g = lines("line4");
    for (const seq of [
      ["a1", "a4", "b1", "b4", "c1"],        // row
      ["a1", "b1", "a2", "b2", "a3"],        // column
      ["a1", "d1", "b2", "d2", "c3"],        // diagonal
      ["a3", "d1", "b2", "d2", "c1"],        // anti-diagonal
    ]) {
      const s = playCells(g, seq);
      expect(g.outcome(s), seq.join(" ")).toEqual({ scores: [1, 0], reason: "line" });
    }
    expect(g.actor(playCells(g, ["a1", "a4", "b1", "b4"]))).toBe(0);
  });

  it("gravity drops stones to the lowest empty cell", () => {
    const g = lines("drop54");
    let s = g.initialState();
    expect(g.legalMoves(s).map((m) => g.moveToString(s, m))).toEqual(["a1", "b1", "c1", "d1", "e1"]);
    s = playCells(g, ["c1", "c2"], s);
    expect(g.legalMoves(s).map((m) => g.moveToString(s, m))).toContain("c3");
  });

  it("multi-stone turns: one ply per stone, then the turn passes", () => {
    const g = lines("five9", { firstTurnStones: 1, stonesPerTurn: 2 });
    let s = g.initialState();
    expect(g.actor(s)).toBe(0);
    s = playCells(g, ["e5"], s);
    expect(g.actor(s)).toBe(1);
    s = playCells(g, ["a1"], s);
    expect(g.actor(s)).toBe(1);
    s = playCells(g, ["a2"], s);
    expect(g.actor(s)).toBe(0);
  });

  it("pie rule: the second player may take over the opening stone, once", () => {
    const g = lines("line3", { pie: true });
    let s = playCells(g, ["b2"]);
    expect(g.legalMoves(s)).toContain(SWAP);
    s = playCells(g, ["swap"], s);
    expect(s.board[4]).toBe(2);
    expect(g.actor(s)).toBe(0);
    expect(g.legalMoves(s)).not.toContain(SWAP);
    const noSwap = playCells(g, ["b2", "a1"]);
    expect(g.legalMoves(noSwap)).not.toContain(SWAP);
  });

  it("overlines, misère and full boards", () => {
    const exact = lines("five9", { k: 3, overline: "doesNotWin" });
    const s = playCells(exact, ["a1", "a9", "b1", "b9", "d1", "d9", "c1"]);
    expect(exact.outcome(s)).toBeNull(); // a1-d1 is four: not exactly three
    const mis = lines("line4", { misere: true });
    expect(mis.outcome(playCells(mis, ["a1", "a4", "b1", "b4", "c1"]))).toEqual({ scores: [0, 1], reason: "made-line-misere" });
    const g = lines("line3");
    const full = playCells(g, ["a1", "b1", "c1", "b2", "a2", "a3", "c2", "c3", "b3"]);
    expect(g.outcome(full)).toEqual({ scores: [0.5, 0.5], reason: "board-full" });
  });
});

describe("exact solver", () => {
  it("knows the classic answers: 3x3 is a draw, 4x3 with k = 3 is a first-player win", () => {
    expect(solveValue(lines("line3"), lines("line3").initialState())).toBe(0.5);
    const g = lines("line43");
    expect(solveValue(g, g.initialState())).toBe(1);
  });

  it("the pie rule hands a won opening to the second player", () => {
    const g = lines("line43", { pie: true });
    expect(solveValue(g, g.initialState())).toBe(0);
  });

  it("agrees with plain minimax on small boards and every knob", () => {
    const cases: [string, object][] = [
      ["line3", {}], ["line3", { misere: true }], ["line3", { pie: true }],
      ["line3", { gravity: true }], ["line3", { k: 2, stonesPerTurn: 2 }], ["line3", { fullBoard: "firstLoses" }],
    ];
    for (const [p, patch] of cases) {
      const g = lines(p, patch);
      const s = g.initialState();
      const moves = solveMoves(g, s);
      for (const m of moves) expect(m.value, `${p} ${JSON.stringify(patch)} ${m.text}`).toBe(naive(g, g.applyMove(s, m.move)));
    }
  });
});

describe("ground truth: bot-measured seat bias matches the exact solution", () => {
  const selfPlay = (g: AnyGame, spec: string, n: number) =>
    Array.from({ length: n }, (_, i) => playGame(g, [agentFromSpec(spec), agentFromSpec(spec)], 1000 + i));

  it("perfect self-play reproduces the solved value", () => {
    for (const [preset, value] of [["line3", 0.5], ["line43", 1]] as const) {
      const recs = selfPlay(lines(preset), "perfect", 8);
      for (const r of recs) expect(r.results[0]).toBe(value);
    }
  });

  it("deep enough alpha-beta agrees with the solver (draws on 3x3, first player wins 4x3)", () => {
    expect(selfPlay(lines("line3"), "ab9", 6).every((r) => r.winner === null)).toBe(true);
    expect(selfPlay(lines("line43"), "ab6", 6).every((r) => r.winner === 0)).toBe(true);
  });
});
