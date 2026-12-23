import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { ZonesView } from "../src/core/game.js";
import { mergePatch } from "../src/experiments/experiment.js";
import { checkBattle, issueText } from "../src/games/battle/check.js";
import { createBattle } from "../src/games/battle/engine.js";
import { readCard } from "../src/games/battle/english.js";
import { battleJsonSchemas } from "../src/games/battle/format.js";
import { startPosition } from "../src/games/battle/scenario.js";
import type { BState } from "../src/games/battle/state.js";
import { ember, playTexts, raw } from "./battle-helpers.js";

/** Lands, payment, phases and hand limits as texts: what the check says of them, and how cards and phases read. What they do is in battle-lands. */

const DRAFT = "docs/superpowers/plans/2026-12-22-battle-engine-stage-1/lands-and-creatures";
const game = (patch: object = {}): any => mergePatch(mergePatch(raw(DRAFT), { combat: null, keywords: { soaring: { always: null, give: null } } }), patch);
const check = (rules: unknown) => { const { problems, warnings } = checkBattle(rules); return { problems: problems.map(issueText), warnings: warnings.map(issueText) }; };
const problems = (patch: object) => check(game(patch)).problems;
/** What the check warns about beyond what that game without its combat is warned about anyway. */
const usual = check(game()).warnings, warnings = (patch: object) => {
  const found = check(game(patch));
  expect(found.problems).toEqual([]);
  return found.warnings.filter((w) => !usual.includes(w));
};
const mine = (card: object, more: object = {}) => mergePatch({ cards: { Mine: { type: "charm", cost: {}, ...card } } }, more) as object;
const PAYS = { pay: { tap: "this" }, whilePaying: true, do: [{ gain: { sun: 1 } }] };
const field = (ability: object, more: object = {}) => mergePatch({ cards: { Mine: { type: "land", abilities: [{ ...PAYS, ...ability }] } } }, more) as object;

const COST = '"whilePaying" is for an ability that costs just "tap": "this"';
const GAIN = 'an ability "whilePaying" does nothing but "gain"';
it.each<[string, object]>([
  ['resources: "any" is a word of the format, so it can\'t name a resource', { resources: { kinds: ["sun", "moon", "any"] } }],
  ['resources: a resource\'s name can\'t contain "/": that is how a cost writes a choice, such as "sun/moon"', { resources: { kinds: ["sun", "moon", "a/b"] } }],
  ['resources: a resource\'s name can\'t be "constructor"', { resources: { kinds: ["sun", "moon", "constructor"] } }],
  ['types › creature: a number\'s name can\'t be "toString"', { types: { creature: { stats: ["power", "health", "toString"] } } }],
  ['cards › Mine › cost: unknown cost "sun/star"', mine({ cost: { "sun/star": 1 } })],
  ['cards › Mine › cost: unknown cost "sun/sun"', mine({ cost: { "sun/sun": 1 } })],
  ['cards › Mine › cost: unknown cost "sun/mon". Did you mean "sun/moon"?', mine({ cost: { "sun/mon": 1 } })],
  ['cards › Mine › effect 1 › gain: unknown resource "mon". Did you mean "moon"?', mine({ do: [{ gain: { mon: 1 } }] })],
  ['cards › Mine › effect 1 › gain: unknown resource "any"', mine({ do: [{ gain: { any: 1 } }] })],
  ["cards › Mine › effect 1 › gain › sun: needs 0 or more", mine({ do: [{ gain: { sun: -1 } }] })],
  ['cards › Mine › effect 1 › removeCounters: needs "damage"', mine({ do: [{ removeCounters: "charge", count: "all", from: "this" }] })],
  ['cards › Mine › effect 1: "removeCounters" needs "count"', mine({ do: [{ removeCounters: "damage", from: "this" }] })],
  ['cards › Mine › effect 1 › count: needs "all"', mine({ do: [{ removeCounters: "damage", count: 2, from: "this" }] })],
  [`cards › Mine › ability 1: ${COST}`, field({ pay: { tap: "this", moon: 1 } })],
  [`cards › Mine › ability 1: ${COST}`, field({ pay: {} })],
  [`cards › Mine › ability 1: ${COST}`, field({ pay: [{ tap: "this" }, { sacrifice: "this" }] })],
  [`cards › Mine › ability 1: ${GAIN}`, field({ do: [{ gain: { sun: 1 } }, { draw: 1 }] })],
  [`cards › Mine › ability 1: ${GAIN}`, field({ do: [] })],
  ['cards › Mine › ability 1: a card pays whenever something is paid, so an ability "whilePaying" takes no "timing" and no "from"', field({ timing: "main" })],
  ["cards › Mine › ability 1 › whilePaying: needs true", field({ whilePaying: false })],
  [`keywords › fertile: ${GAIN}`, { keywords: { fertile: { ...PAYS, do: [{ gainLife: 1 }] } } }],
  ['types › land › perTurn: needs 1 or more', { types: { land: { perTurn: 0 } } }],
  ['types › land › respond: needs false', { types: { land: { respond: "no" } } }],
  ['setup › mulligan: needs "redraw once" or "redraw, then put one card back per redraw"', { setup: { mulligan: "twice" } }],
  ['resources › emptyAt: needs "yourTurnStarts" or "phaseEnds"', { resources: { emptyAt: "never" } }],
  ['resources › paying: needs "automatic"', { resources: { paying: "chosen" } }],
  ['turn › main › combat: needs "any time" or true', { turn: [{ phase: "main", act: true, combat: "sometimes" }] }],
  ['turn › main › respond: needs true or false', { turn: [{ phase: "main", act: true, respond: "yes" }] }],
  ["deckRules › size › min: needs 1 or more", { deckRules: { size: { min: 0 } } }],
  ['deckRules › anyNumberOf: unknown tag "Basik". Did you mean "Basic"?', { deckRules: { anyNumberOf: { tag: "Basik" } } }],
  ['verbs: "gain" is a word of the format, so it can\'t name a verb', { verbs: { gain: { do: [{ draw: 1 }] } } }],
])("says what is wrong: %s", (message, patch) => expect(problems(patch)).toEqual([message]));
it("asks for automatic payment where cards pay, once", () => {
  expect(problems({ resources: { paying: null } })).toEqual(['resources: cards pay by an ability "whilePaying", so this needs "paying": "automatic"']);
});
it("needs a phase for attacks only if there are rules for them", () => {
  const turn = [{ phase: "main", act: true }];
  expect(check(mergePatch(ember(), { turn })).problems).toEqual(['combat: no phase has "combat": "any time", so nobody could ever attack']);
  expect(check(mergePatch(ember(), { turn, combat: null })).problems).toEqual([]);
  expect(check(mergePatch(ember(), { turn: [{ phase: "main", act: true }, { phase: "fight", combat: true }] })).problems).toEqual([]);
});
it("takes choices in any order, and of three", () => {
  const resources = { kinds: ["sun", "moon", "star"] };
  expect(problems(mine({ cost: { "moon/sun": 1, "star/sun/moon": 2, any: 0 } }, { resources }))).toEqual([]);
  expect(problems(mine({ abilities: [{ always: true, give: { cost: { any: -1, "moon/sun": 1 } } }] }, { resources }))).toEqual([]);
});

const NO_COMBAT = 'the game has no "combat", so nothing attacks';
describe("the check warns", () => {
  it("about what a game without combat leaves without a use", () => {
    expect(usual).toEqual([
      'keywords › soaring: no filter asks for this keyword, and it does nothing itself',
      'keywords › eager: no filter asks for this keyword, and it does nothing itself',
      'keywords › watchful: no filter asks for this keyword, and it does nothing itself',
      `cards › Marsh Fisher › ability 1: ${NO_COMBAT}, so "hits" never happens`,
    ]);
    expect(check(game(mine({ do: [{ ready: { each: { keyword: ["eager", "watchful"], not: { keyword: "soaring" } } } }] }))).warnings).toEqual([usual[3]]);
  });
  it.each<[string, object]>([
    ['cards › Mine: no "cost", so it is free to play; if you mean that, write "cost": {}', mine({ cost: null })],
    ['resources: nothing gives "star", so what costs it can never be paid', mine({ cost: { star: 1 } }, { resources: { kinds: ["sun", "moon", "star"] } })],
    ['resources: nothing gives "star" or "dust", so what costs one of them can never be paid', mine({ cost: { "star/dust": 1 } }, { resources: { kinds: ["sun", "moon", "star", "dust"] } })],
    ['resources: nothing gives or costs "star"', { resources: { kinds: ["sun", "moon", "star"] } }],
    ['resources › income: resources vanish as a phase ends, and nobody can pay anything in "start", so this is gone before it can be used', { resources: { income: { sun: { first: 1 } } } }],
    ['setup: no phase lets anybody draw, so "firstPlayerSkipsDraw" changes nothing', { turn: [{ phase: "main", act: true }] }],
    ['resources: no card pays for others ("whilePaying"), so "paying" changes nothing', { cards: { "Sunlit Field": { abilities: null }, "Moonlit Pool": { abilities: null } }, resources: { income: { sun: { first: 1 }, moon: { first: 1 } }, emptyAt: "yourTurnStarts" } }],
    ['cards › Mine: no "cost", so it is free to play; if you mean that, write "cost": {}', mine({ type: "creature", power: 1, health: 1, cost: null }, { types: { creature: { perTurn: 1 } } })],
    ["cards › Mine › effect 1: nothing in this game does damage to cards, so there is nothing to remove", mine({ do: [{ removeCounters: "damage", count: "all", from: { each: {} } }] }, { cards: { Sunstrike: { do: [{ damage: 3, to: "opponent" }] } }, turn: [{ phase: "start", do: [{ draw: 1 }] }, { phase: "main", act: true }] })],
    ["decks › Night Court: 39 cards; your deck rules say 40 or more", { decks: { "Night Court": { cards: { Ebb: 1 } } } }],
    ['decks › Night Court: 5 copies of "Ebb"; your deck rules allow 4', { decks: { "Night Court": { cards: { Ebb: 5 } } } }],
    ['decks › Night Court: 17 copies of "Moonlit Pool"; your deck rules allow 4', { cards: { "Moonlit Pool": { tag: null } } }],
  ])("%s", (message, patch) => expect(warnings(patch)).toEqual([message]));
  it("about a card that can't attack, asked whether it has", () => {
    const Mine = { type: "fighter", power: 1, health: 1, cost: {}, tag: ["wall"], abilities: [{ when: "enters", do: [{ if: { happened: "attacks", who: "this" }, then: [{ draw: 1 }] }] }] };
    expect(check(mergePatch(ember(), { cards: { Mine }, combat: { who: { type: "fighter", not: { tag: "wall" } } } })).warnings).toEqual([
      'cards › Mine › ability 1 › effect 1: this card can\'t attack ("who" in "combat" says which cards can), so "happened": "attacks" is never true; "who" says whose cards are meant',
    ]);
  });
  it("about answers that a game doesn't have, and a resource that nothing costs", () => {
    expect(warnings({ responses: false }).filter((w) => w.startsWith("turn"))).toEqual(['turn: nobody can answer in this game ("responses" is false), so "respond" changes nothing']);
    const star = { resources: { kinds: ["energy", "star"] }, cards: { "Warm Hearth": { do: [{ gain: { star: 1 } }] } } };
    expect(check(mergePatch(ember(), star)).warnings).toEqual(['resources: nothing costs "star"']);
    expect(check(mergePatch(ember(), mergePatch(star, { cards: { "Fire Dart": { cost: { any: 1 } } } }))).warnings).toEqual([]);
    expect(check(mergePatch(ember(), mergePatch(star, { loses: [{ you: { star: { atLeast: 5 } } }] }))).warnings).toEqual([]);
  });
  it("but not about lands, and not where it might be wrong", () => {
    expect(warnings({ types: { land: { perTurn: 3 } } })).toEqual([]);
    expect(warnings({ types: { land: { respond: null } } })).toEqual([]);                                          // they pay for others
    const fertile = { keywords: { fertile: PAYS } }, bare = { type: "land", cost: null };
    expect(warnings(mine({ ...bare, keywords: ["fertile"] }, { ...fertile, types: { land: { respond: null } } }))).toEqual([]);
    expect(warnings(mine(bare))).toEqual([]);                                                                       // nobody can answer it
    expect(warnings(mine({ do: [{ may: [{ pay: { sun: 1 } }], then: [{ draw: 1 }] }] }, { resources: { income: { sun: { first: 1 } } }, turn: [{ phase: "start", do: [{ draw: 1 }, { may: [{ pay: { sun: 1 } }], then: [{ draw: 1 }] }] }, { phase: "main", act: true }] }))).toEqual([]);
    expect(warnings(mine({ cost: { "sun/star": 1, any: 1 } }, { resources: { kinds: ["sun", "moon", "star"] } }))).toEqual([]);
  });
});

describe("warnings about the start of a turn", () => {
  const turn = (...list: object[]) => ({ turn: [{ phase: "start", do: list }, { phase: "main", act: true }] }), drawIf = (condition: object) => ({ if: condition, then: [{ draw: 1 }] });
  it.each<[string, object]>([
    ["if", drawIf({ you: { life: { atLeast: 1 } } })],
    ["may", { may: [{ draw: 1 }] }],
    ["else", { may: [{ gainLife: 1 }], else: [{ may: [{ gainLife: 1 }], then: [{ draw: 1 }] }] }],
  ])("know that a draw can stand inside other effects: %s", (_, effect) => expect(warnings(turn(effect))).toEqual([]));
  it("don't say that an income is of no use if a condition asks for it", () => {
    const income = { sun: { first: 1, growsBy: 1 } }, start = turn(drawIf({ you: { sun: { atLeast: 2 } } }));
    expect(warnings({ ...start, resources: { income } })).toEqual([]);
    expect(warnings({ ...start, resources: { income: { moon: { first: 1 } } } })).toHaveLength(1);
  });
  it("and the text about turn 1 says that nobody draws, wherever the draw stands", () => {
    const g = createBattle(checkBattle(game({ ...turn({ gainLife: 1 }, drawIf({ you: { life: { atLeast: 1 } } }), { draw: 1 }) })).battle!), s = playTexts(g, ["keep", "keep"]).state as BState;
    const text = (turn: number) => (g.view!({ ...s, turn, phase: 0, active: (turn + 1) % 2 as 0 | 1 }) as ZonesView).phase!.text;
    expect(text(1)).toMatch(/draw a card\. P1 draws no cards in the first turn\. /);
    expect(text(1)).not.toMatch(/draw a card.*draw a card/);
    expect(text(3)).not.toContain("draws no cards");
  });
});

describe("sentences", () => {
  const rules = checkBattle(game({ cards: {
    Shore: { type: "land", tag: ["Basic"], abilities: [PAYS, { ...PAYS, do: [{ gain: { sun: 1, moon: 2 } }] }] },
    Both: { type: "charm", cost: { "sun/moon": 2, any: 1 }, do: [{ gain: { sun: 1 } }, { removeCounters: "damage", count: "all", from: { target: { type: "creature" } } }] },
    Clean: { type: "charm", cost: { any: 2 }, do: [{ removeCounters: "damage", count: "all", from: { each: { of: "you" } } }, { removeCounters: "damage", count: "all", from: ["it", { each: {} }] }] },
    Less: { type: "charm", cost: { any: 3 }, abilities: [{ always: true, give: { cost: { any: -1 } } }, { always: true, give: { cost: { any: -1, sun: 1 } } }] },
  } })).battle!;
  it.each([
    ["Sunlit Field", "Sunlit Field. Land (Basic). Tap this: gain 1 sun."],
    ["Shore", "Shore. Land (Basic). Tap this: gain 1 sun. Tap this: gain 1 sun and 2 moon."],
    ["Swift Courier", "Swift Courier. Creature, cost 1 sun, power 1, health 1. Eager."],
    ["Sunstrike", "Sunstrike. Charm, cost 1 any + 1 sun. Deal 3 damage to target card that is attacking or is defending."],
    ["Undo the Knot", "Undo the Knot. Charm, cost 1 any + 1 moon. The player of target card being played may pay 2. If they don't, cancel it."],
    ["Both", "Both. Charm, cost 2 sun/moon + 1 any. Gain 1 sun, then remove all damage from target creature."],
    ["Clean", "Clean. Charm, cost 2. Remove all damage from each card you have, then remove all damage from it and each card."],
    ["Less", "Less. Charm, cost 3. This costs 1 less. This costs 1 any less and 1 sun more."],
  ])("%s", (name, text) => expect(readCard(rules, name)).toBe(text));
});

describe("the text about the phase", () => {
  const texts = (patch: object = {}) => {
    const g = createBattle(checkBattle(game(patch)).battle!), s = startPosition(g, {});
    return (phase: number, turn = 1) => (g.view!({ ...s, phase, turn, active: (turn + 1) % 2 } as BState) as ZonesView).phase!.text;
  };
  it("says what each phase allows", () => {
    const text = texts();
    expect(text(1)).toBe('P1 can play lands (one a turn), creatures, rituals and charms. Both players can answer with charms and cards that say so, but not a land. When P1 is done: "go to combat"; P2 can answer that, too.');
    expect(text(2)).toBe("Both players can play charms and cards that say so, P1 first.");
    expect(text(3)).toBe('P1 can play lands (one a turn), creatures, rituals and charms. Both players can answer with charms and cards that say so, but not a land. When P1 is done: "end turn"; P2 can answer that, too.');
    expect(text(4, 2)).toBe("Both players can play charms and cards that say so, P2 first.");
    expect(text(5)).toMatch(/^As it starts: discard down to 7 cards, then remove all damage from each creature\. Nobody can play cards or attack\.$/);
  });
  it("leaves out the draw in the first turn", () => {
    const text = texts();
    expect(text(0)).toBe('As it starts ("you" is P1): ready your cards. Nobody can play cards or attack.');
    expect(text(0, 2)).toBe('As it starts ("you" is P2): ready your cards, then draw a card. Nobody can play cards or attack.');
  });
  it("says how many of a type, and nothing of answers that nobody has", () => {
    expect(texts({ types: { land: { perTurn: 2 } }, responses: false })(1)).toBe('P1 can play lands (2 a turn), creatures, rituals and charms. When P1 is done: "go to combat".');
    expect(texts({ responses: false })(2)).toBe("Nobody can play cards or attack.");
  });
  it("explains the redraws, and what a player chooses then", () => {
    const g = createBattle(checkBattle(game()).battle!), s = playTexts(g, ["redraw", "redraw", "keep"]).state as BState, info = (viewer?: 0 | 1) => (g.view!(s, undefined, viewer) as ZonesView).info;
    expect((g.view!(s) as ZonesView).phase).toEqual({ name: "Before turn 1", text: "Both players draw their opening hand. Each may redraw it as often as they like, and then puts one card back for each time." });
    expect(info(0)).toEqual(["Choose the cards that go to the bottom of your deck, from left to right: 2 more."]);
    expect(info(1)).toEqual(["P1 puts cards at the bottom of their deck: 2 more."]);
  });
});

it("counts a card that can pay as what it gives", () => {
  const g = createBattle(checkBattle(game()).battle!), lead = (table: unknown[]) => { const [p] = g.evaluate!(startPosition(g, { you: { table } })); return 8 * Math.log(p / (1 - p)); };
  expect(lead(["Sunlit Field"])).toBeCloseTo(2.5, 8);
  expect(lead([{ card: "Sunlit Field", ready: false }])).toBeCloseTo(2, 8);
  expect(lead(["Tide Giant"])).toBeCloseTo(5, 8);                                 // its power attacks nobody in a game without combat
});

it("gives editors schemas that accept the draft's files and offer its words", () => {
  const read = (f: string) => JSON.parse(readFileSync(`${DRAFT}/${f}`, "utf8")), rules = game();
  for (const known of [undefined, rules]) {
    const schemas = battleJsonSchemas(known), fits = (kind: keyof typeof schemas, file: unknown) => z.fromJSONSchema(schemas[kind] as any).safeParse(file).success;
    const { cards: _, decks: __, ...own } = rules;
    expect(fits("rules", own)).toBe(true);
    for (const f of readdirSync(`${DRAFT}/cards`)) expect(fits("cards", read(`cards/${f}`)), f).toBe(true);
    expect(fits("cards", { X: { type: "charm", cost: { "sun/moon": 1, any: 2 } } })).toBe(true);
  }
  const cost = (battleJsonSchemas(rules).cards as any).$defs;
  expect(JSON.stringify(cost)).toContain('"sun/moon"');
});
