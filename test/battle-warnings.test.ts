import { describe, expect, it } from "vitest";
import { look, openDraft, setText } from "../src/app/rulesets/battle/draft.js";
import { mergePatch } from "../src/experiments/experiment.js";
import { BLOCKS, blocksOf } from "../src/games/battle/blocks/block.js";
import { exampleGame } from "../src/games/battle/blocks/example.js";
import { checkBattle, issueText } from "../src/games/battle/check.js";
import { runScenario, startPosition } from "../src/games/battle/scenario.js";
import { createBattle } from "../src/games/battle/engine.js";
import type { Scenario } from "../src/games/battle/format.js";
import { readFolder } from "../src/node/rulesets.js";
import { ember } from "./battle-helpers.js";

/** What the check says of Ember Arena with this patch: warnings only, because the game can still be played. */
function warnings(patch: object): string[] {
  const { problems, warnings } = checkBattle(mergePatch(ember(), patch));
  expect(problems.map(issueText)).toEqual([]);
  return warnings.map(issueText);
}
const trick = (more: object) => ({ type: "trick", cost: { energy: 1 }, defence: 2, ...more });
const fighter = (more: object) => ({ type: "fighter", cost: { energy: 1 }, power: 1, health: 2, ...more });
const relic = (more: object) => ({ type: "relic", cost: { energy: 1 }, ...more });
/** One more card, "Mine"; relics lie on the table, but can't attack and have no numbers. */
const mine = (card: object, more: object = {}) =>
  mergePatch({ types: { relic: { play: "main", goesTo: "table" } }, cards: { Mine: card } }, more) as object;
const ability = (a: object) => ({ abilities: [a] });
/** The patched game's own proof: its scenarios pass, so the ability does happen. */
const plays = (patch: object, ...scenarios: Omit<Scenario, "name">[]) => {
  const game = createBattle(checkBattle(mergePatch(ember(), patch)).battle!);
  for (const s of scenarios) expect(runScenario(game, { name: "x", ...s })).toEqual([]);
};

const NEVER = "a trick never comes into play";
const IT = '"it" is what the effect before dealt with, and there is none';
const WHO = '("who" in "combat" says which cards can)';

describe("an ability that can never happen", () => {
  it.each<[string, object]>([
    [`cards › Mine › ability 1: ${NEVER}, so "enters" never happens; put its effects in "do"`, mine(trick(ability({ when: "enters", do: [{ draw: 1 }] })))],
    [`cards › Mine › ability 1: ${NEVER}, so "attacks" and "hits" never happen; put its effects in "do"`, mine(trick(ability({ when: ["attacks", "hits"], do: [{ draw: 1 }] })))],
    [`cards › Mine › ability 1: ${NEVER}, and nothing destroys one that defends, so "dies" never happens; put its effects in "do"`, mine(trick(ability({ when: "dies", do: [{ draw: 1 }] })))],
    [`cards › Mine › ability 1: ${NEVER}, and nobody draws while one defends, so "emptyDraw" never happens; put its effects in "do"`, mine(trick(ability({ when: "emptyDraw", do: [{ gainLife: 1 }] })))],
    [`cards › Mine › ability 1: ${NEVER}, so "dies" never happens; put its effects in "do"`, mine(trick({ defence: null, ...ability({ when: "dies", do: [{ draw: 1 }] }) }), { cards: { "Burn to Ash": { do: [{ destroy: { target: {} } }] } } })],
    [`cards › Mine › ability 1: ${NEVER}, so this can never be used; put its effects in "do"`, mine(trick({ defence: null, ...ability({ pay: { energy: 1 }, do: [{ draw: 1 }] }) }))],
    [`cards › Mine › ability 1: a trick is in play only while it defends, and nobody can answer then ("responses" is false), so this can never be used; put its effects in "do"`, mine(trick(ability({ pay: { energy: 1 }, do: [{ draw: 1 }] })), { responses: false })],
    [`cards › Mine › ability 1: ${NEVER}, so this never works; "give" in "do" changes cards when it is played`, mine(trick({ defence: null, ...ability({ always: true, give: { power: 1 }, to: { each: { type: "fighter" } } }) }))],
    [`cards › Mine › ability 1: ${NEVER}, so this never works; "give" in "do" changes cards when it is played`, mine(trick({ defence: null, ...ability({ while: { you: { life: { atMost: 5 } } }, give: { power: 1 }, to: { each: { type: "fighter" } } }) }))],
    [`cards › Mine › ability 1: ${NEVER}, so this never happens; put its effects in "do"`, mine(trick({ defence: null, ...ability({ asSoonAs: { each: { damage: { atLeast: 1 } } }, do: [{ destroy: "it" }] }) }))],
    [`cards › Mine: "swift" does nothing here: ${NEVER}, so "attacks" never happens`, mine(trick({ keywords: ["swift"] }))],
    [`cards › Mine: "swift" does nothing here: a relic can't attack ${WHO}, so "attacks" never happens`, mine(relic({ keywords: ["swift"] }))],
    [`cards › Mine › ability 1: a relic can't attack ${WHO}, so "attacks" never happens`, mine(relic(ability({ when: ["enters", "attacks"], do: [{ draw: 1 }] })))],
    ['cards › Mine › ability 1: nothing in this game destroys this card, so "dies" never happens', mine(relic(ability({ when: "dies", do: [{ draw: 1 }] })))],
    ['cards › Mine › effect 1: "parting" does nothing here: a card that is given this is in play already, so "enters" never happens', mine(trick({ do: [{ give: { keywords: ["parting"] }, to: { target: { type: "fighter" } } }] }), { keywords: { parting: { when: "enters", do: [{ draw: 1 }] } } })],
    ['cards › Mine › effect 1: "swift" does nothing here: a relic can\'t attack ("who" in "combat" says which cards can), so "attacks" never happens', mine(relic({ do: [{ give: { keywords: ["swift"] }, to: "this" }] }))],
    ['cards › Mine › ability 1: a trick has no "power", so this changes nothing', mine(trick(ability({ always: true, give: { power: 1 } })))],
    [`cards › Mine › ability 1: a relic can't attack ${WHO}, so "happened": "attacks" is never true; "who" says whose cards are meant`, mine(relic(ability({ while: { happened: "attacks" }, give: { power: 1 }, to: { each: { type: "fighter" } } })))],
    [`cards › Mine › ability 1: ${NEVER}, so "leaves" never happens; put its effects in "do"`, mine(trick(ability({ when: "leaves", do: [{ draw: 1 }] })))],
    ['cards › Mine › ability 1: nothing in this game makes this card leave play, so "leaves" never happens', mine(relic(ability({ when: "leaves", do: [{ draw: 1 }] })))],
    ['cards › Mine › ability 1: nothing in this game destroys this card, so "dies" never happens', mine(relic(ability({ when: ["dies", "leaves"], do: [{ draw: 1 }] })), { cards: { "Fire Dart": { do: [{ move: { target: {} }, to: "hand" }] } } })],
    [`cards › Mine › ability 1: this card can't attack ${WHO}, so "attacks" never happens`, mine(fighter({ tag: ["Calm"], ...ability({ when: "attacks", do: [{ draw: 1 }] }) }), { combat: { who: { not: { tag: "Calm" } } } })],
    [`cards › Mine › ability 1: this card can't attack ${WHO}, so "hits" never happens`, mine(fighter(ability({ when: "hits", do: [{ draw: 1 }] })), { combat: { who: { anyOf: [{ name: "Cinder Pup" }, { type: "trick" }] } } })],
    ['cards › Mine › ability 1: a card that has left is no longer in play, so "happened": "leaves" is never true; "who" says whose cards are meant', mine(fighter(ability({ while: { happened: "leaves" }, give: { power: 1 } })))],
    ['cards › Mine › ability 1: a card that has died is no longer in play, so "happened": "dies" is never true; "who" says whose cards are meant', mine(fighter(ability({ while: { happened: "dies" }, give: { power: 1 } })))],
  ])("%s", (message, patch) => {
    const own = warnings(patch).filter((w) => w.startsWith("cards › Mine"));
    expect(own).toEqual([message]);
  });

  it("is told of a card that lacks a number which attackers need", () => {
    const fighters = Object.entries<any>(ember().cards).filter(([, c]) => c.type === "fighter").map(([name]) => [name, { reach: 1 }]);
    const reach = { types: { fighter: { stats: ["power", "health", "reach"] } }, combat: { who: { reach: { atLeast: 1 } } }, cards: Object.fromEntries(fighters) };
    expect(warnings(mine(fighter(ability({ when: "hits", do: [{ draw: 1 }] })), reach))).toEqual([
      'cards › Mine: no "reach": it counts as 0, and no filter that asks for it finds this card',
      `cards › Mine › ability 1: this card can't attack ${WHO}, so "hits" never happens`,
    ]);
    expect(warnings(mine(fighter({ reach: 1, power: null, ...ability({ when: "hits", do: [{ draw: 1 }] }) }), reach))).toEqual([
      'cards › Mine: no "power", so its attacks do no damage',
      'cards › Mine › ability 1: this card has no "power", and its attacks do no damage, so "hits" never happens',
    ]);
  });

  it("is told of every event on every kind of card that never comes into play", () => {
    for (const { word } of blocksOf("event")) {
      if (word === "played") continue;                                          // that needs no card in play
      expect(warnings(mine(trick({ defence: null, ...ability({ when: word, do: [{ gainLife: 1 }] }) }))), word).toHaveLength(1);
    }
  });

  it("is no concern while a card defends and something can happen to it", () => {
    const destroys = { cards: { "Fire Dart": { do: [{ destroy: { target: {} } }] } } };
    const dying = mine(trick(ability({ when: "dies", do: [{ gainLife: 1 }] })), destroys);
    expect(warnings(dying)).toEqual([]);
    const start = { turn: 2, you: { hand: ["Mine"] }, opponent: { energy: 2, hand: ["Fire Dart"], table: ["Ash Guard"] } };
    plays(dying, { start, moves: ["attack with Ash Guard", "defend with Mine", "play Fire Dart > P1 Mine"], expect: { you: { life: 18 } } });

    const used = mine(trick(ability({ pay: { tap: "this" }, do: [{ gainLife: 1 }] })));
    expect(warnings(used)).toEqual([]);
    plays(used, { start, moves: ["attack with Ash Guard", "defend with Mine", "use Mine"], expect: { you: { life: 20 } } });

    const stronger = mine(trick(ability({ always: true, give: { defence: 1 } })));
    expect(warnings(stronger)).toEqual([]);
    plays(stronger, { start, moves: ["attack with Ash Guard", "defend with Mine"], expect: { you: { life: 20 } } });

    const weaker = mine(trick(ability({ always: true, give: { power: -1 }, to: { each: { attacking: true } } })), { responses: false });
    expect(warnings(weaker)).toEqual([]);
    plays(weaker, { start, moves: ["attack with Ash Guard", "defend with Mine"], expect: { you: { life: 20 } } });

    const draws = mine(trick(ability({ when: "emptyDraw", do: [{ gainLife: 5 }] })), { cards: { "Warm Hearth": { do: [{ draw: 1 }] } }, loses: [{ you: { life: { atMost: 0 } } }] });
    expect(warnings(draws)).toEqual([]);
    plays(draws, {
      start: { turn: 2, you: { energy: 2, deck: [], hand: ["Mine", "Warm Hearth"] }, opponent: { table: ["Ash Guard"] } },
      moves: ["attack with Ash Guard", "defend with Mine", "play Warm Hearth"], expect: { you: { life: 24 } },
    });
  });

  it("is no concern if a cost or another effect can take the card out of play", () => {
    const both = ability({ when: ["dies", "leaves"], do: [{ gainLife: 1 }] }), Altar = trick({ cost: { sacrifice: { choose: { type: "relic" } } }, do: [{ draw: 1 }] });
    const altar = mine(relic(both), { cards: { Altar } });
    expect(warnings(altar)).toEqual([]);
    plays(altar, { start: { you: { hand: ["Altar"], table: ["Mine"] } }, moves: ["play Altar", "sacrifice Mine"], expect: { you: { life: 21 } } });      // once: it is one thing that happens
    expect(warnings(mine(relic({ abilities: [...both.abilities, { pay: { sacrifice: "this" }, do: [{ draw: 1 }] }] })))).toEqual([]);
    expect(warnings(mine(relic(ability({ when: "leaves", do: [{ gainLife: 1 }] })), { cards: { "Fire Dart": { do: [{ move: { target: {} }, to: "hand" }] } } }))).toEqual([]);
    const paying = (type: string) => warnings(mine(relic(ability({ when: "dies", do: [{ gainLife: 1 }] })), { cards: { Altar: { ...Altar, cost: { sacrifice: { choose: { type } } } } } }));
    expect([paying("relic").length, paying("fighter").length]).toEqual([0, 1]);
  });

  it("is no concern if a keyword or a change works on some of the cards it reaches", () => {
    const entering = { keywords: { parting: { when: ["enters", "hits"], do: [{ draw: 1 }] } } };
    expect(warnings(mine(relic({ keywords: ["parting"] }), entering))).toEqual([]);             // it does enter
    expect(warnings(mine(trick({ do: [{ give: { keywords: ["parting"] }, to: { target: {} } }] }), entering))).toEqual([]);
    expect(warnings(mine(relic(ability({ always: true, give: { power: 1, health: 1 }, to: { each: { of: "you" } } }))))).toEqual([]);
    const enters = { keywords: { parting: { when: "enters", do: [{ gainLife: 1 }] } } };
    const teacher = mine(relic(ability({ always: true, give: { keywords: ["parting"] }, to: { each: { type: "fighter" } } })), enters);
    expect(warnings(teacher)).toEqual([]);                                                    // cards that enter have it from the start
    plays(teacher, { start: { you: { energy: 1, hand: ["Cinder Pup"], table: ["Mine"] } }, moves: ["play Cinder Pup"], expect: { you: { life: 21 } } });
    expect(warnings(mine(fighter(ability({ while: { happened: "dies", who: "you" }, give: { power: 1 } }))))).toEqual([]);
  });
});

describe('"it" and "this"', () => {
  const each = '; "each" says which cards', choose = '; "target" or "each" says which cards';
  const attack = (...list: object[]) => fighter(ability({ when: "attacks", do: list }));
  it.each<[string, object]>([
    [`cards › Mine › effect 1: ${IT}${choose}`, mine(trick({ do: [{ destroy: "it" }] }))],
    [`cards › Mine › ability 1 › effect 1: ${IT}${choose}`, mine(fighter(ability({ when: "hits", do: [{ damage: 1, to: "it" }] })))],
    [`cards › Mine › effect 2: "it" is what the effect before dealt with, and "draw" deals with no card in play${choose}`, mine(trick({ do: [{ draw: 1 }, { give: { power: 1 }, to: "it" }] }))],
    [`cards › Mine › effect 2: "it" is what the effect before dealt with: a player, and this effect needs a card${choose}`, mine(trick({ do: [{ gainLife: 1 }, { ready: "it" }] }))],
    [`cards › Mine › effect 2: "it" is what the effect before dealt with: a player, and this effect needs a card${choose}`, mine(trick({ do: [{ damage: 1, to: "opponent" }, { destroy: "it" }] }))],
    ['cards › Mine › effect 2: the effect before destroyed "it", so nothing more happens to it', mine(trick({ do: [{ destroy: { target: {} } }, { damage: 1, to: "it" }] }))],
    [`cards › Mine › effect 1: ${IT}${choose}`, mine(trick({ do: [{ damage: 1, to: ["opponent", "it"] }] }))],
    [`cards › Mine › effect 1: a trick isn't in play when this happens, so nothing happens to "this"${choose}`, mine(trick({ do: [{ damage: 1, to: "this" }] }))],
    [`cards › Mine › ability 1 › effect 1: this card has left play by then, so nothing happens to "this"${choose}`, mine(fighter(ability({ when: "dies", do: [{ give: { power: 1 }, to: "this" }] })))],
    [`cards › Mine › ability 1 › effect 2: "this" has been destroyed by then, so nothing more happens to it`, mine(fighter(ability({ pay: { energy: 1 }, do: [{ destroy: "this" }, { ready: "this" }] })))],
    ['cards › Mine › effect 1: "opponent" is a player, and this effect needs a card', mine(trick({ do: [{ destroy: "opponent" }] }))],
    ['cards › Mine › effect 2: the effect before moved "it", so only "move" can deal with it', mine(trick({ do: [{ move: { target: {} }, to: "hand" }, { damage: 1, to: "it" }] }))],
    ['cards › Mine › effect 2: the effect before discarded "it", so only "move" can deal with it', mine(trick({ do: [{ discard: 1 }, { ready: "it" }] }))],
    [`cards › Mine › effect 1: cards of a deck aren't in play, and only "move" can deal with those`, mine(trick({ do: [{ destroy: { top: 1, of: "deck" } }] }))],
    [`cards › Mine › effect 1: "zone" looks where cards aren't in play, and only "move" can deal with those`, mine(trick({ do: [{ give: { power: 1 }, to: { choose: { of: "you", zone: "hand" } } }] }))],
    [`cards › Mine › effect 2: "it" is what the effect before dealt with, and "look" deals with no card in play${choose}`, mine(trick({ do: [{ look: 1, of: "deck", put: "any to the bottom" }, { move: "it", to: "hand" }] }))],
    ['cards › Mine › ability 1 › effect 1: "this" has been sacrificed by then, so nothing more happens to it', mine(fighter(ability({ pay: { sacrifice: "this" }, do: [{ give: { power: 1 }, to: "this" }] })))],
    ['cards › Mine › ability 1 › effect 2: "this" has left play by then, so nothing more happens to it', mine(fighter(ability({ when: "enters", do: [{ move: "this", to: "hand" }, { tap: "this" }] })))],
    [`keywords › swift › effect 1: ${IT}${choose}`, { keywords: { swift: { do: [{ ready: "it" }] } } }],
    [`turn › start › effect 1: ${IT}${each}`, { turn: [{ phase: "start", do: [{ ready: "it" }, { draw: 1 }] }, { phase: "main", act: true, combat: "any time" }] }],
    [`turn › start › effect 1: "this" is the card with the ability, and here is none${each}`, { turn: [{ phase: "start", do: [{ ready: "this" }, { draw: 1 }] }, { phase: "main", act: true, combat: "any time" }] }],
    ['gameRules › rule 1 › effect 1: "this" is the card with the ability, and here is none; "it" is the card that was found', { gameRules: [{ asSoonAs: { each: { type: "fighter", damage: { atLeast: "health" } } }, do: [{ destroy: "this" }] }] }],
  ])("%s", (message, patch) => expect(warnings(patch)).toEqual([message]));

  it.each<[string, object]>([
    ["a chosen card", trick({ do: [{ damage: 1, to: { target: "any" } }, { give: { power: 1 }, to: "it" }] })],
    ["several cards", trick({ do: [{ damage: 1, to: { each: {} } }, { destroy: "it" }] })],
    ["a new card", trick({ do: [{ create: "Ember" }, { give: { power: 1 }, to: "it" }] })],
    ["a player, for damage", trick({ do: [{ gainLife: 2 }, { damage: 1, to: "it" }] })],
    ["the same card twice", attack({ ready: "this" }, { give: { power: 1 }, to: "it" }, { damage: 1, to: "it" })],
    ["the card that was found", fighter(ability({ asSoonAs: { each: { damage: { atLeast: 1 } } }, do: [{ destroy: "it" }] }))],
    ["a fighter's own card as it enters", fighter({ do: [{ give: { power: 1 }, to: "this" }] })],
    ["cards that aren't in play, if they are only moved", trick({ do: [{ destroy: { target: {} } }, { move: "it", to: "hand" }, { move: { each: { zone: "discard" } }, to: "hand" }, { discard: 1 }, { move: "it", to: "hand" }, { move: "this", to: "hand" }] })],
    ["a card that comes back when it dies", fighter(ability({ when: "dies", do: [{ move: "this", to: "hand" }] }))],
    ["a card that is sacrificed and comes back", fighter(ability({ pay: { sacrifice: "this" }, do: [{ move: "this", to: "hand" }] }))],
    ["cards of several zones, if one is in play", trick({ do: [{ damage: 1, to: { each: { zone: ["table", "discard"] } } }, { damage: { count: { zone: "discard" } }, to: { each: { zone: "any" } } }] })],
    ["this card, if it may still be there", fighter(ability({ when: ["attacks", "dies"], do: [{ give: { power: 1 }, to: "this" }] }))],
  ])("say nothing about %s", (_, card) => expect(warnings(mine(card))).toEqual([]));

  it("mean what the check takes them for", () => {
    const start = { you: { energy: 5, hand: ["Mine"] } };
    plays(mine(trick({ do: [{ gainLife: 2 }, { damage: 1, to: "it" }] })), { start, moves: ["play Mine"], expect: { you: { life: 21 } } });
    plays(mine(trick({ do: [{ destroy: { target: {} } }, { damage: 1, to: "it" }] })), { start: { ...start, opponent: { table: ["Ash Guard"] } }, moves: ["play Mine > P2 Ash Guard"], expect: { opponent: { discard: ["Ash Guard"] } } });
  });

  it("are told once for a keyword, whatever cards have it, and only what follows from a card at that card", () => {
    const patch = { keywords: { bold: { when: "attacks", do: [{ give: { reach: 1 }, to: "this" }, { ready: "it" }] } }, types: { fighter: { stats: ["power", "health"] }, giant: { play: "main", goesTo: "table", stats: ["power", "health", "reach"] } }, combat: { who: { type: null } },
      cards: { Mine: fighter({ keywords: ["bold"] }), Huge: { type: "giant", cost: {}, power: 1, health: 1, reach: 1, keywords: ["bold"] } }, gameRules: [{ asSoonAs: { each: { damage: { atLeast: "health" } } }, do: [{ destroy: "it" }] }] };
    expect(warnings(patch)).toEqual(['cards › Mine: "bold": a fighter has no "reach", so this changes nothing']);
  });
});

describe("other warnings about cards", () => {
  it("says that an ability is free, once, where it is written", () => {
    const free = 'this costs nothing, so it can be used again and again and a turn may never end; give it a cost, such as "tap": "this"';
    for (const pay of [{}, { energy: 0 }]) expect(warnings(mine(fighter(ability({ pay, do: [{ gainLife: 1 }] }))))).toEqual([`cards › Mine › ability 1: ${free}`]);
    const bold = { keywords: { bold: { pay: {}, do: [{ gainLife: 1 }] } } };
    expect(warnings(mine(fighter({ keywords: ["bold"] }), bold))).toEqual([`keywords › bold: ${free}`]);
    for (const pay of [{ tap: "this" }, { energy: 1 }]) expect(warnings(mine(fighter(ability({ pay, do: [{ gainLife: 1 }] }))))).toEqual([]);
    expect(warnings(mine(fighter(ability({ pay: {}, do: [{ destroy: "this" }] })), { responses: false }))).toEqual([]);      // it can happen once
  });

  it("asks for a cost, unless the card is a token or says that it has none", () => {
    const missing = 'cards › Mine: no "cost", so it is free to play; if you mean that, write "cost": {}';
    for (const card of [trick({ cost: null }), fighter({ cost: null })]) expect(warnings(mine(card))).toEqual([missing]);
    for (const more of [{ cost: {} }, { cost: null, token: true }]) expect(warnings(mine(fighter(more)))).toEqual([]);
  });

  describe("goes by all words of the rule that destroys what is damaged", () => {
    const beast = (more: object) => ({ type: "beast", cost: {}, power: 1, health: 2, ...more }), stats = ["power", "health"];
    const both = (each: object, card: object, combat: object = {}) => mine(card, {
      types: { beast: { play: "main", goesTo: "table", stats }, relic: { stats: ["health"] } }, combat, gameRules: [{ asSoonAs: { each }, do: [{ destroy: "it" }] }],
    });
    const lost = 'cards › Mine: no "health", so damage never destroys it', zero = 'cards › Mine: no "health": it counts as 0, and no filter that asks for it finds this card', weak = 'cards › Mine: no "power", so its attacks do no damage', damage = { atLeast: "health" };
    const dart = (patch: object) => {
      const g = createBattle(checkBattle(mergePatch(ember(), patch)).battle!), s = startPosition(g, { you: { energy: 9, hand: ["Fire Dart"], table: ["Mine"] } });
      return g.legalMoves(s).some((m) => g.moveToString(s, m) === "play Fire Dart > Mine");
    };
    it.each<[string, object, object, string[], boolean]>([
      ["a list of types", { type: ["fighter", "beast"], damage }, beast({ power: null, health: null }), [lost, weak], true],
      ["a type that is left out", { not: { type: "relic" }, damage }, relic({}), [], false],
      ["one that isn't", { not: { type: "relic" }, damage }, beast({ health: null }), [lost], true],
      ["a tag", { tag: "Brittle", damage }, beast({ health: null, tag: ["Brittle"] }), [lost], true],
      ["another tag", { tag: "Brittle", damage }, relic({ tag: ["Hard"] }), [], false],
      ["a name", { name: ["Mine", "Ash Guard"], damage }, beast({ health: null }), [lost], true],
      ["one of several filters", { anyOf: [{ type: "relic" }, { type: ["fighter", "beast"], damage }] }, beast({ health: null }), [lost], true],
      ["none of them", { anyOf: [{ type: "fighter", damage }, { type: "trick", damage }] }, relic({}), [], false],
      ["two numbers, of which one is enough", { anyOf: [{ damage }, { damage: { atLeast: "power" } }] }, beast({ health: null }), [zero], true],
    ])("%s", (_, each, card, said, isTarget) => {
      const patch = mergePatch(both(each, card, { who: { type: ["fighter", "beast"] } }), { cards: { "Ash Guard": { tag: ["Brittle"] } } }) as object;
      expect(warnings(patch).filter((w) => w.startsWith("cards › Mine:")).sort()).toEqual([...said].sort());
      expect(dart(patch)).toBe(isTarget);
    });
  });

  it("asks for the numbers of a card that can attack, but not for the one that defends", () => {
    const power = 'cards › Mine: no "power", so its attacks do no damage', reach = 'cards › Mine: no "reach": it counts as 0, and no filter that asks for it finds this card';
    expect(warnings(mine(fighter({ power: null })))).toEqual([power]);
    expect(warnings(mine(fighter({ health: null })))).toEqual(['cards › Mine: no "health", so damage never destroys it']);
    const numbers = (stats: string[]) => ({ types: { fighter: { stats: ["power", "health", ...stats] } } });
    expect(warnings(mine(fighter({}), numbers(["reach"]))).filter((w) => w.includes("Mine"))).toEqual([reach]);
    expect(warnings(mine(fighter({}), numbers(["defence"])))).toEqual([]);
    expect(warnings(mine(trick({ defence: null })))).toEqual([]);
    expect(warnings(mine(relic({}), { types: { relic: { stats: ["age"] } } }))).toEqual([]);
  });
});

it("finds nothing in the examples of the blocks, whose cards all do something", () => {
  for (const b of BLOCKS) for (const e of b.examples) {
    expect(checkBattle(exampleGame(e).rules).warnings.map(issueText), `${b.group} ${b.word}`).toEqual([]);
  }
});

it("has every effect say what it deals with, so that the check can follow it", () => {
  expect(blocksOf("effect").filter((b) => !b.deals).map((b) => b.word)).toEqual([]);
});

it("shows the app each warning at the line of its card", () => {
  const files = readFolder("rulesets/battle/ember-arena"), path = "cards/tricks.json", text = files.find((f) => f.path === path)!.text;
  const lines = ['  "Mine": {', '    "type": "trick", "cost": { "energy": 1 }, "defence": 1, "keywords": ["swift"],', '    "abilities": [{ "when": "enters", "do": [{ "draw": 1 }] }]', "  },"];
  const draft = setText(openDraft(files), path, text.replace('  "Smoke Screen"', `${lines.join("\n")}\n  "Smoke Screen"`));
  const at = text.split("\n").findIndex((l) => l.includes('"Smoke Screen"')) + 1, { warnings: found, playable } = look(draft);
  expect(playable).toBe(true);
  expect(found.map(({ file, line, place }) => [file, line, place])).toEqual([[path, at + 2, `${path} › Mine › ability 1`], [path, at, `${path} › Mine`]]);
});
