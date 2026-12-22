import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { drawOutcome, results, winOutcome, winnerOf, type AnyGame, type Game, type Outcome } from "../src/core/game.js";
import { agentFromSpec, alphaBetaAgent, greedyAgent, mctsAgent, type Agent } from "../src/agents/agents.js";
import { deriveSeed, makeRng } from "../src/core/rng.js";
import { getFamily } from "../src/games/registry.js";
import { playGame } from "../src/sim/runner.js";

const decide = <S, M, O>(agent: Agent, game: Game<S, M, O>, s: S, seed = 1, seat = 0) =>
  agent.createPlayer(game, seat, makeRng(seed)).decide(s).move;

/**
 * Tiny Nim: take 1 or 2 stones, taking the last stone wins. The winner is recorded in
 * the terminal state, which catches perspective bugs in search.
 */
interface NimState { stones: number; toMove: number; winner: number | null }
const nim: Game<NimState, number> = {
  family: "test",
  name: "nim",
  numPlayers: 2,
  initialState: () => ({ stones: 7, toMove: 0, winner: null }),
  actor: (s) => (s.winner === null ? s.toMove : null),
  legalMoves: (s) => (s.winner !== null ? [] : [1, 2].filter((k) => k <= s.stones)),
  applyMove: (s, k) => {
    const stones = s.stones - k;
    return stones === 0
      ? { stones, toMove: s.toMove, winner: s.toMove }
      : { stones, toMove: 1 - s.toMove, winner: null };
  },
  outcome: (s): Outcome | null => (s.winner === null ? null : winOutcome(2, s.winner, "last-stone")),
  moveToString: (_, k) => `take${k}`,
};

/**
 * Pick a gamble, then chance resolves it. "a" = [win, loss] with weights [3, 1] (75%);
 * "b" = [win, win, loss] uniform (67%). An agent that ignores chanceWeights picks "b".
 */
type GState = { phase: "choose" | "a" | "b" } | { phase: "done"; win: boolean };
const gamble: Game<GState, string> = {
  family: "test",
  name: "gamble",
  numPlayers: 2,
  initialState: () => ({ phase: "choose" }),
  actor: (s) => (s.phase === "choose" ? 0 : s.phase === "done" ? null : "chance"),
  legalMoves: (s) => s.phase === "choose" ? ["a", "b"] : s.phase === "a" ? ["win", "loss"]
    : s.phase === "b" ? ["win", "win", "loss"] : [],
  chanceWeights: (s) => (s.phase === "a" ? [3, 1] : [1, 1, 1]),
  applyMove: (s, m) => (s.phase === "choose" ? { phase: m as "a" | "b" } : { phase: "done", win: m === "win" }),
  outcome: (s) => (s.phase === "done" ? winOutcome(2, s.win ? 0 : 1, "resolved") : null),
  moveToString: (_, m) => m,
};

/** Chance deals a secret bit that only player 1 sees; player 0 must guess it. */
interface HState { secret: number | null; dealt: boolean; guess: number | null }
const guessing: Game<HState, number, HState> = {
  family: "test",
  name: "guess",
  numPlayers: 2,
  initialState: () => ({ secret: null, dealt: false, guess: null }),
  actor: (s) => (!s.dealt ? "chance" : s.guess === null ? 0 : null),
  legalMoves: (s) => (s.guess === null ? [0, 1] : []),
  applyMove: (s, m) => (!s.dealt ? { ...s, secret: m, dealt: true } : { ...s, guess: m }),
  outcome: (s) => (s.guess === null ? null : winOutcome(2, s.guess === s.secret ? 0 : 1, "guessed")),
  observe: (s, p) => (p === 1 ? s : { ...s, secret: null }),
  determinize: (o, _p, rng) => (o.secret !== null ? o : { ...o, secret: rng() < 0.5 ? 0 : 1 }),
  moveToString: (_, m) => String(m),
};

describe("agents", () => {
  it("search handles terminal states whose winner made the last move", () => {
    const s = { stones: 2, toMove: 0, winner: null };
    expect(decide(alphaBetaAgent(1), nim, s)).toBe(2);
    expect(decide(greedyAgent, nim, s)).toBe(2);
    expect(decide(mctsAgent(200), nim, s)).toBe(2);
  });

  it("alpha-beta plays Nim perfectly with enough depth", () => {
    // Winning move always leaves a multiple of 3.
    for (const stones of [4, 5, 7, 8]) {
      const move = decide(alphaBetaAgent(6), nim, { stones, toMove: 0, winner: null }, stones);
      expect((stones - move) % 3).toBe(0);
    }
  });

  it("decisions report the agent's own value", () => {
    const d = alphaBetaAgent(6).createPlayer(nim, 0, makeRng(1)).decide({ stones: 7, toMove: 0, winner: null });
    expect(d.value).toBeGreaterThan(0.999); // 7 stones: a proven win for the mover
  });

  it("derived seeds give independent streams", () => {
    const seeds = new Set([0, 1, 2, 3].map((s) => deriveSeed(42, s)));
    expect(seeds.size).toBe(4);
    expect(deriveSeed(42, 1)).toBe(deriveSeed(42, 1));
    expect(deriveSeed(42, 1)).not.toBe(deriveSeed(43, 1));
  });
});

describe("chance nodes", () => {
  it("expectimax and MCTS use chance weights", () => {
    const s = gamble.initialState();
    expect(decide(alphaBetaAgent(1), gamble, s)).toBe("a");
    const d = alphaBetaAgent(1).createPlayer(gamble, 0, makeRng(1)).decide(s);
    expect(d.value).toBeCloseTo(0.75, 3);
    expect(decide(mctsAgent(3000), gamble, s)).toBe("a");
  });

  it("the runner samples chance from the weights and records chance plies", () => {
    let wins = 0;
    const N = 4000;
    for (let seed = 0; seed < N; seed++) {
      const r = playGame(gamble, [alphaBetaAgent(1), alphaBetaAgent(1)], seed);
      expect(r.actors).toEqual([0, -1]);
      expect(r.branching).toEqual([2]);
      if (r.winner === 0) wins++;
    }
    expect(wins / N).toBeGreaterThan(0.72);
    expect(wins / N).toBeLessThan(0.78);
  });
});

describe("hidden information", () => {
  const winRate = (spec: string) => {
    let wins = 0;
    for (let seed = 0; seed < 400; seed++) {
      if (playGame(guessing, [agentFromSpec(spec), agentFromSpec("random")], seed).winner === 0) wins++;
    }
    return wins / 400;
  };
  it("agents only see observations; omniscient agents see the true state", () => {
    expect(winRate("ab1")).toBeGreaterThan(0.4);
    expect(winRate("ab1")).toBeLessThan(0.6);
    expect(winRate("mcts100")).toBeLessThan(0.6);
    expect(winRate("omni:ab1")).toBe(1);
    expect(winRate("omni:mcts100")).toBe(1);
  });
});

describe("a game's search hint", () => {
  const movesOf = (game: AnyGame, spec: string) => playGame(game, new Array(game.numPlayers).fill(agentFromSpec(spec)), 7, { recordMoves: true }).moves!;
  const preset = (family: string, name: string): AnyGame => getFamily(family).create(getFamily(family).presets[name]);
  /** Nim that says how to search it. */
  const hinted = (search: AnyGame["search"]): AnyGame => ({ ...nim, evaluate: () => [0.5, 0.5], search });

  it.each([
    ["duel", "skirmish", "ismcts30", "e5860dca66faf346"], ["duel", "skirmish", "mcts30", "0e3d570cf698642b"],
    ["tricks", "three", "ismcts30", "bb0943b6dad8e237"], ["tricks", "three", "mcts30", "2d33dd111d016857"],
  ])("changes nothing for games without one: %s %s with %s", (family, name, spec, hash) => {
    expect(createHash("sha256").update(movesOf(preset(family, name), spec).join("\n")).digest("hex").slice(0, 16)).toBe(hash);
  });

  it.each(["ismcts30", "mcts30"])("sets how far random moves go for %s, unless the spec says it", (spec) => {
    const moves = (game: AnyGame, s: string) => {
      let played = 0;
      const counting = { ...game, applyMove: (st: any, m: any) => { played++; return game.applyMove(st, m); } };
      agentFromSpec(s).createPlayer(counting, 0, makeRng(1)).decide(game.initialState());
      return played;
    };
    expect(moves(hinted({ rollout: 0 }), spec)).toBe(moves(hinted(undefined), `${spec}r0`));
    expect(moves(hinted({ rollout: 0 }), `${spec}r20`)).toBe(moves(hinted(undefined), spec));
    expect(moves(hinted({ rollout: 0 }), spec)).toBeLessThan(moves(hinted(undefined), spec));
  });

  it.each(["ismcts60", "mcts60"])("sets how much %s explores", (spec) => {
    const duel = preset("duel", "skirmish"), withHint = (search: AnyGame["search"]): AnyGame => Object.create(duel, { search: { value: search } });
    expect(movesOf(withHint({ explore: 0.01 }), spec)).not.toEqual(movesOf(duel, spec));
    expect(movesOf(withHint({}), spec)).toEqual(movesOf(duel, spec));
  });
});

describe("outcomes", () => {
  it("normalises scores to results", () => {
    expect(results(winOutcome(2, 1, "x"))).toEqual([0, 1]);
    expect(results(drawOutcome(2, "x"))).toEqual([0.5, 0.5]);
    expect(results({ scores: [30, 50, 50], reason: "points" })).toEqual([0, 0.75, 0.75]);
    expect(winnerOf({ scores: [30, 50, 50], reason: "points" })).toBeNull();
    expect(winnerOf({ scores: [30, 60, 50], reason: "points" })).toBe(1);
    // Teams: best member counts; everyone on the team shares the result.
    expect(results({ scores: [10, 3, 2, 4], reason: "x" }, [[0, 2], [1, 3]])).toEqual([1, 0, 1, 0]);
  });
});
