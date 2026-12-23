import { describe, expect, it } from "vitest";
import { makeRng } from "../src/core/rng.js";
import { checkBattle, issueText } from "../src/games/battle/check.js";
import { createBattle, type BattleGame } from "../src/games/battle/engine.js";
import { battleJsonSchemas } from "../src/games/battle/format.js";
import { startPosition } from "../src/games/battle/scenario.js";
import { frame, type BState } from "../src/games/battle/state.js";
import { found } from "../src/games/battle/values.js";
import { mergePatch } from "../src/experiments/experiment.js";
import type { ZonesView } from "../src/core/game.js";
import { cardsIn, ember, expectScenarios, move, plain, playTexts, statesOf, withRules } from "./battle-helpers.js";
import { checkClicks, checkNoLeak, checkTexts } from "./conformance.js";

it.each([
  [{ of: "you" }, ["Cinder Pup", "Spark Runner"]], [{ name: ["Cinder Pup", "Ash Guard"] }, ["Cinder Pup", "Ash Guard"]], [{ tag: "Canine" }, ["Cinder Pup"]],
  [{ keyword: "swift" }, ["Spark Runner"]], [{ not: { keyword: "swift" } }, ["Cinder Pup", "Ash Guard"]], [{ anyOf: [{ of: "opponent" }, { tag: "Canine" }] }, ["Cinder Pup", "Ash Guard"]],
  [{ cost: { atMost: { count: { of: "you", type: "fighter" } } } }, ["Cinder Pup", "Spark Runner"]], [{ power: 2 }, ["Cinder Pup", "Spark Runner"]], [{ damage: { atLeast: 1 } }, ["Ash Guard"]],
] as [object, string[]][])("the filter %j finds %j", (filter, found) => {
  const rules = withRules({ cards: { "Cinder Pup": { tag: ["Canine"] }, "Wake Up": { type: "trick", cost: {}, defence: 1, do: [{ ready: { each: filter } }] } } });
  const tapped = (card: string, damage = 0) => ({ card, damage, ready: false }), woke = (name: string) => ({ ready: found.includes(name) });
  const start = { you: { hand: ["Wake Up"], table: [tapped("Cinder Pup"), tapped("Spark Runner")] }, opponent: { table: [tapped("Ash Guard", 2)] } };
  expectScenarios(rules, [{ name: "filter", start, moves: ["play Wake Up"], expect: { cards: { "Cinder Pup": woke("Cinder Pup"), "Spark Runner": woke("Spark Runner"), "P2 Ash Guard": woke("Ash Guard") } } }]);
});
it("only the player who looked knows what comes next", () => {
  const g = createBattle(withRules({ cards: { "Look Ahead": { type: "trick", cost: {}, defence: 1, do: [{ look: 2, of: "deck", put: "any to the bottom" }] } } }));
  const looked = ["play Look Ahead", "P1 finds Cinder Pup on top", "P1 finds Ash Guard on top", "choose Cinder Pup", "done"];
  const s = playTexts(g, looked, 1, startPosition(g, { you: { hand: ["Look Ahead"], deck: ["Cinder Pup", "Ash Guard"] } })).state;
  const draws = (viewer: 0 | 1) => [...new Set([1, 2, 3, 4, 5, 6, 7, 8].map((seed) =>
    playTexts(g, ["end turn", "end turn"], seed, g.determinize!(g.observe!(s, viewer), viewer, makeRng(seed))).log.at(-1)))].sort();
  expect(draws(0)).toEqual(["P1 draws Ash Guard"]);
  expect(draws(1)).toEqual(["P1 draws Ash Guard", "P1 draws Cinder Pup"]);
});

/** Every new word on some card, in decks that hold little else. */
const EXILE = { exile: { label: "Exile", seenBy: "everyone" } };
const trick = (more: object) => ({ type: "trick", cost: {}, defence: 1, ...more });
const fighter = (more: object) => ({ type: "fighter", cost: {}, power: 1, health: 2, ...more });
const BUSY = {
  zones: EXILE,
  cards: {
    "Cinder Pup": { tag: ["Canine"], cost: {} },
    "Look Ahead": trick({ do: [{ look: 3, of: "deck", put: "any to the bottom" }] }),
    "Dig Up": trick({ do: [{ move: { top: 1, of: "deck" }, to: "hand" }, { discard: 1 }] }),
    "Burn Away": trick({ do: [{ move: { top: 2, of: "deck" }, to: "exile" }] }),
    "Send Home": trick({ do: [{ move: { target: {} }, to: "hand" }] }),
    "Fish Out": trick({ do: [{ move: { choose: { of: "you", zone: "discard" } }, to: "hand", count: { upTo: 2 } }] }),
    "Call Off": trick({ do: [{ move: { target: { zone: "stack" } }, to: "exile" }] }),
    "Tidy Up": trick({ do: [{ move: { choose: { of: "you", zone: "hand" } }, to: "exile", count: 2 }, { draw: 2 }] }),
    "Hand Limit": trick({ cost: { discard: 1 }, do: [{ discard: { downTo: 3 } }] }),
    "Stoke Up": trick({ cost: { sacrifice: { choose: { type: "fighter" } } }, do: [{ tap: { choose: {} }, count: 2 }, { create: "Ember", count: 2 }] }),
    "Old Hound": fighter({ tag: ["Canine"], abilities: [{ when: ["enters", "leaves"], do: [{ look: 1, of: "deck", put: "any to the bottom" }] }] }),
    "Ash Diver": fighter({ abilities: [{ pay: { discard: 1, sacrifice: "this" }, do: [{ move: { target: { of: "you", zone: "discard" } }, to: "hand" }] }] }),
  },
};
const BUSY_DECK = { "Cinder Pup": 4, "Look Ahead": 4, "Dig Up": 3, "Burn Away": 2, "Send Home": 3, "Fish Out": 3, "Call Off": 3, "Tidy Up": 2, "Hand Limit": 3, "Stoke Up": 3, "Old Hound": 4, "Ash Diver": 4 };
const only = (deck: Record<string, number>, patch: any = {}) => {
  const rules = mergePatch(ember(), patch) as any;
  for (const seat of rules.seats) rules.decks[seat].cards = deck;
  const { battle, problems } = checkBattle(rules);
  expect(problems.map(issueText)).toEqual([]);
  return createBattle(battle!);
};
const viewOf = (g: BattleGame, s: BState, viewer?: 0 | 1) => g.view!(s, undefined, viewer) as ZonesView;
const zoneNames = (g: BattleGame, s: BState, name: string, viewer?: 0 | 1) => viewOf(g, s, viewer).zones.find((z) => z.name === name)?.cards.map((c) => (c === null || typeof c === "string" ? c : c.name));
const problemsOf = (patch: object) => checkBattle(mergePatch(ember(), patch)).problems.map(issueText);

describe("a filter's fields", () => {
  // A field that the compiler or `matches` forgets finds the wrong cards here; one that the sentences forget fails in battle-english.
  const rules = withRules({ zones: EXILE, cards: { "Cinder Pup": { tag: ["Canine"] } } });
  const g = createBattle(rules), s = startPosition(g, {
    turn: 3, you: { hand: ["Fire Dart"], table: ["Cinder Pup", { card: "Spark Runner", ready: false }, { card: "Ash Guard", new: true }], discard: ["Flare Up"], exile: ["Warm Hearth"] },
    opponent: { energy: 2, hand: ["Fire Dart"], table: [{ card: "Ash Guard", damage: 2 }], discard: ["Fire Dart"] },
  });
  const pup = s.sides[0].table[0], attacking = g.applyMove(s, g.legalMoves(s).find((m) => m.k === "attack" && m.ref === pup)!);
  const finds = (filter: any, at: BState = s): string[] => {
    const own = createBattle({ ...rules, cards: { ...rules.cards, Probe: { type: "trick", cost: {}, do: [{ damage: { count: filter }, to: "opponent" }] } } } as any).battle;
    const { count } = own.effects[own.scripts[own.cards.at(-1)!.script].effects[0]].node.damage;
    return found(own, at, count, frame(0, pup)).map((ref) => `P${at.cards[ref]!.owner + 1} ${own.cards[at.cards[ref]!.def].name}`);
  };
  const [PUP, RUNNER, GUARD, THEIRS] = ["P1 Cinder Pup", "P1 Spark Runner", "P1 Ash Guard", "P2 Ash Guard"];
  const cases: Record<string, [unknown, string[], BState?]> = {
    of: ["opponent", [THEIRS]], type: [["trick"], []], tag: ["Canine", [PUP]], name: [["Ash Guard"], [GUARD, THEIRS]], keyword: ["swift", [RUNNER]],
    zone: [["exile", "discard"], ["P1 Warm Hearth", "P1 Flare Up", "P2 Fire Dart"]], other: [true, [RUNNER, GUARD, THEIRS]], ready: [false, [RUNNER]],
    attacking: [true, [PUP], attacking], here: ["since your turn began", [PUP, RUNNER, THEIRS]], cost: [{ atLeast: 4 }, [GUARD, THEIRS]], damage: [2, [THEIRS]],
    not: [{ of: "you" }, [THEIRS]], anyOf: [[{ keyword: "swift" }, { tag: "Canine" }], [PUP, RUNNER]],
    power: [3, [GUARD, THEIRS]], health: [{ atMost: 1 }, [PUP]], defence: [{ atLeast: 0 }, []],
  };
  it("have a case below, every one of them", () => {
    const { properties } = (battleJsonSchemas(rules).rules as any).$defs.filter;
    expect(Object.keys(properties).filter((k) => k !== "note").sort()).toEqual(Object.keys(cases).sort());
    expect(finds({})).toEqual([PUP, RUNNER, GUARD, THEIRS]);
  });
  it.each(Object.entries(cases))("%s", (field, [value, names, at]) => expect(finds({ [field]: value }, at)).toEqual(names));
  it("are refused by the compiler if it doesn't know one", () => expect(() => finds({ mood: "good" })).toThrow('"mood"'));
});

describe("choices", () => {
  const act = (card: object, scenario: { start: object; moves: string[]; legal?: string[]; notLegal?: string[]; expect?: object }, more: any = {}) =>
    expectScenarios(withRules(mergePatch({ zones: EXILE, cards: { Mine: card } }, more) as object), [{ name: "x", ...scenario } as any]);
  const THREE = ["Cinder Pup", "Fire Dart", "Flare Up"];

  it("go from left to right, so each group of cards comes up once", () => {
    const start = { you: { hand: ["Mine", ...THREE] } }, card = trick({ do: [{ discard: 2 }] });
    act(card, { start, moves: ["play Mine"], legal: ["discard Cinder Pup", "discard Flare Up"], notLegal: ["discard Fire Dart", "done"] });
    act(card, { start, moves: ["play Mine", "discard Flare Up", "discard Fire Dart"], expect: { you: { hand: ["Cinder Pup"] } } });
  });
  it("end when nothing is left, and offer cards that are alike once", () => {
    act(trick({ do: [{ discard: "all" }, { gainLife: 1 }] }), { start: { you: { hand: ["Mine", "Fire Dart", "Fire Dart"] } }, moves: ["play Mine", "discard Fire Dart", "discard Fire Dart"], expect: { you: { hand: 0, life: 21 } } });
    act(trick({ do: [{ discard: 3 }, { gainLife: 1 }] }), { start: { you: { hand: ["Mine"] } }, moves: ["play Mine"], expect: { you: { life: 21 } } });
    act(trick({ do: [{ tap: { choose: {} }, count: { upTo: 3 } }] }), { start: { you: { hand: ["Mine"], table: ["Cinder Pup", "Cinder Pup"] } }, moves: ["play Mine", "choose Cinder Pup", "choose Cinder Pup #2"], legal: ["end turn"], expect: { cards: { "Cinder Pup #2": { ready: false } } } });
  });
  it('are what "it" means next', () => {
    const start = { you: { hand: ["Mine", ...THREE], table: ["Ash Guard"] } };
    act(trick({ do: [{ tap: { choose: { type: "fighter" } } }, { give: { power: 2 }, to: "it" }] }), { start, moves: ["play Mine", "choose Ash Guard"], expect: { cards: { "Ash Guard": { power: 5 } } } });
    act(trick({ do: [{ discard: 1 }, { move: "it", to: "exile" }] }), { start, moves: ["play Mine", "discard Fire Dart"], expect: { you: { exile: ["Fire Dart"], discard: ["Mine"] } } });
    act(trick({ do: [{ move: { target: {} }, to: "hand" }, { move: "it", to: "exile" }] }), { start, moves: ["play Mine > Ash Guard"], expect: { you: { exile: ["Ash Guard"] } } });
    act(trick({ do: [{ destroy: { target: {} } }, { move: "it", to: "hand" }] }), { start, moves: ["play Mine > Ash Guard"], expect: { you: { hand: ["Ash Guard", ...THREE], discard: ["Mine"] } } });
  });
  it("belong to the one who plays the card, also in the other's turn", () => {
    act(trick({ do: [{ discard: 1 }] }), { start: { turn: 2, you: { hand: ["Mine", "Fire Dart"] }, opponent: { table: ["Ash Guard"] } }, moves: ["attack with Ash Guard", "play Mine", "discard Fire Dart"], expect: { you: { life: 17, hand: 0 } } });
  });
  it("find cards that are being played, and those cards don't happen", () => {
    const start = { you: { energy: 4, hand: ["Fire Dart", "Fire Dart"] }, opponent: { hand: ["Mine"] } }, off = trick({ do: [{ move: { target: { zone: "stack", of: "opponent" } }, to: "exile" }] });
    act(off, { start, moves: ["play Fire Dart > P2", "play Mine > P1 Fire Dart"], expect: { opponent: { life: 20 }, you: { exile: ["Fire Dart"], hand: 1 } } });
    act(trick({ do: [{ move: "this", to: "hand" }, { gainLife: 1 }] }), { start: { you: { hand: ["Mine"] } }, moves: ["play Mine"], expect: { you: { hand: ["Mine"], discard: 0, life: 21 } } });
  });
  it("happen as often as cards are counted when it happens", () => {
    act(trick({ do: [{ create: "Ember", count: { count: { of: "you", type: "fighter" } } }] }), { start: { you: { hand: ["Mine"], table: ["Cinder Pup", "Ash Guard"] } }, moves: ["play Mine"], expect: { you: { table: ["Cinder Pup", "Ash Guard", "Ember", "Ember"] } } });
    act(trick({ do: [{ create: "Ember", count: { count: { of: "you", zone: "exile" } } }] }), { start: { you: { hand: ["Mine"], exile: ["Fire Dart"] }, opponent: { exile: ["Fire Dart"] } }, moves: ["play Mine"], expect: { you: { table: ["Ember"] } } });
  });
});

describe("costs with choices", () => {
  const rules = (cards: object) => withRules({ cards });
  it("are paid before anybody can answer, and set off what they set off", () => {
    const own = rules({ Mine: trick({ cost: { sacrifice: { choose: { type: "fighter" } } }, do: [{ gainLife: 1 }] }) });
    const start = { you: { hand: ["Mine"], table: ["Coal Hatchling"] }, opponent: { energy: 2, hand: ["Fire Dart"] } }, moves = ["play Mine", "sacrifice Coal Hatchling"];
    expectScenarios(own, [
      { name: "gone before an answer", start, moves, legal: ["play Fire Dart > P1", "pass"], notLegal: ["play Fire Dart > P1 Coal Hatchling"] },
      { name: "and both happen", start, moves, expect: { you: { life: 21, table: ["Ember"], discard: ["Coal Hatchling", "Mine"] } } },
    ]);
  });
  it("can use up the target: then nothing happens", () => {
    const own = rules({ Mine: trick({ cost: { sacrifice: { choose: {} } }, do: [{ give: { power: 1 }, to: { target: {} } }, { gainLife: 5 }] }) });
    expectScenarios(own, [{ name: "x", start: { you: { hand: ["Mine"], table: ["Ash Guard"] } }, moves: ["play Mine > Ash Guard", "sacrifice Ash Guard"], expect: { you: { life: 20, table: 0, discard: ["Ash Guard", "Mine"] } } }]);
  });
  it("offer a play only if all of it can be paid", () => {
    const own = rules({ Mine: trick({ cost: { energy: 1, discard: 2, sacrifice: { choose: { tag: "Canine" } } } }), "Cinder Pup": { tag: ["Canine"] } });
    const you = { energy: 1, hand: ["Mine", "Fire Dart", "Fire Dart"], table: ["Cinder Pup"] };
    expectScenarios(own, [
      { name: "all", start: { you }, moves: [], legal: ["play Mine"] },
      { name: "one after another", start: { you }, moves: ["play Mine", "discard Fire Dart", "discard Fire Dart", "sacrifice Cinder Pup"], expect: { you: { energy: 0, hand: 0, table: 0, discard: 4 } } },
      ...[{ energy: 0 }, { hand: ["Mine", "Fire Dart"] }, { table: ["Ash Guard"] }].map((less) => ({ name: JSON.stringify(less), start: { you: { ...you, ...less } }, moves: [], notLegal: ["play Mine"] })),
    ]);
  });
  it("reach every ability of a card, and a tap besides", () => {
    const own = rules({ Mine: fighter({ abilities: [{ pay: { tap: "this", sacrifice: { choose: { other: true } } }, do: [{ draw: 1 }] }] }) });
    expectScenarios(own, [
      { name: "not itself", start: { you: { table: ["Mine"] } }, moves: [], notLegal: ["use Mine"] },
      { name: "another", start: { you: { table: ["Mine", "Ash Guard"] } }, moves: ["use Mine", "sacrifice Ash Guard"], expect: { you: { hand: 1, table: ["Mine"] }, cards: { Mine: { ready: false } } } },
    ]);
  });
});

describe("cards that leave play", () => {
  const rules = withRules({ zones: EXILE, cards: {
    Away: trick({ do: [{ move: { target: {} }, to: "exile" }] }), Home: trick({ do: [{ move: { target: {} }, to: "hand" }] }),
    Ghost: fighter({ abilities: [{ when: "leaves", do: [{ gainLife: 1 }] }, { when: "dies", do: [{ gainLife: 10 }] }] }), "Shade": { ...fighter({ abilities: [{ when: "leaves", do: [{ gainLife: 1 }] }] }), token: true },
  } });
  it.each<[string, string, string, object]>([
    ["exile", "Away", "Ghost", { life: 21, table: 0, exile: ["Ghost"] }], ["the hand", "Home", "Ghost", { life: 21, table: 0, hand: ["Ghost"] }],
    ["the discard pile", "Burn to Ash", "Ghost", { life: 31, table: 0, discard: ["Burn to Ash", "Ghost"] }], ["nowhere", "Away", "Shade", { life: 21, table: 0, exile: 0 }],
  ])("for %s", (_, by, name, you) => expectScenarios(rules, [{ name, start: { you: { energy: 4, hand: [by], table: [name] } }, moves: [`play ${by} > ${name}`], expect: { you } as any }]));
  it("aren't the same card when they come back", () => {
    const start = { you: { energy: 2, hand: ["Home", "Ghost"], table: ["Ghost"] }, opponent: { energy: 2, hand: ["Fire Dart"] } };
    expectScenarios(rules, [{ name: "an answer to what is gone", start, moves: ["play Home > Ghost", "play Fire Dart > P1 Ghost", "play Ghost"], expect: { you: { table: ["Ghost"], discard: ["Ghost", "Home"] } } }]);
  });
  it("take their attack with them", () => {
    expectScenarios(rules, [{ name: "x", start: { you: { table: ["Ash Guard"] }, opponent: { hand: ["Home"] } }, moves: ["attack with Ash Guard", "play Home > P1 Ash Guard"], expect: { opponent: { life: 20 }, you: { hand: ["Ash Guard"] } } }]);
  });
});

it("gives the same numbers whatever the order of changes that go by keywords and numbers", () => {
  const always = (give: object, each: object) => fighter({ health: 5, abilities: [{ always: true, give, to: { each } }] });
  const rules = withRules({ cards: {
    A: always({ keywords: ["swift"] }, { power: { atLeast: 2 } }), B: always({ power: 1 }, { keyword: "swift" }), C: always({ power: 1 }, { not: { keyword: "swift" } }), D: always({ keywords: ["swift"] }, { tag: "Canine" }), "Cinder Pup": { tag: ["Canine"] },
  } });
  const g = createBattle(rules), names = ["A", "B", "C", "D", "Cinder Pup"];
  const powers = (order: string[]) => {
    const s = startPosition(g, { you: { table: order } });
    return Object.fromEntries(viewOf(g, s).zones.find((z) => z.name === "P1 table")!.cards.map((c: any) => [c.name, `${c.stats} ${c.tags ?? ""}`]));
  };
  for (const order of [["B", "A", "D", "C", "Cinder Pup"], ["Cinder Pup", "D", "C", "B", "A"], ["C", "Cinder Pup", "A", "D", "B"]]) expect(powers(order)).toEqual(powers(names));
});

describe("what players know", () => {
  const g = createBattle(withRules(BUSY));
  const start = { you: { hand: ["Look Ahead"], deck: ["Cinder Pup", "Ash Guard", "Fire Dart"] } };
  const LOOK = ["play Look Ahead", "P1 finds Cinder Pup on top", "P1 finds Ash Guard on top", "P1 finds Fire Dart on top"];
  const after = (...moves: string[]) => playTexts(g, [...LOOK, ...moves], 1, startPosition(g, start)).state as BState;
  const sees = (s: BState, p: 0 | 1) => plain(g.observe!(s, p));

  it("is the same for the other player whatever was chosen in secret", () => {
    const one = [["choose Cinder Pup", "done"], ["choose Ash Guard", "done"], ["choose Fire Dart"]].map((moves) => after(...moves));    // nothing is left of the last one
    expect(new Set(one.map((s) => sees(s, 1))).size).toBe(1);
    expect(new Set(one.map((s) => plain(viewOf(g, s, 1)))).size).toBe(1);
    const all = [["Cinder Pup", "Fire Dart"], ["Fire Dart", "Ash Guard"], ["Ash Guard", "Cinder Pup"]].map(([a, b]) => after("done", `choose ${a}`, `choose ${b}`));
    expect(new Set(all.map((s) => sees(s, 1))).size).toBe(1);
    expect(new Set(all.map((s) => sees(s, 0))).size).toBe(3);
  });
  it("is written in the log only for the one who looks", () => {
    const from = startPosition(g, start), finding = g.applyMove(from, move(g, from, "play Look Ahead")), looking = after();
    const lines = (s: BState, text: string) => [0, 1].map((p) => g.logText!(s, move(g, s, text), p));
    expect(lines(finding, "P1 finds Cinder Pup on top")).toEqual(["P1 finds Cinder Pup on top", "P1 finds a card on top"]);
    expect(lines(looking, "choose Cinder Pup")).toEqual(["choose Cinder Pup", "choose a card"]);
    expect(lines(looking, "done")).toEqual(["done", ""]);
  });
  it("is drawn on top of the deck for those who know it, as unknown cards for the other", () => {
    const s = after();
    expect(zoneNames(g, s, "P1 · Deck, top", 0)).toEqual(["Cinder Pup", "Ash Guard", "Fire Dart"]);
    expect(zoneNames(g, s, "P1 · Deck, top", 1)).toEqual([null, null, null]);
    const done = after("choose Cinder Pup", "done", "choose Fire Dart");
    expect([zoneNames(g, done, "P1 · Deck, top", 0), zoneNames(g, done, "P1 · Deck, bottom", 0)]).toEqual([["Fire Dart", "Ash Guard"], ["Cinder Pup"]]);
    expect([zoneNames(g, done, "P1 · Deck, top", 1), zoneNames(g, done, "P1 · Deck, bottom", 1)]).toEqual([undefined, undefined]);
  });
  it("goes with a card that everybody saw, from the table to the hand", () => {
    const s = playTexts(g, ["play Send Home > Ash Guard"], 1, startPosition(g, { you: { hand: ["Send Home", "Fire Dart"], table: ["Ash Guard"] } })).state;
    expect(zoneNames(g, s, "P1 hand (2)", 1)).toEqual([null, "Ash Guard"]);
  });
  it("shows a discarded card at once, and says nothing about those that stay", () => {
    const from = startPosition(g, { you: { hand: ["Hand Limit", "Cinder Pup", "Ash Guard", "Fire Dart", "Flare Up", "Smoke Screen"] } });
    const s = playTexts(g, ["play Hand Limit", "discard Fire Dart"], 1, from).state;
    expect(cardsIn(g, s, 0, "discard")).toEqual(["Fire Dart"]);
    expect(zoneNames(g, s, "P1 hand (4)", 1)).toEqual([null, null, null, null]);
  });
});

it("plays games full of these words: texts, clicks, observations and views hold, and all games end", () => {
  const g = only(BUSY_DECK, BUSY), states = statesOf(g, 3, 150);
  checkTexts(g, states); checkNoLeak(g, states); checkClicks(g, states);
  states.forEach((s, i) => {
    for (const p of [0, 1] as const) {
      const seen = g.observe!(s, p);
      expect(plain(g.observe!(g.determinize!(seen, p, makeRng(i)), p)), `state ${i}, player ${p}`).toBe(plain(seen));
    }
  });
});

it.each<[string, object]>([
  ['nobody can look for cards in a deck; { "top": 1, "of": "deck" } means those on top', { move: { target: { zone: "deck" } }, to: "hand" }],
  ['only their player sees the cards in a hand, so only { "choose": { "of": "you", "zone": "hand" } } can look there', { move: { target: { of: "you", zone: "hand" } }, to: "exile" }],
  ['only their player sees the cards in a hand, so only { "choose": { "of": "you", "zone": "hand" } } can look there', { gainLife: { count: { of: "you", zone: "hand" } } }],
  ['a player can "target" from one zone only; several are for "each" and "count"', { move: { target: { zone: ["discard", "exile"] } }, to: "hand" }],
  ['"other" can\'t stand in a filter within another; put it beside "each", "target", "choose" or "count"', { destroy: { each: { not: { other: true } } } }],
  ['"count" says how many cards to "choose", and this effect lets nobody choose', { destroy: { target: {} }, count: 2 }],
])("says what is wrong with an effect: %s", (message, effect) => {
  const found = problemsOf({ zones: EXILE, cards: { Mine: trick({ do: [effect] }) } });
  expect(found).toHaveLength(1);
  expect(found[0]).toMatch(/^cards › Mine › effect 1/);
  expect(found[0].slice(-message.length)).toBe(message);
});
it.each<[string, object]>([
  ['cards › Mine › cost: a card is played from the hand, where it can\'t be sacrificed; "discard" is for cards in the hand', { cards: { Mine: trick({ cost: { sacrifice: "this" } }) } }],
  ['cards › Mine › cost › sacrifice › choose › zone: only cards in play can be sacrificed, so there is no "zone" to name; "discard" is for cards in the hand', { cards: { Mine: trick({ cost: { sacrifice: { choose: { zone: "hand" } } } }) } }],
  ["cards › Mine › cost › sacrifice › choose › of: only your own cards can be sacrificed", { cards: { Mine: trick({ cost: { sacrifice: { choose: { of: "opponent" } } } }) } }],
  ['cards › Mine › ability 1: only cards in play can be changed, so "zone" can\'t be "discard" here', { cards: { Mine: fighter({ abilities: [{ always: true, give: { power: 1 }, to: { each: { zone: "discard" } } }] }) } }],
  ['cards › Mine › ability 1: "choose" is settled as an effect happens, and this ability has no effects; "each" means all cards like this', { cards: { Mine: fighter({ abilities: [{ always: true, give: { power: 1 }, to: { choose: {} } }] }) } }],
  ['zones › deep: needs "seenBy"', { zones: { deep: { label: "Deep" } } }],
  ['zones: "any" is a word of the format, so it can\'t name a zone', { zones: { any: { label: "Any", seenBy: "everyone" } } }],
  ['zones › energy: "energy" is a resource already, so it can\'t name a zone', { zones: { energy: { label: "Energy", seenBy: "everyone" } } }],
  ['cards › Mine › effect 1: unknown zone "exil". Did you mean "exile"?', { zones: EXILE, cards: { Mine: trick({ do: [{ move: "this", to: "exil" }, { move: "it", to: "exile" }] }) } }],
])("says what is wrong elsewhere: %s", (message, patch) => expect(problemsOf(patch)).toEqual([message]));
