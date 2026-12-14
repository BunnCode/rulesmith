import { describe, expect, it } from "vitest";
import { parseBetza } from "../src/games/chesslike/betza.js";
import { Chesslike, averageMobility } from "../src/games/chesslike/chesslike.js";
import { CHESS, MINI6, withRules } from "../src/games/chesslike/rules.js";
import { agentFromSpec, alphaBetaAgent, greedyAgent, randomAgent } from "../src/agents/agents.js";
import { playGame, playMatch } from "../src/sim/runner.js";
import { leadChanges, selfPlayMetrics, wilson } from "../src/sim/metrics.js";

describe("betza", () => {
  it("parses atoms, riders and modifiers", () => {
    expect(parseBetza("N")).toHaveLength(8);
    expect(parseBetza("K")).toHaveLength(8);
    const rook = parseBetza("R");
    expect(rook).toHaveLength(4);
    expect(rook.every((r) => r.maxSteps === Infinity)).toBe(true);
    expect(parseBetza("Q")).toHaveLength(8);
    expect(parseBetza("W3").every((r) => r.maxSteps === 3)).toBe(true);
    const pawn = parseBetza("mfWcfFifmW2");
    expect(pawn.filter((r) => r.canMove && !r.canCapture)).toHaveLength(2);
    expect(pawn.filter((r) => r.canCapture && !r.canMove)).toHaveLength(2);
    expect(pawn.filter((r) => r.initialOnly)).toHaveLength(1);
    expect(parseBetza("flF")).toEqual([expect.objectContaining({ dx: -1, dy: 1 })]);
    expect(() => parseBetza("Xq")).toThrow();
  });

  it("mobility matches known values for chess pieces on 8x8", () => {
    expect(averageMobility(parseBetza("N"), 8, 8)).toBeCloseTo(5.25);
    expect(averageMobility(parseBetza("R"), 8, 8)).toBeCloseTo(14);
    expect(averageMobility(parseBetza("B"), 8, 8)).toBeCloseTo(8.75);
  });
});

describe("chesslike engine", () => {
  const find = (g: Chesslike, s: any, str: string) => {
    const m = g.legalMoves(s).find((m) => g.moveToString(s, m).replace("x", "-") === str);
    if (!m) throw new Error(`no move ${str}; have ${g.legalMoves(s).map((m) => g.moveToString(s, m))}`);
    return m;
  };

  it("has 20 opening moves in chess", () => {
    const g = new Chesslike(CHESS);
    expect(g.legalMoves(g.initialState())).toHaveLength(20);
  });

  it("matches standard chess perft counts (castling/en passant only matter from depth 5)", () => {
    const g = new Chesslike(CHESS);
    const perft = (s: any, d: number): number => {
      const moves = g.legalMoves(s);
      if (d === 1) return moves.length;
      let n = 0;
      for (const m of moves) n += perft(g.applyMove(s, m), d - 1);
      return n;
    };
    const s0 = g.initialState();
    expect([1, 2, 3, 4].map((d) => perft(s0, d))).toEqual([20, 400, 8902, 197281]);
  }, 60000);

  it("rejects setups that overlap the mirrored half on odd-height boards", () => {
    const g = new Chesslike(withRules(MINI6, { height: 7, setup: ["RNBKQR", "PPPPPP", "......", "......"] }));
    expect(() => g.initialState()).toThrow(/overlaps/);
  });

  it("detects fool's mate", () => {
    const g = new Chesslike(CHESS);
    let s = g.initialState();
    for (const mv of ["Pf2-f3", "Pe7-e5", "Pg2-g4", "Qd8-h4"]) s = g.applyMove(s, find(g, s, mv));
    expect(g.outcome(s)).toEqual({ scores: [0, 1], reason: "checkmate" });
    expect(g.actor(s)).toBeNull();
  });

  it("capture-the-king mode ends on royal capture", () => {
    const g = new Chesslike(withRules(CHESS, { checkRule: false }));
    let s = g.initialState();
    for (const mv of ["Pf2-f3", "Pe7-e5", "Pg2-g4", "Qd8-h4", "Pa2-a3", "Qh4-e1"]) s = g.applyMove(s, find(g, s, mv));
    expect(g.outcome(s)).toEqual({ scores: [0, 1], reason: "royal-captured" });
  });

  it("promotes on the last rank", () => {
    const g = new Chesslike(withRules(MINI6, { setup: ["K.....", "......"] , pieces: {}, }));
    // put a white pawn on the 5th rank by hand
    const s = g.initialState();
    const pawnType = Object.keys(MINI6.pieces).indexOf("P");
    s.board[4 * 6 + 0] = pawnType + 1;
    s.board[5 * 6 + 0] = 0; // clear a6 (black king's mirror sits on a6)
    s.board[5 * 6 + 5] = -(Object.keys(MINI6.pieces).indexOf("K") + 1);
    const promos = g.legalMoves(s).filter((m) => m.promo >= 0);
    expect(promos).toHaveLength(4);
  });

  it("evaluates per player, gives features and flags captures as noisy", () => {
    const g = new Chesslike(CHESS);
    let s = g.initialState();
    expect(g.evaluate(s)[0]).toBeCloseTo(0.5);
    expect(g.features(s, 0).every((f) => f === 0)).toBe(true);
    for (const mv of ["Pe2-e4", "Pd7-d5"]) s = g.applyMove(s, find(g, s, mv));
    const capture = find(g, s, "Pe4-d5");
    expect(g.moveHints(s, capture).noisy).toBe(true);
    expect(g.moveHints(s, find(g, s, "Pa2-a3"))).toEqual({});
    s = g.applyMove(s, capture);
    const [v0, v1] = g.evaluate(s);
    expect(v0).toBeGreaterThan(0.5);
    expect(v0 + v1).toBeCloseTo(1);
    expect(g.features(s, 0)[Object.keys(CHESS.pieces).indexOf("P")]).toBe(1);
  });

  it("random games always terminate with a valid outcome", () => {
    const g = new Chesslike(MINI6);
    for (let seed = 1; seed <= 20; seed++) {
      const r = playGame(g, [randomAgent, randomAgent], seed);
      expect(r.reason).not.toBe("safety-cap");
    }
  });

  it("is deterministic for a given seed", () => {
    const g = new Chesslike(MINI6);
    const a = playGame(g, [greedyAgent, greedyAgent], 42, { recordMoves: true });
    const b = playGame(g, [greedyAgent, greedyAgent], 42, { recordMoves: true });
    expect(a.moves).toEqual(b.moves);
  });

  it("stronger agents beat random", { timeout: 120000 }, () => {
    const g = new Chesslike(MINI6);
    for (const strong of [alphaBetaAgent(2), agentFromSpec("mcts200r0")]) {
      const recs = playMatch(g, strong, randomAgent, 10, 7);
      const wins = recs.filter((r) => r.winner !== null && r.agents[r.winner] === strong.name).length;
      expect(wins).toBeGreaterThanOrEqual(7);
    }
  });
});

describe("metrics", () => {
  it("wilson interval contains p", () => {
    const [lo, hi] = wilson(50, 100);
    expect(lo).toBeLessThan(0.5);
    expect(hi).toBeGreaterThan(0.5);
  });
  it("counts lead changes with hysteresis", () => {
    expect(leadChanges([0.2, 0.1, -0.05, 0.3, -0.4, -0.2, 0.5])).toBe(2);
  });
  it("aggregates", () => {
    const g = new Chesslike(MINI6);
    const m = selfPlayMetrics(playMatch(g, greedyAgent, greedyAgent, 10));
    expect(m.games).toBe(10);
    expect(m.seat0WinRate + m.seat1WinRate + m.drawRate).toBeCloseTo(1);
  });
});
