import { describe, expect, it } from "vitest";
import { makeRng } from "../src/core/rng.js";
import { mergePatch } from "../src/experiments/experiment.js";
import { checkBattle, issueText } from "../src/games/battle/check.js";
import { createBattle } from "../src/games/battle/engine.js";
import { startPosition } from "../src/games/battle/scenario.js";
import { expectScenarios, load, plain, playTexts, raw, statesOf } from "./battle-helpers.js";
import { checkClicks, checkNoLeak, checkTexts } from "./conformance.js";

/** What is put off until a phase, choices by name and at random, and cards that enter tapped, leave for elsewhere or are discarded for their own ability. The simple cases are the examples of the blocks. */

const LANDS = "rulesets/battle/lands-and-creatures";
const CARDS = {
  Gamble: {
    type: "charm", cost: { any: 1 },
    do: [{ move: { top: 2, of: "deck" }, to: "exile" }, { give: { can: "be played" }, to: "it", until: "endOfTurn" }, { atNext: "end", do: [{ move: "it", to: "discard" }, { gainLife: { count: "it" } }] }],
  },
  Prospect: { type: "charm", cost: { any: 1 }, do: [{ move: { top: 1, of: "deck" }, to: "exile" }, { give: { can: "be played" }, to: "it", until: "endOfTurn" }] },
  Salvage: { type: "charm", cost: { any: 1 }, do: [{ move: { random: { of: "you", zone: "discard" } }, count: 2, to: "hand" }] },
  Either: { type: "charm", cost: { any: 1 }, do: [{ chooseOne: { life: [{ gainLife: 3 }], card: [{ draw: 1 }], gamble: [{ move: { random: { zone: "table", type: "creature" } }, to: "hand" }] } }] },
  Spark: { type: "charm", cost: {}, do: [{ gainLife: 1 }] },
  Banish: { type: "charm", cost: {}, do: [{ destroy: { target: { type: "creature" } } }] },
  Shade: {
    type: "creature", cost: { any: 1 }, power: 1, health: 1,
    abilities: [{ enters: "tapped" }, { leavesTo: "exile" }, { pay: { any: 1, discard: "this" }, from: "hand", do: [{ draw: 1 }] }, { when: "enters", do: [{ atNext: "end", do: [{ move: "this", to: "hand" }] }] }],
  },
};
const ZONES = { exile: { label: "Exile", seenBy: "everyone" } };
const rules = () => {
  const all = raw(LANDS), lands = Object.entries(all.decks[all.seats[0]].cards).filter(([name]) => all.cards[name].type === "land");
  return load(LANDS, { deckRules: null, zones: ZONES, cards: CARDS, decks: { Mine: { cards: { ...Object.fromEntries(lands), ...Object.fromEntries(Object.keys(CARDS).map((name) => [name, 5])) } } }, seats: ["Mine", "Mine"] });
};

it("tells nobody more than they saw, and says each move in words of its own, over random games", () => {
  const g = createBattle(rules()), states = statesOf(g, 6, 700), seen = new Set(states.flatMap((s) => (s.queue[0] ? [s.queue[0].t] : [])));
  expect([...seen]).toEqual(expect.arrayContaining(["option", "random"]));
  expect(states.some((s) => s.later.length)).toBe(true);
  checkTexts(g, states);
  checkNoLeak(g, states);
  checkClicks(g, states);
  states.forEach((s, i) => {
    for (const p of [0, 1] as const) {
      const obs = g.observe!(s, p);
      expect(plain(g.observe!(g.determinize!(obs, p, makeRng(i)), p)), `state ${i}, player ${p}`).toBe(plain(obs));
    }
  });
});

describe("what is put off until a phase", () => {
  const start = { you: { sun: 2, hand: ["Gamble", "Prospect"], deck: ["Spark", "Spark", "Spark"] } };
  const both = ["play Prospect", "pass", "play Gamble", "pass"];

  it("tells a card that something waits for from its twin", () => {
    const g = createBattle(rules()), { legal, state } = playTexts(g, both, 1, startPosition(g, start));
    expect(legal).toEqual(expect.arrayContaining(["play Spark [from exile]", "play Spark [from exile] [marked]"]));
    expect(state.later).toHaveLength(1);
    expect(JSON.stringify(g.view!(state))).toContain("marked for: end");
  });

  it("means only the cards that are still there", () => {
    const g = createBattle(rules()), { state } = playTexts(g, [...both, "play Spark [from exile] [marked]"], 1, startPosition(g, start));
    expect(state.later[0].f.it).toHaveLength(1);
    const plainOne = playTexts(g, [...both, "play Spark [from exile]"], 1, startPosition(g, start));
    expect(plainOne.state.later[0].f.it).toHaveLength(2);
  });
});

it("chooses each card with the same chance, alike ones together", () => {
  const g = createBattle(rules()), s = startPosition(g, { you: { sun: 1, hand: ["Salvage"], discard: ["Spark", "Spark", "Shade"] } });
  let now = g.applyMove(s, g.legalMoves(s).find((m) => g.moveToString(s, m) === "play Salvage")!);
  const odds = () => Object.fromEntries(g.legalMoves(now).map((m, i) => [g.moveToString(now, m), g.chanceWeights!(now)[i]]));
  expect(g.actor(now)).toBe("chance");
  const first = odds(), sum = Object.values(first).reduce((x, y) => x + y, 0);
  expect(Object.entries(first).filter(([text]) => text.includes("Spark")).reduce((n, [, w]) => n + w, 0) / sum).toBeCloseTo(2 / 3);
  now = g.applyMove(now, g.legalMoves(now).find((m) => g.moveToString(now, m).includes("Shade"))!);
  expect(Object.keys(odds()).every((text) => text.includes("Spark"))).toBe(true);
});

it("sends a card elsewhere from the table only", () => {
  expectScenarios(rules(), [
    { name: "Discarded from the hand it goes where it says", start: { you: { sun: 1, hand: ["Shade"], deck: ["Spark"] } }, moves: ["use Shade [from hand]"], expect: { you: { hand: ["Spark"], discard: ["Shade"], exile: 0 } } },
    { name: "\"this\" is the card wherever it is by then", start: { you: { sun: 1, hand: ["Shade", "Either"], table: [] }, opponent: { hand: ["Banish"] } }, moves: ["play Shade", "play Banish > P1 Shade", "go to combat"], expect: { you: { exile: 0, hand: ["Shade", "Either"] } } },
    { name: "Tapped as it enters", start: { you: { sun: 1, hand: ["Shade"] } }, moves: ["play Shade"], expect: { cards: { Shade: { ready: false } } } },
  ]);
});

describe("what the check says", () => {
  const all = (card: object, more: object = {}) => {
    const { problems, warnings } = checkBattle(mergePatch(raw(LANDS), mergePatch({ zones: ZONES, cards: { Mine: { type: "creature", cost: {}, power: 1, health: 1, ...card } } }, more)));
    return [...problems, ...warnings].map(issueText);
  };
  const does = (...effects: object[]) => ({ abilities: [{ when: "enters", do: effects }] });
  it.each<[string, object]>([
    ['needs "from": "hand"', { abilities: [{ pay: { discard: "this" }, do: [{ draw: 1 }] }] }],
    ["a card that is played can't be discarded for that", { cost: { discard: "this" } }],
    ["needs two or more to choose from", does({ chooseOne: { life: [{ gainLife: 1 }] } })],
    ['"random" chooses from one zone only', does({ destroy: { random: { zone: ["table", "discard"] } } })],
    ["nowhere", does({ atNext: "nowhere", do: [{ draw: 1 }] })],
    ['enters: needs "tapped"', { abilities: [{ enters: "frozen" }] }],
    ["nowhere", { abilities: [{ leavesTo: "nowhere" }] }],
  ])("%s", (message, card) => {
    const said = all(card);
    expect(said.some((text) => text.includes(message)), JSON.stringify(said)).toBe(true);
    for (const text of said) expect(text).not.toMatch(/Invalid|Unrecognized|expected/);
  });
  it("a rule of the game stands on no card", () => {
    expect(all({}, { gameRules: [{ enters: "tapped" }] }).join()).toContain('"enters" is about the card that has it');
  });
  it("finds nothing wrong with what works", () => {
    for (const card of Object.values(CARDS)) expect(all({ power: null, health: null, ...card }).filter((text) => text.includes("Mine"))).toEqual([]);
  });
});
