import { describe, expect, it } from "vitest";
import type { Game, Outcome } from "../src/core/game.js";
import { alphaBetaAgent, greedyAgent, mctsAgent } from "../src/agents/agents.js";
import { deriveSeed, makeRng } from "../src/core/rng.js";

/**
 * Tiny Nim: take 1 or 2 stones, taking the last stone wins. Terminal states keep the
 * mover as currentPlayer (unlike chess), which catches perspective bugs in search.
 */
interface NimState { stones: number; toMove: number; winner: number | null }
const nim: Game<NimState, number> = {
  name: "nim",
  numPlayers: 2,
  initialState: () => ({ stones: 7, toMove: 0, winner: null }),
  currentPlayer: (s) => s.toMove,
  legalMoves: (s) => (s.winner !== null ? [] : [1, 2].filter((k) => k <= s.stones)),
  applyMove: (s, k) => {
    const stones = s.stones - k;
    return stones === 0
      ? { stones, toMove: s.toMove, winner: s.toMove }
      : { stones, toMove: 1 - s.toMove, winner: null };
  },
  outcome: (s): Outcome | null => (s.winner === null ? null : { winner: s.winner, reason: "last-stone" }),
  moveToString: (_, k) => `take${k}`,
};

describe("agents", () => {
  it("search handles terminal states whose currentPlayer is the winner", () => {
    const rng = makeRng(1);
    const s = { stones: 2, toMove: 0, winner: null };
    expect(alphaBetaAgent(1).chooseMove(nim, s, rng)).toBe(2);
    expect(greedyAgent.chooseMove(nim, s, rng)).toBe(2);
    expect(mctsAgent(200).chooseMove(nim, s, rng)).toBe(2);
  });

  it("alpha-beta plays Nim perfectly with enough depth", () => {
    // Winning move always leaves a multiple of 3.
    for (const stones of [4, 5, 7, 8]) {
      const move = alphaBetaAgent(6).chooseMove(nim, { stones, toMove: 0, winner: null }, makeRng(stones));
      expect((stones - move) % 3).toBe(0);
    }
  });

  it("derived seeds give independent streams", () => {
    const seeds = new Set([0, 1, 2, 3].map((s) => deriveSeed(42, s)));
    expect(seeds.size).toBe(4);
    expect(deriveSeed(42, 1)).toBe(deriveSeed(42, 1));
    expect(deriveSeed(42, 1)).not.toBe(deriveSeed(43, 1));
  });
});
