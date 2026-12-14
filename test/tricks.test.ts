import { describe, expect, it } from "vitest";
import { agentFromSpec } from "../src/agents/agents.js";
import { sampleChance } from "../src/core/game.js";
import { makeRng } from "../src/core/rng.js";
import { makeGame, resolveRules } from "../src/games/registry.js";
import { OUT, UNKNOWN, type Tricks, type TState } from "../src/games/tricks/tricks.js";
import { skillSeating } from "../src/experiments/driver.js";
import { playGame } from "../src/sim/runner.js";

const tricks = (preset: string, patch: object = {}) =>
  makeGame({ family: "tricks", rules: { ...resolveRules("tricks", preset), ...patch } }) as Tricks;

/** Deal (and draw trump) with a seeded stream until the first player decision. */
function dealt(g: Tricks, seed = 1, s: TState = g.initialState()): TState {
  const rng = makeRng(seed);
  while (g.actor(s) === "chance") s = g.applyMove(s, sampleChance(g, s, rng));
  return s;
}
const play = (g: Tricks, s: TState, card: string) => {
  const m = g.legalMoves(s).find((x) => g.moveToString(s, x) === card);
  if (m === undefined) throw new Error(`illegal ${card}; have ${g.legalMoves(s).map((x) => g.moveToString(s, x))}`);
  return g.applyMove(s, m);
};
/** A state with the hands given as card names per player (the rest undealt). */
function withHands(g: Tricks, hands: string[][], trump = -1): TState {
  let s = g.initialState();
  s = { ...s, trump, dealt: g.numPlayers * g.rules.handSize, owner: s.owner.slice(), handCount: hands.map((h) => h.length) };
  const byName = new Map(Array.from({ length: g.rules.suits * g.rules.ranks }, (_, c) => [g.cardName(c), c]));
  hands.forEach((h, p) => h.forEach((n) => { s.owner[byName.get(n)!] = p; }));
  return s;
}

describe("tricks rules", () => {
  it("deals one card per chance ply, each outcome one undealt card", () => {
    const g = tricks("three");
    const s0 = g.initialState();
    expect(g.actor(s0)).toBe("chance");
    expect(g.legalMoves(s0).length).toBe(24);
    const s = dealt(g);
    expect(s.handCount).toEqual([6, 6, 6]);
    expect(g.actor(s)).toBe(0);
  });

  it("must follow suit; the highest card of the led suit wins; a void is recorded", () => {
    const g = tricks("three", { handSize: 2 });
    let s = withHands(g, [["3a", "1b"], ["5a", "6b"], ["2b", "4c"]]);
    s = play(g, s, "3a");
    expect(g.legalMoves(s).map((m) => g.moveToString(s, m))).toEqual(["5a"]); // must follow
    s = play(g, s, "5a");
    s = play(g, s, "2b"); // void in a
    expect(s.voids[2]).toBe(1);
    expect(s.won).toEqual([0, 1, 0]);
    expect(s.leader).toBe(1);
  });

  it("trump beats the led suit", () => {
    const g = tricks("three", { handSize: 1, trump: "fixed" });
    let s = withHands(g, [["6b"], ["1a"], ["5b"]], 0);
    for (const c of ["6b", "1a", "5b"]) s = play(g, s, c);
    expect(g.outcome(s)).toEqual({ scores: [0, 1, 0], reason: "hands-played" });
  });

  it("partners share a score; avoid scoring counts tricks against you", () => {
    const g = tricks("partners", { hands: 1, handSize: 1, trump: "none" });
    let s = withHands(g, [["1a"], ["2a"], ["8a"], ["3a"]], -1);
    for (const c of ["1a", "2a", "8a", "3a"]) s = play(g, s, c);
    expect(g.outcome(s)!.scores).toEqual([1, 0, 1, 0]);
    const a = tricks("avoid", { handSize: 1 });
    let t = withHands(a, [["1a"], ["2a"], ["7a"], ["3a"]]);
    for (const c of ["1a", "2a", "7a", "3a"]) t = play(a, t, c);
    expect(a.outcome(t)!.scores).toEqual([0, 0, -1, 0]);
  });

  it("a multi-hand game deals again and rotates the leader", () => {
    const g = tricks("partners");
    let s = dealt(g, 3);
    const rng = makeRng(9);
    while (s.hand === 0) s = g.applyMove(s, g.actor(s) === "chance" ? sampleChance(g, s, rng) : g.legalMoves(s)[0]);
    expect(s.leader).toBe(1);
    expect(s.dealt).toBe(0);
    expect(s.total.reduce((a, b) => a + b, 0)).toBe(8);
  });
});

describe("hidden information", () => {
  it("an observation shows only your own hand and played cards", () => {
    const g = tricks("three");
    let s = dealt(g, 5);
    s = g.applyMove(s, g.legalMoves(s)[0]);
    const obs = g.observe(s, 1);
    for (let c = 0; c < obs.owner.length; c++) {
      const truth = s.owner[c];
      expect(obs.owner[c]).toBe(truth === 1 || truth === OUT ? truth : UNKNOWN);
    }
  });

  it("observations don't depend on how the unseen cards lie (no leak)", () => {
    const g = tricks("three");
    const s = dealt(g, 7);
    // Swap one card between players 1 and 2: player 0's view must not change.
    const c1 = s.owner.findIndex((o) => o === 1), c2 = s.owner.findIndex((o) => o === 2);
    const owner = s.owner.slice();
    owner[c1] = 2; owner[c2] = 1;
    const swapped = { ...s, owner };
    expect(g.observe(swapped, 0)).toEqual(g.observe(s, 0));
  });

  it("determinize keeps what was seen and respects shown voids", () => {
    const g = tricks("three", { handSize: 2 });
    let s = withHands(g, [["3a", "1b"], ["5a", "6b"], ["2b", "4c"]]);
    s = play(g, play(g, play(g, s, "3a"), "5a"), "2b"); // player 2 shows out of suit a
    const rng = makeRng(4);
    for (let i = 0; i < 50; i++) {
      const d = g.determinize(g.observe(s, 1), 1, rng);
      expect(d.handCount).toEqual(s.handCount);
      for (let c = 0; c < d.owner.length; c++) {
        if (s.owner[c] === 1 || s.owner[c] === OUT) expect(d.owner[c]).toBe(s.owner[c]);
        if (d.owner[c] === 2) expect(g.suit(c)).not.toBe(0);
      }
      expect(Array.from(d.owner).filter((o) => o === 0).length).toBe(1);
    }
  });

  it("ISMCTS plays without seeing hidden cards, and beats random", () => {
    const g = tricks("three");
    let seen = 0;
    const spy = { ...agentFromSpec("ismcts100") };
    spy.createPlayer = (game, seat, rng) => {
      const inner = agentFromSpec("ismcts100").createPlayer(game, seat, rng);
      return { decide: (view: any) => { seen++; expect(view.observer).toBe(seat); return inner.decide(view); } };
    };
    playGame(g, [spy, spy, spy], 1);
    expect(seen).toBe(18);
    let score = 0;
    const n = 60;
    for (let i = 0; i < n; i++) {
      const { seats, seedOffset } = skillSeating({ numPlayers: 3 }, "ismcts200", "random", i);
      const r = playGame(g, seats.map(agentFromSpec), 300 + seedOffset);
      score += r.results[seats.indexOf("ismcts200")];
    }
    expect(score / n).toBeGreaterThan(0.6);
  });
});

describe("duplicate deals", () => {
  it("the same seed deals the same cards whoever sits where", () => {
    const g = tricks("three");
    const a = playGame(g, ["random", "greedy", "random"].map(agentFromSpec), 42, { recordMoves: true });
    const b = playGame(g, ["greedy", "random", "random"].map(agentFromSpec), 42, { recordMoves: true });
    expect(b.moves!.slice(0, 18)).toEqual(a.moves!.slice(0, 18));
    expect(a.moves![0]).toMatch(/^deal /);
  });

  it("skill seating rotates the strong agent (or team) through every seat on one seed", () => {
    expect([0, 1, 2, 3].map((g) => skillSeating({ numPlayers: 3 }, "S", "w", g)))
      .toEqual([
        { seats: ["S", "w", "w"], seedOffset: 0 }, { seats: ["w", "S", "w"], seedOffset: 0 },
        { seats: ["w", "w", "S"], seedOffset: 0 }, { seats: ["S", "w", "w"], seedOffset: 1 },
      ]);
    expect(skillSeating({ numPlayers: 4, teams: [[0, 2], [1, 3]] }, "S", "w", 1).seats).toEqual(["w", "S", "w", "S"]);
  });
});
