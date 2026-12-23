import { describe, expect, it } from "vitest";
import { results } from "../src/core/game.js";
import { parseRules } from "../src/games/registry.js";
import type { BattleRules } from "../src/games/battle/format.js";
import { createBattle } from "../src/games/battle/engine.js";
import { startPosition } from "../src/games/battle/scenario.js";
import { ember, load, move, plain, playTexts, statesOf, withRules } from "./battle-helpers.js";

const g = createBattle(withRules({}));
const p1 = (start: object, ...moves: string[]) => g.evaluate!(moves.reduce((s, t) => g.applyMove(s, move(g, s, t)), startPosition(g, start)))[0];
it("likes life, cards and fighters", () => {
  const even = p1({});
  expect(even).toBeCloseTo(0.5, 5);
  for (const more of [{ life: 21 }, { hand: ["Ash Guard"] }, { table: ["Ash Guard"] }]) expect(p1({ you: more })).toBeGreaterThan(even);
  expect(p1({ you: { table: ["Ash Guard"] } })).toBeGreaterThan(p1({ you: { table: [{ card: "Ash Guard", damage: 5 }] } }));
});
it("counts an attack that is under way", () => {
  const start = { you: { life: 1, table: ["Ash Guard"] }, opponent: { life: 3, hand: ["Flare Up"], table: ["Ash Guard"] } };   // P2 may still defend
  expect(p1(start, "attack with Ash Guard")).toBeGreaterThan(p1(start) + 0.2);
});

it("asks a search for few random moves and little exploring", () => {
  const { rollout, explore } = g.search!;
  expect(rollout).toBeLessThanOrEqual(5);                                        // 20 without a hint
  expect(explore).toBeLessThan(0.7 / 2);                                         // 0.7 without a hint
});

/** By how many points of life P1 is ahead, if the estimate says so. */
const lead = (chance: number) => 8 * Math.log(chance / (1 - chance));

describe("what an estimate counts, in points of life", () => {
  it.each<[string, object, number]>([
    ["life", { life: 23 }, 3],
    ["cards in hand", { hand: ["Ash Guard", "Fire Dart"] }, 4],
    ["resources", { energy: 3 }, 1.5],
    ["power and health", { table: ["Ash Guard"] }, 9],
    ["health less damage", { table: [{ card: "Ash Guard", damage: 5 }] }, 4],
    ["numbers as changes make them", { table: ["Torch Bearer", "Cinder Pup"] }, 4 + 3 + 1],
  ])("%s", (_, you, points) => {
    expect(lead(p1({ you }))).toBeCloseTo(points, 8);
    expect(lead(p1({ opponent: you }))).toBeCloseTo(-points, 8);
  });

  it("2 for a card without such numbers, and a limit on damage that is the same for all", () => {
    const types = { relic: { play: "main", goesTo: "table" }, wall: { play: "main", goesTo: "table" } };
    const cards = { Statue: { type: "relic", cost: {} }, Fence: { type: "wall", cost: {} } };
    const rule = { asSoonAs: { each: { type: "wall", damage: { atLeast: 5 } } }, do: [{ destroy: "it" }] };
    const game = createBattle(withRules({ types, cards, gameRules: [...ember().gameRules, rule] }));
    const of = (...table: unknown[]) => lead(game.evaluate!(startPosition(game, { you: { table } }))[0]);
    expect(of("Statue")).toBeCloseTo(2, 8);
    expect(of({ card: "Fence", damage: 1 })).toBeCloseTo(4, 8);
  });

  it("the numbers that the rules name, whatever they are called", () => {
    // The same game, but its fighters attack with "health" and die by "power".
    const swapped = JSON.parse(JSON.stringify(ember()).replace(/"(power|health)"/g, (_, n) => (n === "power" ? '"health"' : '"power"'))
      .replace('"health":"health"', '"power":"health"'));
    expect(swapped.combat.damage.power).toBe("health");
    const other = createBattle(parseRules("battle", swapped) as BattleRules);
    const states = statesOf(g, 3, 150), same = statesOf(other, 3, 150);
    expect(same.map((s) => other.evaluate!(s))).toEqual(states.map((s) => g.evaluate!(s)));
  });
});

describe("an estimate", () => {
  it("adds up to 1 in every state of a game, and leaves the state as it was", () => {
    const seen = new Set<unknown>();
    for (const s of statesOf(g, 12, 400)) {
      const before = plain(s), [a, b] = g.evaluate!(s);
      expect(a).toBeGreaterThanOrEqual(0);
      expect(b).toBeGreaterThanOrEqual(0);
      expect(a + b).toBeCloseTo(1, 12);
      expect(plain(s)).toBe(before);
      seen.add(s.outcome ? "over" : s.queue[0]?.t ?? (s.stack.length ? "stack" : s.combat ? "attack" : "phase"));
    }
    expect([...seen].sort()).toEqual(["attack", "defend", "draw", "mulligan", "over", "phase", "stack", "target"]);
  });

  it("of a finished game is its result", () => {
    const over = statesOf(g, 12, 400).filter((s) => s.outcome);
    expect(over.length).toBeGreaterThan(5);
    for (const s of over) expect(g.evaluate!(s)).toEqual(results(s.outcome));
    expect(g.evaluate!(startPosition(g, { you: { life: 0 }, opponent: { life: 0 } }))).toEqual([0.5, 0.5]);
  });

  it("stops where a player has to choose, or chance", () => {
    expect(g.evaluate!(g.initialState())).toEqual([0.5, 0.5]);
    expect(lead(g.evaluate!(playTexts(g, []).state)[0])).toBeCloseTo(-2, 8);          // P2 has one card more, and may redraw
    const start = { you: { energy: 3, hand: ["Flame Dancer"] }, opponent: { table: ["Ash Guard"] } };
    const { state, legal } = playTexts(g, ["play Flame Dancer"], 1, startPosition(g, start));
    expect(legal).toContain("choose P2 Ash Guard");
    expect(lead(g.evaluate!(state)[0])).toBeCloseTo(5 - 9, 8);
  });

  it.each(["ember-arena", "lands-and-creatures"])("is what it is once everybody has passed, one after the other: %s", (name) => {
    const game = createBattle(load(`rulesets/battle/${name}`));
    let passed = 0;
    for (const s of statesOf(game, 6, 400)) {
      let end = s, moves = 0;
      for (; !end.outcome && (end.queue.length || end.stack.length || end.combat); moves++) {
        const legal = game.legalMoves(end).map((m) => game.moveToString(end, m)), text = ["no", "done", "pass"].find((t) => legal.includes(t));
        if (!text) break;
        end = game.applyMove(end, move(game, end, text));
      }
      expect(moves).toBeLessThanOrEqual(20);
      if (moves > 1) passed++;
      expect(game.evaluate!(s)).toEqual(game.evaluate!(end));
    }
    expect(passed).toBeGreaterThan(50);
  });

  it("gives up on what never ends", () => {
    const game = createBattle(withRules({ cards: {
      Echo: { type: "fighter", power: 1, health: 1, token: true, abilities: [{ when: "enters", do: [{ create: "Echo" }] }] },
      Shout: { type: "trick", cost: {}, defence: 1, do: [{ create: "Echo" }] },
    } }));
    const s = startPosition(game, { you: { hand: ["Shout"] }, opponent: { energy: 2, hand: ["Fire Dart"] } });
    expect(game.evaluate!(game.applyMove(s, move(game, s, "play Shout")))[0]).toBeGreaterThan(0.9);   // played to its end it is a draw
  });
});
