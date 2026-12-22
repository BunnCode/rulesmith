import { expect, it } from "vitest";
import { makeRng } from "../src/core/rng.js";
import { createBattle, type BattleGame } from "../src/games/battle/engine.js";
import { runScenario, startPosition } from "../src/games/battle/scenario.js";
import type { BState } from "../src/games/battle/state.js";
import { moveTextCollisions, replayMoves } from "../src/sim/replay.js";
import { cardsIn, ember, expectScenarios, plain, playTexts, scenariosOf, withoutUnbuilt, withRules } from "./battle-helpers.js";

it("plays Ember Arena's cards", () => expectScenarios(withRules({}), scenariosOf("rulesets/battle/ember-arena", "cards.json")));

const own = { cards: {
  "Fuse Pup": { type: "fighter", cost: {}, power: 1, health: 1, abilities: [{ when: "dies", do: [{ damage: 20, to: "opponent" }] }] },
  "Big Blaze": { type: "trick", cost: {}, defence: 1, do: [{ damage: 1, to: { each: { type: "fighter" } } }] },
  "Both Go Down": { type: "trick", cost: {}, defence: 1, do: [{ damage: 20, to: ["you", "opponent"] }] },
  "Echo": { type: "fighter", power: 1, health: 1, token: true, abilities: [{ when: "enters", do: [{ create: "Echo" }] }] },
  "Shout": { type: "trick", cost: {}, defence: 1, do: [{ create: "Echo" }] },
} };
const pups = { you: { hand: ["Big Blaze"], table: ["Fuse Pup"] }, opponent: { table: ["Fuse Pup"] } };
it("lines up triggers: the last one on the stack happens first", () => {
  expectScenarios(withRules(own), [{ name: "stack", start: pups, moves: ["play Big Blaze"], expect: { winner: "opponent", ending: "life" } }]);
  expectScenarios(withRules({ ...own, responses: false }), [{ name: "in order", start: pups, moves: ["play Big Blaze"], expect: { winner: "you", ending: "life" } }]);
});
it("draws when both players lose, and when abilities never stop", () => expectScenarios(withRules(own), [
  { name: "both", start: { you: { hand: ["Both Go Down"] } }, moves: ["play Both Go Down"], expect: { winner: "draw", ending: "both-lose" } },
  { name: "loop", start: { you: { hand: ["Shout"] } }, moves: ["play Shout"], expect: { winner: "draw", ending: "step-limit" } },
]));
it("ends a loop quickly, even if somebody could answer each time", () => {
  const start = { you: { hand: ["Shout"] }, opponent: { energy: 2, hand: ["Fire Dart"] } };
  expectScenarios(withRules(own), [{ name: "loop", start, moves: ["play Shout"], expect: { winner: "draw", ending: "step-limit" } }]);
});
it("looks at each card in play only a few times to list the moves", () => {
  const dies = { when: "dies", do: [{ gainLife: 1 }] };
  const game = createBattle(withRules({ cards: { Moth: { type: "fighter", cost: {}, power: 1, health: 1, abilities: [dies] } } }));
  const reads = (n: number) => {
    const s = startPosition(game, { you: { energy: 2, hand: ["Fire Dart"], table: new Array(n).fill("Moth") } });
    let count = 0;
    const counted = <T extends object>(list: T): T => new Proxy(list, { get: (t, k) => { count++; return Reflect.get(t, k); } });
    s.happened = counted(s.sides[0].table.map((who) => ({ event: "enters", who })));
    s.cards = counted(s.cards);
    s.sides[0].table = counted(s.sides[0].table);
    s._legal = undefined;
    expect(game.legalMoves(s).length).toBe(4);                                      // P1, P2, one Moth, end turn
    return count;
  };
  expect(reads(400) / reads(200)).toBeLessThan(2.1);
  expect(reads(400)).toBeLessThan(400 * 20);
});
it("asks only players who can answer", () => expectScenarios(withRules({}), [
  { name: "no energy", start: { you: { energy: 1, hand: ["Cinder Pup"] }, opponent: { hand: ["Fire Dart"] } }, moves: ["play Cinder Pup"], legal: ["end turn"] },
  { name: "energy", start: { you: { energy: 1, hand: ["Cinder Pup"] }, opponent: { energy: 2, hand: ["Fire Dart"] } }, moves: ["play Cinder Pup"], legal: ["pass", "play Fire Dart > P1"] },
]));

// From here on: one test for each rule of "How a battle plays" that playing cards makes real.

const trick = (...effects: object[]) => ({ type: "trick", cost: {}, defence: 1, do: effects });
const fighter = (...abilities: object[]) => ({ type: "fighter", cost: {}, power: 1, health: 1, abilities });
/** Ember Arena with these cards added. */
const withCards = (cards: object, patch: object = {}): BattleGame => createBattle(withRules({ ...patch, cards }));
/** What can be done after these moves, and by whom. */
const after = (game: BattleGame, start: object, ...moves: string[]) => {
  const { state, legal } = playTexts(game, moves, 1, startPosition(game, start));
  return { player: game.actor(state), legal, state: state as BState };
};
const passes = (game: BattleGame, scenario: object) => expect(runScenario(game, { name: "x", moves: [], ...scenario })).toEqual([]);

const FIGHTER = { target: { type: "fighter" } };
it("does nothing once all targets are gone, and the rest while one is left", () => {
  const game = withCards({ Twin: trick({ damage: 1, to: FIGHTER }, { damage: 1, to: FIGHTER }, { gainLife: 5 }) });
  const start = { you: { hand: ["Twin"] }, opponent: { energy: 4, hand: ["Fire Dart", "Fire Dart"], table: ["Cinder Pup", "Ash Guard"] } };
  const one = ["play Twin > P2 Cinder Pup > P2 Ash Guard", "play Fire Dart > Cinder Pup"];
  passes(game, { start, moves: one, expect: { you: { life: 25, discard: ["Twin"] }, cards: { "P2 Ash Guard": { damage: 1 } } } });
  const all = ["play Twin > P2 Cinder Pup > P2 Cinder Pup", "play Fire Dart > Cinder Pup"];
  passes(game, { start, moves: all, expect: { you: { life: 20, discard: ["Twin"] } } });
});
it("puts a card that would go to the table on the discard pile if all its targets are gone", () => {
  const game = withCards({ Hunter: { ...fighter(), do: [{ damage: 1, to: FIGHTER }] } });
  const start = { you: { hand: ["Hunter"] }, opponent: { energy: 2, hand: ["Fire Dart"], table: ["Cinder Pup"] } };
  passes(game, { start, moves: ["play Hunter > P2 Cinder Pup", "play Fire Dart > Cinder Pup"], expect: { you: { table: 0, discard: ["Hunter"] } } });
  passes(game, { start, moves: ["play Hunter > P2 Cinder Pup"], expect: { you: { table: ["Hunter"], discard: 0 }, opponent: { table: 0 } } });
});
it("can't play a card without a target for each choice, and lists every combination", () => {
  const game = withCards({ Pair: trick({ damage: 1, to: { target: { of: "you" } } }, { damage: 1, to: { target: { of: "opponent" } } }) });
  const plays = (you: string[], opponent: string[]) => after(game, { you: { hand: ["Pair"], table: you }, opponent: { table: opponent } }).legal;
  expect(plays(["Ash Guard"], [])).toEqual(["end turn"]);
  expect(plays(["Ash Guard", "Cinder Pup"], ["Ember", "Ash Guard"])).toEqual([
    "play Pair > Ash Guard > P2 Ember", "play Pair > Ash Guard > P2 Ash Guard",
    "play Pair > Cinder Pup > P2 Ember", "play Pair > Cinder Pup > P2 Ash Guard", "end turn",
  ]);
});
it("aims at anything only if damage can destroy it", () => {
  const relic = { types: { relic: { play: "main", goesTo: "table" } } };
  const start = { you: { energy: 2, hand: ["Fire Dart"], table: ["Old Relic", "Cinder Pup"] } };
  const legal = ["play Fire Dart > P1", "play Fire Dart > P2", "play Fire Dart > Cinder Pup", "end turn"];
  expect(after(withCards({ "Old Relic": { type: "relic" } }, relic), start).legal).toEqual(legal);
});

it("runs all effects of a card before it looks who has lost or what has died", () => {
  const game = withCards({
    Gamble: trick({ damage: 5, to: "you" }, { gainLife: 5 }),
    Purge: trick({ damage: 1, to: { each: {} } }, { draw: 1 }, { create: "Ember" }, { damage: 20, to: "opponent" }),
  });
  passes(game, { start: { you: { life: 5, hand: ["Gamble"] } }, moves: ["play Gamble"], legal: ["end turn"], expect: { you: { life: 5 } } });
  // Losing comes first: the game is over before the damaged pup is destroyed.
  const table = ["Cinder Pup"];
  passes(game, { start: { you: { hand: ["Purge"], table } }, moves: ["play Purge"], expect: { you: { hand: 1, table: ["Cinder Pup", "Ember"] }, winner: "you" } });
  // Between the effects nobody is asked, although the other could answer.
  const drawn = after(game, { you: { hand: ["Purge"], table, deck: ["Ash Guard"] }, opponent: { life: 30, energy: 2, hand: ["Fire Dart"] } }, "play Purge", "pass", "P1 draws Ash Guard");
  expect([drawn.player, drawn.legal]).toEqual([0, ["end turn"]]);
  expect(cardsIn(game, drawn.state, 0, "table")).toEqual(["Ember"]);
});

it("lines up one player's triggers in the order in which the cards came into play", () => {
  const cards = {
    "Good Pup": fighter({ when: "dies", do: [{ damage: 20, to: "opponent" }] }), "Bad Pup": fighter({ when: "dies", do: [{ damage: 20, to: "you" }] }),
    "Big Blaze": own.cards["Big Blaze"],
  };
  const winner = (table: string[], responses: boolean) =>
    after(withCards(cards, { responses }), { you: { hand: ["Big Blaze"], table } }, "play Big Blaze").state.outcome!.scores;
  expect(winner(["Good Pup", "Bad Pup"], true)).toEqual([0, 1]);
  expect(winner(["Bad Pup", "Good Pup"], true)).toEqual([1, 0]);
  expect(winner(["Good Pup", "Bad Pup"], false)).toEqual([1, 0]);
  expect(winner(["Bad Pup", "Good Pup"], false)).toEqual([0, 1]);
});
it("lines up the active player's triggers first, even if their cards came later", () => {
  const start = { turn: 2, you: { table: ["Fuse Pup"] }, opponent: { hand: ["Big Blaze"], table: ["Fuse Pup"] } };
  const scenario = (winner: string) => ({ start, moves: ["play Big Blaze"], expect: { winner, ending: "life" } });
  passes(withCards(own.cards), scenario("you"));
  passes(withCards(own.cards, { responses: false }), scenario("opponent"));
});
it("asks for a trigger's targets as it goes on the stack, and drops it if there are none", () => {
  const sting = (...picks: object[]) => fighter({ when: "enters", do: [...picks.map((to) => ({ damage: 1, to })), { gainLife: 1 }] });
  const game = withCards({ Wasp: sting({ target: { of: "opponent" } }), Hornet: sting(FIGHTER, { target: "any" }) });
  const alone = after(game, { you: { hand: ["Wasp"] } }, "play Wasp");
  expect([alone.legal, alone.state.sides[0].life]).toEqual([["end turn"], 20]);
  const start = { you: { hand: ["Hornet"] }, opponent: { energy: 2, hand: ["Fire Dart"], table: ["Ash Guard"] } };
  const first = after(game, start, "play Hornet", "pass");
  expect([first.player, first.legal]).toEqual([0, ["choose Hornet", "choose P2 Ash Guard"]]);
  expect(after(game, start, "play Hornet", "pass", "choose P2 Ash Guard").legal).toEqual(["choose P1", "choose P2", "choose Hornet", "choose P2 Ash Guard"]);
  const asked = after(game, start, "play Hornet", "pass", "choose P2 Ash Guard", "choose P2");
  expect([asked.player, asked.legal.at(-1), asked.state.sides[1].life]).toEqual([1, "pass", 20]);       // it can be answered
  passes(game, { start, moves: ["play Hornet", "choose P2 Ash Guard", "choose P2"], expect: { you: { life: 21 }, opponent: { life: 19 }, cards: { "P2 Ash Guard": { damage: 1 } } } });
});

it("asks the active player first, then the other, and again after each thing that happens", () => {
  const game = createBattle(withRules({}));
  const start = { you: { energy: 6, hand: ["Fire Dart", "Fire Dart", "Warm Hearth"] }, opponent: { energy: 2, hand: ["Warm Hearth"] } };
  const at = (...moves: string[]) => {
    const { player, legal, state } = after(game, start, "play Fire Dart > P2", ...moves);
    return [player, legal.includes("pass"), state.stack.length, state.sides[1].life];
  };
  expect(at()).toEqual([0, true, 1, 20]);
  expect(at("pass")).toEqual([1, true, 1, 20]);
  expect(at("pass", "play Warm Hearth")).toEqual([0, true, 2, 20]);
  expect(at("pass", "play Warm Hearth", "pass")).toEqual([0, true, 1, 24]);             // the other has nothing left
  expect(at("pass", "pass")).toEqual([0, false, 0, 17]);
});
it("offers only cards for any time and abilities as an answer, and nothing in the other's turn otherwise", () => {
  const game = createBattle(withRules({}));
  const start = { you: { energy: 2, hand: ["Warm Hearth"] }, opponent: { energy: 3, hand: ["Cinder Pup", "Warm Hearth"], table: ["Kiln Keeper"] } };
  expect(after(game, start, "play Warm Hearth").legal).toEqual(["play Warm Hearth", "use Kiln Keeper > P1", "use Kiln Keeper > P2", "use Kiln Keeper > Kiln Keeper", "pass"]);
  expect(after(createBattle(withRules({ responses: false })), start, "play Warm Hearth")).toMatchObject({ player: 0, legal: ["end turn"] });
});
it("opens no window in a phase where nobody can act", () => {
  const loses = [{ you: { life: { atMost: 0 } } }], mourner = fighter({ when: "emptyDraw", do: [{ damage: 1, to: "you" }] });
  const start = { you: { energy: 2, hand: ["Warm Hearth"] }, opponent: { deck: [], table: ["Mourner"] } };
  const next = after(withCards({ Mourner: mourner }, { loses }), start, "end turn");
  expect([next.player, next.legal, next.state.sides[1].life]).toEqual([1, ["end turn"], 19]);
});

it("lets an ability that is paid for be used, by number if a card has several", () => {
  const forge = fighter({ pay: { energy: 1, note: "x" }, do: [{ gainLife: 1 }] }, { when: "dies", do: [{ draw: 1 }] }, { pay: { tap: "this" }, do: [{ gainLife: 2 }] });
  const game = withCards({ Forge: forge });
  const start = { you: { energy: 1, table: ["Forge"] } };
  expect(after(game, start).legal).toEqual(["use Forge", "use Forge (2)", "end turn"]);
  passes(game, { start, moves: ["use Forge (2)", "use Forge"], notLegal: ["use Forge", "use Forge (2)"], expect: { you: { life: 23, energy: 0 }, cards: { Forge: { ready: false } } } });
});
it("takes every part of a cost, and offers nothing that can't be paid", () => {
  const game = withCards({ Rite: { type: "trick", cost: { energy: 1, ore: 2 }, defence: 1, do: [{ gainLife: 1 }] } }, { resources: { kinds: ["energy", "ore"] } });
  expect(after(game, { you: { energy: 5, ore: 1, hand: ["Rite"] } }).legal).toEqual(["end turn"]);
  passes(game, { start: { you: { energy: 5, ore: 2, hand: ["Rite"] } }, moves: ["play Rite"], expect: { you: { energy: 4, ore: 0, life: 21 } } });
});

it("offers cards that are alike once", () => {
  const game = createBattle(withRules({}));
  const darts = { energy: 4, hand: ["Fire Dart", "Fire Dart"] };
  const aims = (table: unknown[], ...moves: string[]) =>
    after(game, { turn: 3, you: darts, opponent: { table } }, ...moves).legal.filter((t) => t.includes("Cinder")).map((t) => t.replace("play Fire Dart > P2 Cinder Pup", "pup"));
  expect(aims(["Cinder Pup", "Cinder Pup"])).toEqual(["pup"]);
  expect(aims(["Cinder Pup", { card: "Cinder Pup", ready: false }])).toEqual(["pup", "pup #2"]);
  expect(aims(["Cinder Pup", { card: "Cinder Pup", new: true }])).toEqual(["pup", "pup #2"]);
  // One of them is about to be hit: now it matters which.
  expect(aims(["Cinder Pup", "Cinder Pup", "Cinder Pup"], "play Fire Dart > P2 Cinder Pup")).toEqual(["pup", "pup #2"]);
  // One entered this turn, and rules may ask for that.
  const start = { turn: 3, you: { energy: 3, hand: ["Fire Dart", "Cinder Pup"], table: [{ card: "Cinder Pup", new: true }] } };
  expect(after(game, start, "play Cinder Pup", "pass").legal).toEqual(["P1", "P2", "Cinder Pup", "Cinder Pup #2"].map((t) => `play Fire Dart > ${t}`).concat("end turn"));
  // Triggers go by order of arrival, so with another trigger between them two cards aren't the same.
  const dies = (to: string) => fighter({ when: "dies", do: [{ damage: 20, to }] });
  const table = (cards: object, ...names: string[]) =>
    after(withCards({ Bad: dies("you"), Good: dies("opponent"), ...cards }), { you: { energy: 2, hand: ["Fire Dart"], table: names } }).legal.map((t) => t.split(" > ")[1]).slice(2, -1);
  expect(table({}, "Bad", "Good", "Bad")).toEqual(["Bad", "Good", "Bad #2"]);
  expect(table({}, "Bad", "Bad", "Bad", "Good")).toEqual(["Bad", "Good"]);
  expect(table({}, "Bad", "Cinder Pup", "Bad")).toEqual(["Bad", "Cinder Pup"]);
  expect(table({}, "Cinder Pup", "Good", "Cinder Pup")).toEqual(["Cinder Pup", "Good"]);
  const watcher = { Watcher: fighter({ asSoonAs: { each: { damage: 5 } }, do: [{ damage: 1, to: "you" }] }) };
  expect(table(watcher, "Bad", "Watcher", "Bad")).toEqual(["Bad", "Watcher"]);
  expect(table(watcher, "Watcher", "Bad", "Watcher")).toEqual(["Watcher", "Bad"]);
  expect(table({ ...watcher, Ender: watcher.Watcher }, "Watcher", "Ender", "Watcher")).toEqual(["Watcher", "Ender", "Watcher #2"]);
  // What happens as a card comes into play is over, so its order doesn't matter for that.
  const enters = { Host: fighter({ when: "enters", do: [{ gainLife: 1 }] }), Both: fighter({ when: ["enters", "dies"], do: [{ gainLife: 1 }] }) };
  expect(table(enters, "Host", "Good", "Host")).toEqual(["Host", "Good"]);
  expect(table(enters, "Bad", "Host", "Bad")).toEqual(["Bad", "Host"]);
  expect(table(enters, "Bad", "Both", "Bad")).toEqual(["Bad", "Both", "Bad #2"]);
  // An ability aims at its own card or at another, and that isn't the same.
  const keepers = after(game, { you: { energy: 1, table: ["Kiln Keeper", "Kiln Keeper", "Kiln Keeper"] } }).legal;
  expect(keepers).toEqual(["use Kiln Keeper > P1", "use Kiln Keeper > P2", "use Kiln Keeper > Kiln Keeper", "use Kiln Keeper > Kiln Keeper #2", "end turn"]);
});

it("ends what lay on a card when it leaves play, frees its number, and lets tokens disappear", () => {
  const game = createBattle(withRules({}));
  const table = [{ card: "Ash Guard", damage: 2, ready: false }, "Ash Guard", "Ember"];
  const { state } = after(game, { you: { energy: 8, hand: ["Burn to Ash", "Ash Guard", "Fire Dart"], table } }, "play Burn to Ash > Ash Guard", "pass", "play Ash Guard");
  expect(cardsIn(game, state, 0, "discard")).toEqual(["Ash Guard", "Burn to Ash"]);
  expect(state.cards[state.sides[0].discard[0]]).toMatchObject({ damage: 0, ready: true, nr: 0 });
  expect(state.sides[0].table.map((ref) => state.cards[ref]!.nr)).toEqual([2, 1, 1]);
  passes(game, { start: { you: { energy: 2, hand: ["Fire Dart"], table } }, moves: ["play Fire Dart > Ember"], expect: { you: { table: 2, discard: ["Fire Dart"] } } });
  // A token that was in a hand is gone, too, whether it happened or lost its targets.
  const wish = withCards({ Wish: { ...trick({ gainLife: 1 }), token: true }, Curse: { ...trick({ destroy: FIGHTER }), token: true } });
  passes(wish, { start: { you: { hand: ["Wish"] } }, moves: ["play Wish"], expect: { you: { life: 21, hand: 0, discard: 0 } } });
  const start = { you: { hand: ["Curse"] }, opponent: { energy: 2, hand: ["Fire Dart"], table: ["Cinder Pup"] } };
  passes(wish, { start, moves: ["play Curse > P2 Cinder Pup", "play Fire Dart > Cinder Pup"], expect: { you: { hand: 0, discard: 0 } } });
});

it("points at what an effect dealt with, at this card, and at nothing that has left play", () => {
  const game = withCards({
    Spark: trick({ create: "Ember" }, { damage: 1, to: "it" }), Doom: trick({ destroy: { each: { of: "opponent" } } }, { damage: 3, to: "it" }, { damage: 1, to: ["it", "you"] }),
    Waker: fighter({ pay: { tap: "this" }, do: [{ ready: "this" }, { damage: 1, to: ["this", { each: {} }] }] }),
  });
  passes(game, { start: { you: { hand: ["Spark"] } }, moves: ["play Spark"], expect: { you: { table: 0 } } });
  passes(game, { start: { you: { hand: ["Doom"] }, opponent: { table: ["Ash Guard"] } }, moves: ["play Doom"], expect: { you: { life: 19 }, opponent: { discard: ["Ash Guard"] } } });
  // A card that is meant twice is dealt with once.
  passes(game, { start: { you: { table: ["Waker", "Ash Guard"] } }, moves: ["use Waker"], expect: { you: { discard: ["Waker"] }, cards: { "Ash Guard": { damage: 1 } } } });
});

it("counts the first time in a turn", () => {
  const loses = [{ you: { life: { atMost: 0 } } }];
  const mourner = (limit: object) => withCards({ Mourner: fighter({ when: ["enters", "emptyDraw"], ...limit, do: [{ damage: 1, to: "opponent" }] }), Read: trick({ draw: 3 }) }, { loses });
  const start = { you: { hand: ["Read"], deck: ["Ember"], table: ["Mourner"] }, opponent: { deck: [] } };
  passes(mourner({}), { start, moves: ["play Read"], expect: { opponent: { life: 18 } } });
  passes(mourner({ limit: "firstEachTurn" }), { start, moves: ["play Read"], expect: { opponent: { life: 19 } } });
  passes(mourner({ limit: "firstEachTurn" }), { start, moves: ["play Read", "end turn", "end turn"], expect: { opponent: { life: 18 } } });
  // An event of the card and one of its player count together.
  const fresh = { ...start, you: { hand: ["Mourner", "Read"], deck: ["Ember"] } };
  passes(mourner({}), { start: fresh, moves: ["play Mourner", "pass", "play Read"], expect: { opponent: { life: 17 } } });
  passes(mourner({ limit: "firstEachTurn" }), { start: fresh, moves: ["play Mourner", "pass", "play Read"], expect: { opponent: { life: 19 } } });
});
it("lets rules of the game set off by a player happen to that player", () => {
  const rule = { when: "emptyDraw", do: [{ damage: 3, to: "you" }] };
  const game = withCards({}, { loses: [{ you: { life: { atMost: 0 } } }], gameRules: [...ember().gameRules, rule] });
  passes(game, { start: { opponent: { deck: [] } }, moves: ["end turn"], expect: { you: { life: 20 }, opponent: { life: 17 } } });
  // Even while the game is set up: P1 has 1 card and should draw 5.
  const small = withCards({}, { loses: game.rules.loses, gameRules: [rule], decks: { Tiny: { cards: { "Ash Guard": 1 } } }, seats: ["Tiny", "Slow Burn"] });
  expect(playTexts(small, []).state).toMatchObject({ turn: 0, sides: [{ life: 20 }, { life: 20 }] });
  expect(playTexts(small, ["keep", "keep"]).state.sides[0].life).toBe(20 - 5 * 3);
});

it("does what must happen as soon as something is true, until nothing changes", () => {
  const warden = fighter({ asSoonAs: { each: { of: "opponent", ready: false } }, do: [{ destroy: "it" }] });
  const game = withCards({ Warden: warden });
  passes(game, { start: { you: { table: ["Warden", { card: "Ash Guard", ready: false }] }, opponent: { table: [{ card: "Ash Guard", ready: false }] } }, expect: { you: { table: 2 }, opponent: { table: 0 } } });
  const rules = (...effects: object[]) => withCards({}, { gameRules: [{ asSoonAs: { each: { type: "fighter" } }, do: effects }] });
  passes(rules({ ready: "it" }), { start: { you: { table: ["Ash Guard"] } }, legal: ["end turn"] });             // it is ready already
  passes(rules({ damage: 1, to: "you" }), { start: { opponent: { table: ["Ash Guard"] } }, expect: { winner: "you", ending: "life" } });  // "you": the card's owner
});
it("counts cards and remembers what happened to whom", () => {
  const ends = (loses: object, start: object, ...moves: string[]) => after(createBattle(withRules({ loses: [loses] })), start, ...moves).state.outcome;
  const two = { count: { of: "you", type: "fighter" }, atLeast: 2 };
  expect(ends(two, { you: { table: ["Ember"] }, opponent: { table: ["Ember"] } })).toBeNull();
  expect(ends(two, { opponent: { table: ["Ember", "Ember"] } })).toEqual({ scores: [1, 0], reason: "count" });
  const start = { you: { energy: 2, hand: ["Fire Dart"] }, opponent: { table: ["Cinder Pup"] } };
  const dart = "play Fire Dart > P2 Cinder Pup";
  expect(ends({ happened: "dies", who: "you" }, start, dart)).toEqual({ scores: [1, 0], reason: "dies" });
  expect(ends({ happened: "dies", who: "opponent" }, start, dart)).toEqual({ scores: [0, 1], reason: "dies" });
  expect(ends({ happened: "enters", who: "you" }, start, dart)).toBeNull();
});

it("doesn't tell the other player which draw a played card was", () => {
  const game = createBattle(withRules({}));
  const seen = (hand: string[], ...moves: string[]) => {
    const { state } = after(game, { turn: 2, opponent: { energy: 8, hand } }, ...moves);
    return plain(game.observe!(state, 0));
  };
  const a = ["Cinder Pup", "Fire Dart", "Ash Guard", "Warm Hearth"], b = ["Warm Hearth", "Ash Guard", "Fire Dart", "Cinder Pup"];
  for (const moves of [["play Cinder Pup"], ["play Warm Hearth"], ["play Ash Guard", "play Fire Dart > P1"]]) {
    expect(seen(a, ...moves)).toBe(seen(b, ...moves));
  }
  const { state } = after(game, { turn: 2, opponent: { energy: 8, hand: a } }, "play Fire Dart > P1");
  expect(cardsIn(game, state, 1, "hand")).toEqual(["Cinder Pup", "Ash Guard", "Warm Hearth"]);
});
/** Rules that are true all the time: some change nothing when they act, and must leave no trace either. */
const eager = fighter({ asSoonAs: { each: { of: "you", type: "fighter" } }, do: [{ ready: "it" }] });
it.each([[[]], [["Eager"]], [["Eager", "Eager", "Ash Guard"]]])("doesn't tell a player whether the other was asked and passed, or couldn't answer, with %j in play", (table) => {
  const game = withCards({ Eager: eager });
  // Seen by one player: the other holds a card that could answer, or one that can't. Hand and deck together are the same.
  const views = (viewer: 0 | 1, hand: string, deck: string, ...moves: string[]) => {
    const holder = { energy: 3, hand: ["Cinder Pup", hand], deck: [deck], table }, viewing = { energy: 2, hand: ["Cinder Pup"], deck: ["Ember"], table };
    const start = viewer === 0 ? { you: viewing, opponent: { ...holder, energy: 2 } } : { you: holder, opponent: viewing };
    const { state } = after(game, start, "play Cinder Pup", ...moves);
    return [state.stack.length, plain(game.observe!(state, viewer))];
  };
  for (const viewer of [0, 1] as const) {
    const asked = views(viewer, "Warm Hearth", "Ash Guard", "pass"), skipped = views(viewer, "Ash Guard", "Warm Hearth");
    expect(asked[0]).toBe(0);
    expect(asked).toEqual(skipped);
  }
});
it("shows nothing of a hand when its player could answer, and imagines hands that couldn't", () => {
  const game = createBattle(withRules({}));
  const answering = (hand: string, deck: string[]) =>
    game.observe!(after(game, { you: { energy: 1, hand: ["Cinder Pup"] }, opponent: { energy: 2, hand: [hand], deck } }, "play Cinder Pup").state, 0);
  const obs = answering("Fire Dart", ["Warm Hearth", "Ash Guard"]), legal = new Set<string>();
  expect(plain(answering("Warm Hearth", ["Fire Dart", "Ash Guard"]))).toBe(plain(obs));
  for (let seed = 0; seed < 30; seed++) {
    const d = game.determinize!(obs, 0, makeRng(seed));
    legal.add(game.legalMoves(d).map((m) => game.moveToString(d, m)).join());
  }
  expect([...legal].sort()).toEqual(["pass", "play Fire Dart > P1,play Fire Dart > P2,pass", "play Warm Hearth,pass"]);
});

it("replays random games to the same end, with a text of its own for every move", () => {
  const game = createBattle(withoutUnbuilt());
  expect(moveTextCollisions(game, 1, 20, 600)).toEqual([]);
  let plays = 0;
  for (const seed of [1, 2, 3, 4]) {
    const rng = makeRng(seed), texts: string[] = [];
    let s = game.initialState();
    while (game.actor(s) !== null) {
      const legal = game.legalMoves(s), m = legal[Math.floor(rng() * legal.length)];
      texts.push(game.moveToString(s, m));
      s = game.applyMove(s, m);
    }
    plays += texts.filter((t) => t.startsWith("play ")).length;
    expect(plain(replayMoves(game, texts).states.at(-1))).toBe(plain(s));
  }
  expect(plays).toBeGreaterThan(20);
});

it("says what it can't play yet instead of leaving it out", () => {                 // until Task 7 builds it
  const game = createBattle(withRules({}));
  const cannot = (word: string, start: object, ...moves: string[]) =>
    expect(runScenario(game, { name: "x", start: { you: { energy: 8, ...start } }, moves })).toEqual([`${moves.length ? `move 1 ("${moves[0]}")` : "start"}: battle: the engine can't play "${word}" yet`]);
  cannot("always", { table: ["Torch Bearer"] });
  cannot("while", { hand: ["Pack Howler"] }, "play Pack Howler");
  cannot("give", { hand: ["Flare Up"], table: ["Ash Guard"] }, "play Flare Up > Ash Guard");
  cannot("attacking", { hand: ["Smoke Screen"], table: ["Ash Guard"] });
  expect(() => withCards({}, { gameRules: [{ always: true, give: { power: 1 }, to: { each: {} } }] })).toThrow('can\'t play "always" yet');
});
