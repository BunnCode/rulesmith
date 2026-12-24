import { describe, expect, it } from "vitest";
import { mergePatch } from "../src/experiments/experiment.js";
import { checkBattle, issueText } from "../src/games/battle/check.js";
import { createBattle } from "../src/games/battle/engine.js";
import { readCard } from "../src/games/battle/english.js";
import { battleJsonSchemas } from "../src/games/battle/format.js";
import { startPosition } from "../src/games/battle/scenario.js";
import { ember, move, withRules } from "./battle-helpers.js";

/** Offers, answers and ways to play as texts: what the check says of them, and how cards read. What they do is in battle-offers. */

const BASE = {
  zones: { exile: { label: "Exile", seenBy: "everyone" } },
  keywords: {
    extra: { takes: "cost", alsoPay: "$cost", optional: true }, more: { alsoPay: { discard: 1 }, optional: true },
    tough: { takes: "number", when: "enters", do: [{ gainLife: "$number" }] }, greet: { takes: "effects", when: "enters", do: "$effects" },
  },
  verbs: {
    foresee: { takes: "number", do: [{ look: "$number", of: "deck", put: "any to the bottom" }] }, repay: { takes: "player", do: [{ damage: 2, to: "$player" }] },
    ifMany: { takes: "number", alsoTakes: "effects", do: [{ if: { count: { of: "you" }, atLeast: "$number" }, then: "$effects" }] }, shine: { do: [{ draw: 1 }, { gainLife: 1 }] },
  },
};
const patched = (patch: object): object => mergePatch(BASE, patch) as object;
const trick = (more: object) => patched({ cards: { Mine: { type: "trick", cost: {}, defence: 1, ...more } } });
const fighter = (more: object) => patched({ cards: { Mine: { type: "fighter", cost: {}, power: 1, health: 2, ...more } } });
const does = (...list: object[]) => trick({ do: list });
const has = (ability: object) => fighter({ abilities: [ability] });
const verbs = (list: object) => patched({ verbs: list });
const check = (patch: object) => {
  const { problems, warnings } = checkBattle(mergePatch(ember(), patch));
  return { problems: problems.map(issueText), warnings: warnings.map(issueText) };
};

const PAY = '"pay" stands first in a "may", so that the player can refuse';
const COPY = '"copy" makes a second one of a card that is being played: it stands in the "do" of a card that goes to the discard pile, or of an ability with "when": "played"';
const ONLY_OWN = 'can\'t be given by an effect, only by an ability of the card itself, with "while" or "always"';
const NO_CARD = '"tap" and "sacrifice" mean the card with the ability by "this", and here is none';
it.each<[string, object]>([
  // What a keyword or a verb takes
  ['cards › Mine: "extra" takes a cost, so it is written { "extra": … }', trick({ keywords: ["extra"] })],
  ['cards › Mine › keywords 1: "swift" takes nothing, so it stands alone: "swift"', trick({ keywords: [{ swift: 1 }] })],
  ['cards › Mine › keywords 1: one keyword at a time: this has both "extra" and "tough"', trick({ keywords: [{ extra: {}, tough: 1 }] })],
  ['cards › Mine › keywords 1: unknown keyword "extr". Did you mean "extra"?', trick({ keywords: [{ extr: {} }] })],
  ["cards › Mine › keywords 1 › tough: needs a whole number", fighter({ keywords: [{ tough: "x" }] })],
  ['cards › Mine › keywords 1 › extra: unknown cost "enrgy". Did you mean "energy"?', trick({ keywords: [{ extra: { enrgy: 1 } }] })],
  ['cards › Mine: the keyword "tough" is here twice', fighter({ keywords: [{ tough: 1 }, { tough: 2 }] })],
  ["cards › Mine › effect 1 › foresee: needs a whole number", does({ foresee: true })],
  ['cards › Mine › effect 1: unknown effect "foresea". Did you mean "foresee"?', does({ foresea: 2 })],
  ['cards › Mine › effect 1: unknown field "to"', does({ foresee: 2, to: "you" })],
  // Definitions
  ['verbs › x: it takes a number, but "$number" stands nowhere in it', verbs({ x: { takes: "number", do: [{ draw: 1 }] } })],
  ['verbs › x › effect 1 › draw: "$number" stands for what the word takes, and it doesn\'t take a number; "takes": "number" says so', verbs({ x: { do: [{ draw: "$number" }] } })],
  ['verbs › x › effect 1 › may 1 › pay › sacrifice › choose: "$cost" stands for a cost, and something else belongs here', verbs({ x: { takes: "cost", do: [{ may: [{ pay: { sacrifice: { choose: "$cost" } } }] }] } })],
  ['verbs › x › effect 1 › if › you: "$cost" stands for a cost, and something else belongs here', verbs({ x: { takes: "cost", do: [{ if: { you: "$cost" }, then: [{ draw: 1 }] }] } })],
  ['keywords › x › give › cost: "$cost" stands for a cost, and something else belongs here', patched({ keywords: { x: { takes: "cost", always: true, give: { cost: "$cost" } } } })],
  ['verbs › x › alsoTakes: "alsoTakes" is for a second thing, beside what the word "takes"', verbs({ x: { alsoTakes: "effects", do: "$effects" } })],
  ['verbs › x: the verb "x" is made of itself, so it would never end', verbs({ x: { do: [{ may: [{ draw: 1 }], then: [{ x: true }] }] } })],
  ['verbs: "draw" is a word of the format, so it can\'t name a verb', verbs({ draw: { do: [{ gainLife: 1 }] } })],
  ['keywords › from there: a keyword\'s name can\'t start with "from": that is how moves say where a card is', patched({ keywords: { "from there": { when: "enters", do: [{ draw: 1 }] } } })],
  // Offers
  [`cards › Mine › effect 1: ${PAY}`, does({ pay: { energy: 1 } })], [`cards › Mine › effect 1 › may 2: ${PAY}`, does({ may: [{ gainLife: 1 }, { pay: { energy: 1 } }] })],
  ['cards › Mine › effect 1 › may 1: "target" is chosen beforehand, by the player whose card this is; "choose" asks the player who may do this', does({ may: [{ destroy: { target: {} } }], who: { controllerOf: { target: {} } } })],
  ['cards › Mine › effect 1: "controllerOf" asks one player, so one card or player stands there', does({ may: [{ draw: 1 }], who: { controllerOf: { each: {} } } })],
  ['cards › Mine › effect 1 › who › controllerOf: needs "this", "it", "you", "opponent" or fields in { }, like { "target": … }', does({ may: [{ draw: 1 }], who: { controllerOf: ["it"] } })],
  ['cards › Mine › effect 1 › who › controllerOf: needs "this", "it", "you", "opponent" or fields in { }, like { "target": … }', does({ may: [{ draw: 1 }], who: { controllerOf: [null] } })],
  [`turn › start › effect 1 › may 1: ${NO_CARD}`, { turn: [{ phase: "start", do: [{ may: [{ pay: { tap: "this" } }] }] }, { phase: "main", act: true, combat: "any time" }] }],
  [`gameRules › rule 1 › effect 1 › may 1: ${NO_CARD}`, { gameRules: [{ when: "emptyDraw", do: [{ may: [{ pay: [{ energy: 1 }, { sacrifice: "this" }] }] }] }] }],
  ['cards › Mine › effect 1 › who: needs fields in { }, like { "controllerOf": "you" }', does({ may: [{ draw: 1 }], who: "you" })],
  ['cards › Mine › effect 1 › may 1 › may 1: unknown effect "drew". Did you mean "draw"?', does({ may: [{ may: [{ drew: 1 }] }] })],
  [`cards › Mine › effect 1: ${COPY}`, fighter({ do: [{ copy: "this" }] })], [`cards › Mine › ability 1 › effect 1: ${COPY}`, has({ when: "enters", do: [{ copy: "this" }] })],
  // Ways to play
  ['cards › Mine › effect 1: "can" stands alone in a "give"; another effect can give the rest', does({ give: { can: "be played", power: 1 }, to: "this" })],
  ['cards › Mine › ability 1: "can" is given by an effect, to a card that isn\'t in play', has({ always: true, give: { can: "be played" } })],
  [`cards › Mine › effect 1: "cost" ${ONLY_OWN}`, does({ give: { cost: { energy: -1 } }, to: { target: {} } })],
  [`cards › Mine › effect 1: "timing" ${ONLY_OWN}`, does({ give: { timing: "anytime" }, to: { target: {} } })],
  ['cards › Mine › ability 1: "cost" changes how this card is played, so "to" can\'t mean others', has({ always: true, give: { cost: { energy: -1 } }, to: { each: {} } })],
  ["cards › Mine › ability 1: a card in the hand can't be tapped", has({ pay: { tap: "this" }, from: "hand", do: [{ draw: 1 }] })],
  ["cards › Mine: a card is played from the hand, where it can't be tapped", fighter({ keywords: [{ extra: { tap: "this" } }] })],
  ['cards › Mine › effect 1: "extra" is an extra cost, so it only does something on a card that has it from the start', does({ give: { keywords: ["extra"] }, to: { target: {} } })],
  ['cards › Mine › effect 1: "tough" takes something, so it can\'t be given to a card', does({ give: { keywords: ["tough"] }, to: { target: {} } })],
  ['cards › Mine › effect 1 › if: "swift" is no extra cost, so nobody pays it', does({ if: { paid: "swift" }, then: [{ draw: 1 }] })],
  ['loses › condition 1: "paid" asks about a card that was played, and here is none', patched({ loses: [{ paid: "extra" }] })],
  // Numbers and costs
  ['cards › Mine › effect 1 › draw: needs "else"', does({ draw: { if: { you: { life: 1 } }, then: 1 } })],
  ["cards › Mine › cost: this list can't be empty", trick({ cost: [] })], ['cards › Mine › cost 2: unknown cost "enrgy". Did you mean "energy"?', trick({ cost: [{ energy: 1 }, { enrgy: 1 }] })],
])("says what is wrong: %s", (message, patch) => expect(check(patch)).toMatchObject({ problems: [message] }));

it("says nothing more of keywords that have no name", () => expect(check(trick({ keywords: [{}, {}] })).problems).toEqual([1, 2].map((i) => `cards › Mine › keywords ${i}: needs a text in quotes`)));

const NONE = '"target" or "each" says which cards';
it.each<[string, object]>([
  ['cards › Mine › effect 1: this card hasn\'t the keyword "extra", so "paid": "extra" is never true', does({ if: { paid: "extra" }, then: [{ draw: 1 }] })],
  ['cards › Mine › effect 1: this card hasn\'t the keyword "extra", so "paid": "extra" is never true', does({ gainLife: { if: { paid: "extra" }, then: 1, else: 2 } })],
  ['cards › Mine › effect 1: only cards that are being played can be cancelled: { "zone": "stack" } looks there', does({ cancel: { target: {} } })],
  ['cards › Mine › effect 1: a card in play can\'t be played again; this is for cards in another zone, such as one that "move" has put there', does({ give: { can: "be played" }, to: { target: {} } })],
  ['cards › Mine › effect 2: "it" is the copy, which is being played, so nothing in play is meant', does({ copy: "this" }, { give: { power: 1 }, to: "it" })],
  ['cards › Mine › effect 2: the effect before cancelled "it", so only "move" can deal with it', does({ cancel: { target: { zone: "stack" } } }, { tap: "it" })],
  ['cards › Mine › ability 1: nobody can answer in this game ("responses" is false), so "timing" changes nothing', { responses: false, ...has({ always: true, give: { timing: "anytime" } }) }],
  [`cards › Mine › effect 1: "it" is what the effect before dealt with, and there is none; ${NONE}`, does({ may: [{ draw: 1 }], who: { controllerOf: "it" } })],
  [`cards › Mine › effect 1 › then 1: "it" is what the effect before dealt with, and "draw" deals with no card in play; ${NONE}`, does({ may: [{ draw: 1 }], then: [{ tap: "it" }] })],
  [`cards › Mine › effect 1: "it" is what the effect before dealt with, and "draw" deals with no card in play; ${NONE}`, { ...does({ v: true }), verbs: { v: { do: [{ draw: 1 }, { tap: "it" }] } } }],
  ['cards › Mine › effect 1: "may" is empty, so nobody is asked, and it counts as "no"', does({ may: [], then: [{ draw: 1 }] })],
  ['cards › Mine › ability 1: "emptyDraw" happens to a player, never to a card, so this is never true; leave "who" out to mean you', has({ if: { happened: "emptyDraw", who: "this" }, when: "enters", do: [{ draw: 1 }] })],
  ["cards › Mine › ability 1: this costs nothing, so it can be used again and again and a turn may never end; give it a cost", has({ pay: {}, from: "hand", do: [{ gainLife: 1 }] })],
  ['cards › Mine › ability 1 › effect 1: "this" is in your hand when this happens, and only "move" can deal with it', has({ pay: { energy: 1 }, from: "hand", do: [{ tap: "this" }] })],
  ['cards › Mine: "tough" does nothing here: a trick never comes into play, so "enters" never happens', trick({ keywords: [{ tough: 1 }] })],
])("warns of what never does anything: %s", (message, patch) => expect(check(patch)).toEqual({ problems: [], warnings: [message] }));
it("warns of nothing where a card, a copy or an answer can be meant", () => {
  for (const patch of [
    does({ move: { top: 1, of: "deck" }, to: "exile" }, { give: { can: "be played" }, to: "it", until: "endOfTurn" }),
    trick({ abilities: [{ pay: { energy: 1 }, from: "hand", do: [{ move: "this", to: "discard" }, { draw: 1 }] }] }),
    does({ destroy: { target: {} } }, { may: [{ pay: { energy: 1 } }], who: { controllerOf: "it" }, else: [{ move: "it", to: "exile" }] }),
    does({ may: [{ pay: { energy: 1 } }], who: { controllerOf: { target: { zone: "stack" } } }, else: [{ cancel: "it" }] }),
    trick({ keywords: [{ extra: { energy: 1 } }], do: [{ if: { paid: "extra" }, then: [{ draw: 1 }] }] }),
  ]) expect(check(patch)).toEqual({ problems: [], warnings: [] });
});

/** How a card reads, after its name, type and cost. */
const reads = (card: object): string => readCard(withRules(patched({ cards: { Owl: { type: "fighter", cost: { energy: 1 }, ...card } } })), "Owl").replace("Owl. Fighter, cost 1. ", "");
const HAND = { choose: { of: "you", zone: "hand" } };
describe("sentences", () => {
  it.each<[string, object[]]>([
    ["You may draw a card, then discard a card. If you do, gain 1 life, then draw a card. If you don't, gain 2 life. Draw a card.",
      [{ may: [{ draw: 1 }, { discard: 1 }], then: [{ gainLife: 1 }, { draw: 1 }], else: [{ gainLife: 2 }] }, { draw: 1 }]],
    ["You may do this: (you may draw a card. If you do, gain 1 life). If you do, draw 2 cards.", [{ may: [{ may: [{ draw: 1 }], then: [{ gainLife: 1 }] }], then: [{ draw: 2 }] }]],
    ["You may do this: nothing happens.", [{ may: [] }]],
    ["If you have 5 or less life, draw a card. Otherwise, (you may pay 1. If you do, gain 1 life). Draw a card.",
      [{ if: { you: { life: { atMost: 5 } } }, then: [{ draw: 1 }], else: [{ may: [{ pay: { energy: 1 } }], then: [{ gainLife: 1 }] }] }, { draw: 1 }]],
    ["Destroy target card. Its player may pay 1 and discard a card. If they do, they draw a card. If they don't, deal 1 damage to the opponent.",
      [{ destroy: { target: {} } }, { may: [{ pay: [{ energy: 1 }, { discard: 1 }] }], who: { controllerOf: "it" }, then: [{ draw: 1 }], else: [{ damage: 1, to: "opponent" }] }]],
    ["The opponent may put a card in their hand into exile. If they do, they can play it until end of turn.",
      [{ may: [{ move: HAND, to: "exile" }], who: { controllerOf: "opponent" }, then: [{ give: { can: "be played" }, to: "it", until: "endOfTurn" }] }]],
    ["Cancel target card being played, then cancel the opponent's cards being played.", [{ cancel: { target: { zone: "stack" } } }, { cancel: { each: { zone: "stack", of: "opponent" } } }]],
    ["Foresee 2 (look at the top 2 cards of your deck; put any of them at the bottom and the rest back on top in any order). Repay the opponent (deal 2 damage to the opponent). "
      + "IfMany 3 (if you have 3 or more cards, draw a card, then gain 1 life). Shine (draw a card, then gain 1 life).",
      [{ foresee: 2 }, { repay: "opponent" }, { ifMany: 3, do: [{ draw: 1 }, { gainLife: 1 }] }, { shine: true }]],
    ["If you don't have 2 or more cards, draw a card.", [{ if: { not: { count: { of: "you" }, atLeast: 2 } }, then: [{ draw: 1 }] }]],
    ["If none of your cards has attacked this turn, draw a card.", [{ if: { not: { happened: "attacks", who: "you", since: "turnStarts" } }, then: [{ draw: 1 }] }]],
    ["If it isn't true that extra was paid and you have exactly 3 life, draw a card.", [{ if: { not: { allOf: [{ paid: "extra" }, { you: { life: 3 } }] } }, then: [{ draw: 1 }] }]],
    ["Deal damage to the opponent: 4 if you have 2 or more cards, otherwise 1 for each card.", [{ damage: { if: { count: { of: "you" }, atLeast: 2 }, then: 4, else: { count: {} } }, to: "opponent" }]],
    ["Draw cards: 2 if you have 5 or less life, otherwise 1.", [{ draw: { if: { you: { life: { atMost: 5 } } }, then: 2, else: 1 } }]],
  ])("%s", (sentence, list) => expect(reads({ do: list })).toBe(sentence));
  it.each<[string, object]>([
    ["When this enters, if you have 2 or more cards, draw a card.", { if: { count: { of: "you" }, atLeast: 2 }, when: "enters", do: [{ draw: 1 }] }],
    ["On your own turn with nothing waiting, pay 1 and tap this: draw a card.", { pay: [{ energy: 1 }, { tap: "this" }], timing: "main", do: [{ draw: 1 }] }],
    ["From your hand, pay 1: put this into its owner's discard pile, then draw a card.", { pay: { energy: 1 }, from: "hand", do: [{ move: "this", to: "discard" }, { draw: 1 }] }],
    ["While you have 5 or less life, this costs 2 more and can be played at any time.", { while: { you: { life: { atMost: 5 } } }, give: { timing: "anytime", cost: { energy: 2 } } }],
    ["This gets +1 power and costs 1 less.", { always: true, give: { cost: { energy: -1 }, power: 1 } }],
  ])("%s", (sentence, ability) => expect(reads({ abilities: [ability] })).toBe(sentence));
  it("say what each keyword stands for on this card, and what a cost in parts comes to", () => {
    expect(reads({ keywords: [{ extra: { energy: 1, discard: 1 } }, { tough: 2 }, { greet: [{ draw: 1 }, { gainLife: 1 }] }, "more"] })).toBe(
      "Extra 1 and discard a card (you may also pay 1 and discard a card). Tough 2 (when this enters, gain 2 life). Greet (when this enters, draw a card, then gain 1 life). More (you may also discard a card).");
    const swap = { takes: "cost", from: "hand", pay: ["$cost", { discard: 1 }], do: [{ draw: 1 }] };
    const own = patched({ keywords: { swap }, cards: { Owl: { type: "fighter", cost: {}, keywords: [{ swap: [{ energy: 1 }, { sacrifice: { choose: {} } }] }] } } });
    expect(readCard(withRules(own), "Owl")).toBe("Owl. Fighter, cost nothing. Swap 1 and sacrifice a card (from your hand, pay 1, sacrifice a card and discard a card: draw a card).");
    expect(reads({ cost: [{ energy: 1 }, { discard: 1 }, { energy: 2 }] })).toBe("Owl. Fighter, cost 3 and discard a card.");
  });
});

it("estimates a position with an offer as if it were refused", () => {
  const g = createBattle(withRules(patched({ responses: false, cards: { Mine: { type: "trick", cost: {}, defence: 1, do: [{ may: [{ gainLife: 5 }], else: [{ gainLife: 1 }] }] } } })));
  const s = startPosition(g, { you: { hand: ["Mine"] } }), asked = g.applyMove(s, move(g, s, "play Mine"));
  expect(g.evaluate!(asked)).toEqual(g.evaluate!(g.applyMove(asked, move(g, asked, "no"))));
});

it("gives editors a place for what a word takes only where words are defined", () => {
  const { cards, rules } = battleJsonSchemas(checkBattle(mergePatch(ember(), BASE)).battle!) as Record<string, object>;
  expect(JSON.stringify(rules)).toContain('"$number"');
  expect(JSON.stringify(cards)).not.toContain('"$number"');
});
