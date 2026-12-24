import { describe, expect, it } from "vitest";
import { makeRng } from "../src/core/rng.js";
import { mergePatch } from "../src/experiments/experiment.js";
import { checkBattle, issueText } from "../src/games/battle/check.js";
import { readCard } from "../src/games/battle/english.js";
import { createBattle } from "../src/games/battle/engine.js";
import { startPosition } from "../src/games/battle/scenario.js";
import { expectScenarios, load, plain, playTexts, raw, statesOf } from "./battle-helpers.js";
import { checkClicks, checkNoLeak, checkTexts } from "./conformance.js";

/** Looking through a deck, abilities out of play, those that nobody can answer, those that watch other cards, and cards that count what was played. The simple cases are the examples of the blocks. */

const LANDS = "rulesets/battle/lands-and-creatures";
const CARDS = {
  Map: { type: "charm", cost: { any: 1 }, do: [{ move: { search: { type: "land" } }, to: "hand" }] },
  Sift: { type: "charm", cost: { any: 1 }, do: [{ look: 2, of: "deck", put: "any to the discard" }] },
  Peer: { type: "charm", cost: { any: 1 }, do: [{ look: 2, of: "deck", put: "any to the bottom" }] },
  Echo: { type: "charm", cost: { any: 1 }, do: [{ gainLife: 1 }], abilities: [{ when: "played", do: [{ copy: "this", forEachPlayed: { type: "charm" } }] }] },
  Wraith: {
    type: "creature", cost: { any: 1 }, power: 1, health: 1,
    abilities: [
      { pay: { any: 1 }, from: "discard", timing: "main", do: [{ move: "this", to: "table" }] },
      { pay: { sacrifice: "this" }, respond: false, do: [{ gain: { sun: 1 } }] },
    ],
  },
  Watcher: { type: "creature", cost: { any: 1 }, power: 1, health: 2, abilities: [{ when: ["enters", "dies"], who: { of: "you", type: "creature", other: true }, do: [{ gainLife: 1 }] }] },
};
const DECK = Object.fromEntries(Object.keys(CARDS).map((name) => [name, 4]));
const rules = () => {
  const all = raw(LANDS), first = all.seats[0], lands = Object.entries(all.decks[first].cards).filter(([name]) => all.cards[name].type === "land");
  return load(LANDS, { deckRules: null, cards: CARDS, decks: { Mine: { cards: { ...Object.fromEntries(lands), ...DECK } } }, seats: ["Mine", "Mine"] });
};

describe("a deck that is looked through", () => {
  it("tells nobody more than they saw, over random games", () => {
    const g = createBattle(rules()), states = statesOf(g, 4, 700), seen = new Set(states.flatMap((s) => (s.queue[0] ? [s.queue[0].t] : [])));
    expect([...seen]).toEqual(expect.arrayContaining(["search", "look"]));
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

  it("asks even if there is nothing to find, and doesn't write that nothing was taken", () => {
    const g = createBattle(rules()), s = startPosition(g, { you: { sun: 1, hand: ["Map"], deck: ["Sift", "Echo"] } }), { state, legal } = playTexts(g, ["play Map"], 1, s);
    expect(legal).toEqual(["done"]);
    expect(g.logText!(state, g.legalMoves(state)[0], 1)).toBe("");
    expect((g.view!(state, undefined, 1) as any).info).toEqual([expect.stringMatching(/^P1 looks through their deck/)]);
  });

  it("is shuffled: a card that was put at the bottom can be drawn", () => {
    const g = createBattle(rules()), s = startPosition(g, { you: { sun: 2, hand: ["Peer", "Map"], deck: ["Sift", "Echo"] } });
    const { state } = playTexts(g, ["play Peer", "pass", "P1 finds Sift on top", "P1 finds Echo on top", "choose Sift", "done", "play Map", "done"], 1, s);
    expect(state.sides[0]).toMatchObject({ top: [], bottom: [] });
    expect(state.sides[0].deck.reduce((sum: number, n: number) => sum + n, 0)).toBe(2);
  });
});

it("copies a card for each one before it, and not for those after it or for copies", () => {
  expectScenarios(rules(), [
    { name: "Each counts those before it", start: { you: { sun: 4, hand: ["Echo", "Echo", "Echo", "Sift"], deck: [] } }, moves: ["play Sift", "play Echo", "play Echo", "play Echo"], expect: { you: { life: 20 + 2 + 3 + 4, discard: 4 } } },
    { name: "Creatures aren't charms", start: { you: { sun: 2, hand: ["Echo", "Watcher"] } }, moves: ["play Watcher", "play Echo"], expect: { you: { life: 21 } } },
  ]);
});

it("sees others enter and die, each once, but not itself", () => {
  expectScenarios(rules(), [{
    name: "Two watchers", start: { you: { table: ["Watcher", "Watcher", "Wraith"] } }, moves: ["use Wraith (2)"], expect: { you: { life: 22, sun: 1, discard: ["Wraith"] } },
  }, {
    name: "One that comes sees nothing of itself", start: { you: { sun: 1, hand: ["Watcher"], table: ["Watcher"] } }, moves: ["play Watcher"], expect: { you: { life: 21 } },
  }]);
});

it("taps a card for the most that it gives, if one of its abilities gives all that another does", () => {
  const gives = (sun: number) => ({ pay: { tap: "this" }, whilePaying: true, do: [{ gain: { sun } }] });
  const patch = {
    keywords: { charged: gives(3) },
    cards: { Pylon: { type: "land", abilities: [gives(1), { while: { count: { of: "you", name: "Pylon" }, atLeast: 2 }, give: { keywords: ["charged"] } }] }, Dear: { type: "charm", cost: { sun: 4 }, do: [{ gainLife: 1 }] } },
  };
  expectScenarios(load(LANDS, patch), [
    { name: "Alone", start: { you: { hand: ["Dear"], sun: 2, table: ["Pylon"] } }, moves: [], notLegal: ["play Dear"] },
    { name: "Together", start: { you: { hand: ["Dear"], table: ["Pylon", "Pylon"] } }, moves: ["play Dear"], expect: { you: { life: 21, sun: 2 } } },
  ]);
});

it("taps what no cost asks for by name first, the smallest first, and all others in order of arrival", () => {
  const gives = (gain: object) => ({ type: "land", abilities: [{ pay: { tap: "this" }, whilePaying: true, do: [{ gain }] }] });
  const game = load(LANDS, { resources: { kinds: ["dust", ...raw(LANDS).resources.kinds] }, cards: { Dune: gives({ dust: 1 }), Desert: gives({ dust: 3 }), Any: { type: "charm", cost: { any: 1 }, do: [{ gainLife: 1 }] } } });
  const taps = (first: string, ...table: string[]) => ({ name: `${first} of ${table}`, start: { you: { hand: ["Any"], table } }, moves: ["play Any"], expect: { cards: { ...Object.fromEntries(table.map((name) => [name, { ready: name !== first }])) } } });
  expectScenarios(game, [taps("Dune", "Moonlit Pool", "Desert", "Dune"), taps("Desert", "Sunlit Field", "Desert"), taps("Moonlit Pool", "Moonlit Pool", "Sunlit Field")]);
});

describe("what the check says", () => {
  const check = (card: object, more: object = {}) => {
    const { problems, warnings } = checkBattle(mergePatch(raw(LANDS), mergePatch({ cards: { Mine: { type: "creature", cost: {}, power: 1, health: 1, ...card } } }, more)));
    return [...problems, ...warnings].map(issueText).filter((text) => text.includes("Mine"));
  };
  const does = (...effects: object[]) => ({ abilities: [{ when: "enters", do: effects }] });
  it.each<[string, object]>([
    ['cards › Mine › ability 1 › effect 1 › move › search › zone: "search" looks in your deck, so there is no "zone" to name', does({ move: { search: { zone: "deck" } }, to: "hand" })],
    ['cards › Mine › ability 1 › effect 1: cards of a deck aren\'t in play, and only "move" can deal with those', does({ destroy: { search: {} } })],
    ['cards › Mine › ability 1: "search" is settled as an effect happens, and this ability has no effects; "each" means all cards like this', { abilities: [{ always: true, give: { power: 1 }, to: { search: {} } }] }],
    ["cards › Mine › ability 1: a card in the discard pile can't be tapped", { abilities: [{ pay: { tap: "this" }, from: "discard", do: [{ draw: 1 }] }] }],
    ['cards › Mine › ability 1 › effect 1: "this" is in your discard pile when this happens, and only "move" can deal with it', { abilities: [{ pay: { any: 1 }, from: "discard", do: [{ destroy: "this" }] }] }],
    ['cards › Mine › ability 1: "emptyDraw" happens to a player, and "who" says which cards something happens to', { abilities: [{ when: "emptyDraw", who: {}, do: [{ draw: 1 }] }] }],
    ['cards › Mine › ability 1: no card is like those in "who", so "enters" never happens', { abilities: [{ when: "enters", who: { type: "creature", cost: { atLeast: 99 }, name: "Nobody" }, do: [{ draw: 1 }] }] }],
    ['cards › Mine › ability 1: nobody can answer an ability "whilePaying" anyway, so it takes no "respond"', { type: "land", power: null, health: null, cost: null, abilities: [{ pay: { tap: "this" }, whilePaying: true, respond: false, do: [{ gain: { sun: 1 } }] }] }],
  ])("%s", (message, card) => {
    const more = message.includes("no card is like") ? { cards: { Nobody: { type: "land" } } } : {};
    expect(check(card, more)).toContain(message);
  });
  it("finds nothing wrong with what works", () => {
    for (const card of Object.values(CARDS)) expect(check({ power: null, health: null, ...card })).toEqual([]);
  });
});

it("reads what they do", () => {
  const r = rules(), says = (name: string) => readCard(r, name);
  expect(says("Watcher")).toContain("When another creature you have enters or dies, gain 1 life.");
  expect(says("Echo")).toContain("When this is played, copy this for each other charm played before it this turn.");
  expect(says("Wraith")).toMatch(/put this from your .+ onto the .+\. Sacrifice this: gain 1 sun \(nobody can answer\)\./);
});
