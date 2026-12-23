import { describe, expect, it } from "vitest";
import { readCard } from "../src/games/battle/english.js";
import { battleJsonSchemas } from "../src/games/battle/format.js";
import { ember, load, withRules } from "./battle-helpers.js";

const sentences = [
  "Cinder Pup. Fighter, cost 1, 2/1.",
  "Spark Runner. Fighter, cost 2, 2/2. Swift (the first time this attacks each turn, ready it). When this hits, draw a card.",
  "Coal Hatchling. Fighter, cost 2, 2/1. When this dies, create an Ember.",
  "Torch Bearer. Fighter, cost 2, 1/3. Your other fighters get +1 power.",
  "Flame Dancer. Fighter, cost 3, 3/2. When this enters, deal 1 damage to any target.",
  "Pack Howler. Fighter, cost 3, 2/3. While you have 3 or more fighters, this gets +2 power.",
  "Kiln Keeper. Fighter, cost 3, 1/4. Pay 1 and tap this: deal 1 damage to any target.",
  "Ash Guard. Fighter, cost 4, 3/6.",
  "Smoulder Giant. Fighter, cost 6, 6/6. When this attacks, draw a card.",
  "Ember. Fighter token, 1/1.",
  "Smoke Screen. Trick, cost 1, defence 3. Target attacking card gets −2 power until end of turn.",
  "Flare Up. Trick, cost 1, defence 2. Target fighter you have gets +2 power and swift until end of turn.",
  "Fire Dart. Trick, cost 2, defence 2. Deal 3 damage to any target.",
  "Warm Hearth. Trick, cost 2, defence 3. Gain 4 life.",
  "Burn to Ash. Trick, cost 4, defence 2. Destroy target fighter.",
];

/** A card "Owl" added to Ember Arena: what stands after its name and type. */
function owl(card: object, patch: Record<string, any> = {}): string {
  const rules = withRules({ ...patch, cards: { ...patch.cards, Owl: { type: "fighter", ...card } } });
  return readCard(rules, "Owl").replace(/^Owl\. Fighter(\. |, |\.$)/, "");
}
const FIGHTER = { target: { type: "fighter" } };
const does = (...effects: object[]) => owl({ abilities: [{ when: "dies", do: effects }] });
const always = (to: object | string, give: object = { power: 1 }) =>
  owl({ abilities: [{ always: true, give, to }] }, { cards: { "Cinder Pup": { tag: ["Canine", "Feline"] } } });

describe("battle: cards as sentences", () => {
  const rules = withRules({});
  it.each(sentences)("%s", (s) => expect(readCard(rules, s.split(".")[0])).toBe(s));

  const lands = load("rulesets/battle/lands-and-creatures");
  it.each([
    "Night Moth. Creature, cost 1 moon, 1/1. Soaring (this can't be defended by cards without soaring).",
    "Read the Stars. Ritual, cost 1 moon. Foresee 2 (look at the top 2 cards of your deck; put any of them at the bottom and the rest back on top in any order). Draw a card.",
    "Undo the Knot. Charm, cost 1 any + 1 moon. The player of target card being played may pay 2. If they don't, cancel it.",
  ])("%s", (s) => expect(readCard(lands, s.split(".")[0])).toBe(s));

  it("reads every card of Ember Arena above", () => {
    expect(sentences.map((s) => s.split(".")[0]).sort()).toEqual(Object.keys(ember().cards).sort());
  });

  it("joins a list of events", () => {
    expect(owl({ abilities: [{ when: ["enters", "dies"], do: [{ draw: 1 }] }] })).toBe("When this enters or dies, draw a card.");
    expect(owl({ abilities: [{ when: ["enters", "attacks", "emptyDraw"], limit: "firstEachTurn", do: [{ draw: 1 }] }] }))
      .toBe("The first time this enters, attacks or you should draw from an empty deck each turn, draw a card.");
  });

  it("reads several effects in order", () => {
    expect(does({ draw: 2 }, { gainLife: 1 }, { damage: 2, to: "opponent" }))
      .toBe("When this dies, draw 2 cards, then gain 1 life, then deal 2 damage to the opponent.");
    expect(owl({ do: [{ draw: 0 }, { create: "Ember" }] })).toBe("Draw 0 cards, then create an Ember.");
  });

  it("names the kinds of a game with several, in the order written", () => {
    const resources = { kinds: ["energy", "sun"] };
    expect(owl({ cost: { any: 1, sun: 1 } }, { resources })).toBe("cost 1 any + 1 sun.");
    expect(owl({ abilities: [{ pay: { sun: 2, energy: 1, tap: "this" }, do: [{ ready: "this" }] }] }, { resources }))
      .toBe("Pay 2 sun + 1 energy and tap this: ready this.");
  });

  it("reads a cost that is only a tap, and one that is nothing", () => {
    expect(owl({ abilities: [{ pay: { tap: "this" }, do: [{ draw: 1 }] }] })).toBe("Tap this: draw a card.");
    expect(owl({ abilities: [{ pay: {}, do: [{ draw: 1 }] }] })).toBe("Pay nothing: draw a card.");
  });

  it("says a keyword without a limit, and several keywords", () => {
    const keywords = { eager: { when: "enters", do: [{ ready: "this" }] }, armoured: { always: true, give: { health: 2 } } };
    expect(owl({ keywords: ["eager", "armoured"] }, { keywords }))
      .toBe("Eager (when this enters, ready it). Armoured (this gets +2 health).");
  });

  it("says \"them\" of several cards that were last dealt with", () => {
    const all = { each: { of: "you", type: "fighter" } }, exile = { zones: { exile: { label: "Exile", seenBy: "everyone" } } };
    expect(does({ destroy: all }, { move: "it", to: "hand" })).toBe("When this dies, destroy your fighters, then return them to their owners' hand.");
    expect(does({ create: "Ember", count: 2 }, { give: { power: 1 }, to: "it" }, { ready: "it" })).toBe("When this dies, create 2 Embers, then they get +1 power, then ready them.");
    expect(does({ create: "Ember" }, { give: { power: 1 }, to: "it" }, { ready: "it" })).toBe("When this dies, create an Ember, then it gets +1 power, then ready it.");
    expect(owl({ do: [{ move: { top: 2, of: "deck" }, to: "exile" }, { give: { can: "be played" }, to: "it", until: "endOfTurn" }] }, exile))
      .toBe("Put the top 2 cards of your deck into exile. You can play them until end of turn.");
  });

  it("calls this card \"it\" only just after naming it, and never confuses the two", () => {
    expect(does({ ready: "this" }, { destroy: "this" })).toBe("When this dies, ready it, then destroy this.");
    expect(does({ ready: "it" })).toBe("When this dies, ready what was last dealt with.");
    expect(does({ destroy: { target: {} } }, { ready: "it" })).toBe("When this dies, destroy target card, then ready it.");
    expect(owl({ abilities: [{ when: "emptyDraw", do: [{ destroy: "this" }] }] }))
      .toBe("When you should draw from an empty deck, destroy this.");
  });

  it("reads who is picked", () => {
    expect(does({ damage: 1, to: "you" })).toBe("When this dies, deal 1 damage to you.");
    expect(does({ damage: 1, to: { each: {} } })).toBe("When this dies, deal 1 damage to all cards.");
    expect(does({ destroy: { each: { of: "opponent", type: "fighter" } } })).toBe("When this dies, destroy the opponent's fighters.");
    expect(does({ destroy: { target: { of: "opponent" } } })).toBe("When this dies, destroy target card the opponent has.");
    expect(does({ damage: 20, to: ["you", "opponent"] })).toBe("When this dies, deal 20 damage to you and the opponent.");
    expect(does({ destroy: ["this", FIGHTER, { each: { of: "you" } }] })).toBe("When this dies, destroy it, target fighter and your cards.");
    expect(does({ give: { power: 1 }, to: ["this", FIGHTER] })).toBe("When this dies, it and target fighter get +1 power.");
    expect(owl({ abilities: [{ always: true, give: { power: -1, health: 0, keywords: ["swift"] } }] }))
      .toBe("This gets −1 power, +0 health and swift.");
  });

  it("reads conditions", () => {
    const when = (condition: object) => owl({ abilities: [{ while: condition, give: { power: 1 } }] });
    expect(when({ count: { type: "trick" }, atLeast: 1 })).toBe("While there are 1 or more tricks, this gets +1 power.");
    expect(when({ count: { of: "opponent", other: true }, atLeast: 2 }))
      .toBe("While the opponent has 2 or more other cards, this gets +1 power.");
    expect(when({ you: { life: { atMost: 5 }, energy: 2 } }))
      .toBe("While you have 5 or less life and exactly 2 energy, this gets +1 power.");
    expect(when({ happened: "attacks" })).toBe("While this has attacked this turn, this gets +1 power.");
    expect(when({ happened: "dies", who: "opponent" }))
      .toBe("While one of the opponent's cards has died this turn, this gets +1 power.");
    expect(when({ happened: "enters", who: "you" })).toBe("While one of your cards has entered this turn, this gets +1 power.");
    expect(when({ happened: "hits" })).toBe("While this has hit this turn, this gets +1 power.");
    expect(when({ happened: "emptyDraw" })).toBe("While you have had to draw from an empty deck this turn, this gets +1 power.");
    expect(when({ happened: "emptyDraw", who: "opponent" }))
      .toBe("While the opponent has had to draw from an empty deck this turn, this gets +1 power.");
  });

  it("reads an ability that waits for a card to be in a state", () => {
    expect(owl({ abilities: [{ asSoonAs: { each: { of: "you", attacking: true, damage: { atLeast: "health" } } }, do: [{ destroy: "it" }] }] }))
      .toBe("As soon as there is an attacking card you have with damage of at least its health, destroy it.");
  });

  // Each field a filter has must show in the sentence; a new field needs an example here.
  const fields: Record<string, [unknown, string]> = {
    of: ["you", "your cards"],
    type: [["trick", "fighter"], "all tricks or fighters"],
    tag: [["Canine", "Feline"], "all Canine or Feline cards"],
    name: ["Cinder Pup", "all cards named Cinder Pup"],
    keyword: ["swift", "all cards with swift"],
    zone: [["table", "combat"], "all cards on the table or defending"],
    not: [{ type: "trick" }, "all cards that are not tricks"],
    anyOf: [[{ tag: "Canine" }, { keyword: "swift" }, { ready: true }], "all cards that are Canine cards, have swift or are ready"],
    cost: [{ atMost: 2 }, "all cards with 2 or less cost"],
    other: [true, "all other cards"],
    ready: [false, "all tapped cards"],
    attacking: [false, "all non-attacking cards"],
    defending: [true, "all defending cards"],
    defended: [false, "all undefended cards"],
    here: ["since your turn began", "all cards that have been in play since your turn began"],
    damage: [{ atLeast: 1, atMost: 3 }, "all cards with 1 or more damage and 3 or less damage"],
    power: [2, "all cards with exactly 2 power"],
    health: ["power", "all cards with health of exactly its power"],
    defence: [{ exactly: 1, note: "not read" }, "all cards with exactly 1 defence"],
  };
  it("has an example for every field of a filter", () => {
    const schema = battleJsonSchemas(ember()).rules as any;
    expect(Object.keys(fields).sort()).toEqual(Object.keys(schema.$defs.filter.properties).filter((k) => k !== "note").sort());
  });
  it.each(Object.entries(fields))("reads the filter field %s", (field, [value, words]) => {
    const subject = words[0].toUpperCase() + words.slice(1);
    expect(always({ each: { [field]: value } })).toBe(`${subject} get +1 power.`);
  });
  // A filter within a filter, and where cards are.
  it.each<[object, string]>([
    [{ not: { keyword: "swift" } }, "all cards without swift"],
    [{ not: { defended: true } }, "all cards that are not defended"],
    [{ anyOf: [{ here: "since your turn began" }, { keyword: "swift" }, { defended: false }] }, "all cards that have been in play since your turn began, have swift or are undefended"],
    [{ not: { of: "you", type: "fighter" } }, "all cards that are not fighters you have"],
    [{ not: { anyOf: [{ tag: "Canine" }, { damage: 0 }] } }, "all cards that are not cards that are Canine cards or are cards with exactly 0 damage"],
    [{ type: "fighter", tag: "Canine", name: ["Owl", "Ember"], keyword: ["swift"], cost: 1 }, "all Canine fighters named Owl or Ember with swift and exactly 1 cost"],
    [{ cost: { atMost: { count: { of: "you", type: "trick", zone: "discard" } } } }, "all cards with cost of at most the number of tricks in your discard pile"],
    [{ power: { count: { of: "opponent" } } }, "all cards with power of exactly the number of the opponent's cards"],
  ])("reads the filter %j", (filter, words) => {
    const subject = words[0].toUpperCase() + words.slice(1);
    expect(always({ each: filter })).toBe(`${subject} get +1 power.`);
  });
  it.each<[object, string]>([
    [{ move: { target: { of: "you", zone: "discard" } }, to: "hand" }, "return target card in your discard pile to your hand"],
    [{ move: { target: { type: "trick", zone: "discard" } }, to: "embers" }, "put target trick in a discard pile into the embers"],
    [{ move: { each: { zone: ["hall", "discard"], of: "you" } }, to: "hand" }, "return your cards in the hall or in your discard pile to your hand"],
    [{ move: { target: { type: "trick", zone: "stack" } }, to: "discard" }, "put target trick being played into its owner's discard pile"],
    [{ move: { choose: { of: "opponent", type: "fighter" } }, to: "hand", count: 2 }, "return 2 fighters the opponent has to their owners' hand"],
    [{ move: "this", to: "discard" }, "put it into its owner's discard pile"],
    [{ move: { top: 1, of: "deck" }, to: "hand" }, "put the top card of your deck into your hand"],
    [{ move: { top: { count: { of: "you", type: "fighter" } }, of: "deck" }, to: "discard" }, "put the top card of your deck for each fighter you have into your discard pile"],
    [{ tap: { choose: { ready: true } }, count: { upTo: 1 } }, "tap up to 1 ready card"],
    [{ destroy: { choose: { of: "you" } }, count: { count: { of: "opponent" } } }, "destroy a card you have for each card the opponent has"],
    [{ destroy: { choose: { of: "you", other: true } } }, "destroy another card you have"],
    [{ tap: { choose: { type: "fighter", other: true, ready: true } } }, "tap another ready fighter"],
    [{ damage: { count: { zone: "any", name: "Owl" } }, to: "opponent" }, "deal 1 damage to the opponent for each card named Owl anywhere in sight"],
    [{ discard: "all" }, "discard your hand"], [{ discard: 1 }, "discard a card"], [{ discard: { upTo: 2 } }, "discard up to 2 cards"], [{ discard: { downTo: 1 } }, "discard down to 1 card"],
    [{ create: "Ember", count: { count: { zone: "embers", of: "you" } } }, "create an Ember for each card you have in the embers"],
    [{ look: 1, of: "deck", put: "any to the bottom" }, "look at the top card of your deck; you may put it at the bottom"],
    [{ give: { power: 1 }, to: { choose: { type: "fighter" } }, count: { upTo: 2 }, until: "endOfTurn" }, "up to 2 fighters get +1 power until end of turn"],
  ])("reads the effect %j", (effect, words) => {
    const zones = { embers: { label: "The embers", seenBy: "everyone" }, hall: { label: "The Hall", seenBy: "everyone" } };
    expect(owl({ abilities: [{ when: "dies", do: [effect] }] }, { zones })).toBe(`When this dies, ${words}.`);
  });
  it("calls the built-in zones what the game calls them, and shows a card's tags", () => {
    const effect = { move: { target: { of: "you", zone: "discard" } }, to: "hand" }, zones = { discard: { label: "Ash heap" }, hand: { label: "Grip" } };
    expect(owl({ tag: ["Bird", "Wise"], do: [effect] }, { zones })).toBe("Owl. Fighter (Bird, Wise). Return target card in your ash heap to your grip.");
  });
  it("reads all of a filter's fields together", () => {
    expect(does({ destroy: { target: { of: "you", type: "fighter", other: true, ready: true, attacking: true, power: { atMost: 2 }, here: "since your turn began" } } }))
      .toBe("When this dies, destroy target other ready attacking fighter you have with 2 or less power that has been in play since your turn began.");
  });

  it("doesn't read notes out", () => {
    const note = "secret";
    expect(owl({
      note, cost: { energy: 1, note },
      abilities: [{ always: true, note, give: { power: 1, note }, to: { each: { of: "you", note }, note } }],
    })).toBe("cost 1. Your cards get +1 power.");
  });

  it("gives numbers by name unless the type has two and the first attacks", () => {
    expect(owl({ power: 2 })).toBe("power 2.");
    const types = { fighter: { stats: ["health", "power"] } };
    expect(owl({ power: 2, health: 1 }, { types, cards: { "Cinder Pup": { health: 1 } } })).toBe("health 1, power 2.");
  });

  it("ends with what was simplified", () => {
    expect(owl({ simplified: "it can't fly" })).toBe("Simplified: it can't fly.");
    expect(owl({ do: [{ draw: 1 }], simplified: "It can't fly." })).toBe("Draw a card. Simplified: It can't fly.");
    expect(() => owl({ simplified: 3 })).toThrow(/simplified/);
  });
});
