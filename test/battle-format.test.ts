import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { z } from "zod";
import { mergePatch } from "../src/experiments/experiment.js";
import { BLOCKS } from "../src/games/battle/blocks/block.js";
import { checkBattle, issueText, nearest, type Origin } from "../src/games/battle/check.js";
import { BattleSchema, battleJsonSchemas, wordsOf } from "../src/games/battle/format.js";
import { ember, withRules } from "./battle-helpers.js";

const wrong: [message: string, patch: object][] = [
  ['cards › Spark Runner › ability 1: unknown event "hit". Did you mean "hits"?', { cards: { "Spark Runner": { abilities: [{ when: "hit", do: [{ draw: 1 }] }] } } }],
  ['cards › Smoke Screen › effect 1: unknown effect "gives". Did you mean "give"?', { cards: { "Smoke Screen": { do: [{ gives: { power: -2 } }] } } }],
  ['cards › Fire Dart › effect 1: one effect at a time: this has both "draw" and "damage"', { cards: { "Fire Dart": { do: [{ draw: 1, damage: 3 }] } } }],
  ['cards › Fire Dart › effect 1: "damage" needs "to"', { cards: { "Fire Dart": { do: [{ damage: 3 }] } } }],
  ['cards › Coal Hatchling › ability 1 › effect 1: unknown card "Embr". Did you mean "Ember"?', { cards: { "Coal Hatchling": { abilities: [{ when: "dies", do: [{ create: "Embr" }] }] } } }],
  ['cards › Spark Runner: unknown field "helth". Did you mean "health"?', { cards: { "Spark Runner": { helth: 2 } } }],
  ['cards › Spark Runner: unknown keyword "swfit". Did you mean "swift"?', { cards: { "Spark Runner": { keywords: ["swfit"] } } }],
  ['cards › Spark Runner: unknown type "figther". Did you mean "fighter"?', { cards: { "Spark Runner": { type: "figther" } } }],
  ["cards › Dart #2: a card's name can't contain #, >, [ or ]", { cards: { "Dart #2": { type: "trick", cost: {}, defence: 1 } } }],
  ['decks › Quick Sparks: unknown card "Spark Runer". Did you mean "Spark Runner"?', { decks: { "Quick Sparks": { cards: { "Spark Runer": 3 } } } }],
  ['seats: unknown deck "Quick Spark". Did you mean "Quick Sparks"?', { seats: ["Quick Spark", "Slow Burn"] }],
  ['rules: unknown field "responces". Did you mean "responses"?', { responces: true }],
  ['setup › openingHand: Too small: expected number to be >=0', { setup: { openingHand: -1 } }],
  ['combat › damage: unknown number "powr". Did you mean "power"?', { combat: { damage: { power: "powr" } } }],
  ['keywords › swift: unknown event "attack". Did you mean "attacks"?', { keywords: { swift: { when: "attack" } } }],
  ['turn › start › effect 1: unknown effect "drew". Did you mean "draw"?', { turn: [{ phase: "start", do: [{ drew: 1 }] }, { phase: "main", act: true, combat: "any time" }] }],
  ['turn: no phase has "act": true, so nobody could ever do anything', { turn: [{ phase: "main", combat: "any time" }] }],
  ['combat: no phase has "combat": "any time", so nobody could ever attack', { turn: [{ phase: "main", act: true }] }],
];
it("accepts Ember Arena and gives it back unchanged", () => {
  const c = checkBattle(ember());
  expect([c.problems, c.warnings]).toEqual([[], []]);
  expect(BattleSchema.parse(c.battle)).toEqual(c.battle);
  const noted = { note: "x", do: [{ damage: 3, to: { target: "any", note: "x" }, note: "x" }] };          // a note may stand anywhere
  expect(checkBattle(mergePatch(ember(), { cards: { "Fire Dart": noted } })).problems).toEqual([]);
});
it.each(wrong)("%s", (message, patch) => {
  expect(checkBattle(mergePatch(ember(), patch)).problems.map(issueText)).toEqual([message]);
});
it("warns about what can be played but looks wrong", () => {
  const c = checkBattle(mergePatch(ember(), { cards: { "Cinder Pup": { health: null } }, decks: { "Slow Burn": { cards: { "Fire Dart": 4 } } } }));
  expect(c.problems).toEqual([]);
  expect(c.warnings.map(issueText)).toEqual([
    'cards › Cinder Pup: no "health", so damage never destroys it',
    "decks › Slow Burn: 31 cards; your deck rules say 30",
    'decks › Slow Burn: 4 copies of "Fire Dart"; your deck rules allow 3',
  ]);
});
it("gives editors a schema that knows the blocks and leaves room for a game's own words", () => {
  const cards = z.fromJSONSchema(battleJsonSchemas().cards as any);
  const ok = (effect: object) => cards.safeParse({ "Fire Dart": { type: "trick", do: [effect] } }).success;
  expect([ok({ draw: 1 }), ok({ foresee: 2 }), ok({ draw: "two" }), ok({ damage: 1, too: "this" })]).toEqual([true, true, false, false]);
});

const problems = (raw: unknown, origin?: Origin) => checkBattle(raw, origin).problems.map(issueText);
it("leaves out what only follows from another mistake", () => {
  const { keywords, types, resources, ...rest } = ember();
  expect(problems({ ...rest, types, resources, keyword: keywords })).toEqual(['rules: unknown field "keyword". Did you mean "keywords"?']);
  expect(problems({ ...rest, keywords, resources, typs: types })).toEqual(['rules: unknown field "typs". Did you mean "types"?']);
  expect(problems({ ...rest, keywords, types, resources: { ...resources, kinds: "energy" } })).toEqual(["resources › kinds: Invalid input: expected array, received string"]);
  expect(problems(mergePatch(ember(), { turn: [{ phase: "main", atc: true, combat: "any time" }] }))).toEqual(['turn › main: unknown field "atc". Did you mean "act"?']);
  expect(problems(mergePatch(ember(), { cards: { "Fire Dart": { do: [{ damage: 3, too: "this" }] } } }))).toEqual(['cards › Fire Dart › effect 1: unknown field "too". Did you mean "to"?']);
});
it("reports every mistake, and explains the form that was meant", () => {
  const patch = { cards: {
    "Ash Guard": { helth: 1, defence: 1 },
    "Fire Dart": { cost: { enrgy: 1 }, do: [{ damage: 3, to: "thiss" }, { damage: 3, to: { target: { type: "figther" } } }, {}] },
    "Spark Runner": { abilities: [{ when: ["hits", "hit"], do: [{ draw: -1 }] }] },
  } };
  expect(problems(mergePatch(ember(), patch)).sort()).toEqual([
    'cards › Ash Guard: type "fighter" has no number "defence"',
    'cards › Ash Guard: unknown field "helth". Did you mean "health"?',
    'cards › Fire Dart › cost: unknown cost "enrgy". Did you mean "energy"?',
    'cards › Fire Dart › effect 1: unknown pick "thiss". Did you mean "this"?',
    'cards › Fire Dart › effect 2 › to › target: unknown type "figther". Did you mean "fighter"?',
    "cards › Fire Dart › effect 3: this effect is empty",
    "cards › Spark Runner › ability 1 › effect 1 › draw: Too small: expected number to be >=0",
    'cards › Spark Runner › ability 1: unknown event "hit". Did you mean "hits"?',
  ]);
});
it("names the file, and is silent about words that an unread file may define", () => {
  const raw = mergePatch(ember(), { cards: { "Fire Dart": null, "Spark Runner": { keywords: ["swfit"] } }, combat: { damage: { power: "powr" } } });
  const origin: Origin = { cards: { "Spark Runner": "cards/fighters.json" }, decks: { "Quick Sparks": "decks/quick-sparks.json", "Slow Burn": "decks/slow-burn.json" }, unread: [] };
  const combat = 'rules.json › combat › damage: unknown number "powr". Did you mean "power"?';
  const keyword = 'cards/fighters.json › Spark Runner: unknown keyword "swfit". Did you mean "swift"?';
  const decks = ['decks/quick-sparks.json: unknown card "Fire Dart"', 'decks/slow-burn.json: unknown card "Fire Dart"'];
  expect(problems(raw, origin)).toEqual([combat, keyword, ...decks]);
  expect(problems(raw, { ...origin, unread: ["cards/tricks.json"] })).toEqual([combat, keyword]);
  expect(problems(raw, { ...origin, unread: ["rules.json"] })).toEqual(decks);
  expect(checkBattle(ember(), { ...origin, unread: ["cards/more.json"] })).toEqual({ battle: null, problems: [], warnings: [] });
});
it("never takes a note for a card, a deck or a word", () => {
  const noted = { $schema: "x", note: "x" };
  const patch = { ...noted, cards: noted, decks: { note: "x", "Quick Sparks": { note: "x", cards: { note: "x" } } }, keywords: { note: "x" }, types: { note: "x" } };
  expect(withRules(patch)).toEqual(mergePatch(ember(), { ...noted, decks: { "Quick Sparks": { note: "x" } } }));
  expect(problems(mergePatch(ember(), { cards: { note: { type: "trick" } } }))).toEqual(["cards › note: Invalid input: expected string, received object"]);
});
it("collects a game's words, whatever it is given", () => {
  expect(wordsOf(ember())).toMatchObject({ kinds: ["energy"], numbers: ["power", "health", "defence"], types: ["fighter", "trick"], phases: ["start", "main", "end"], decks: ["Quick Sparks", "Slow Burn"] });
  for (const raw of [undefined, null, 3, [], { types: [1], cards: { A: null }, turn: [null], keywords: { x: 3 }, resources: null }]) {
    expect(() => wordsOf(raw)).not.toThrow();
    expect(checkBattle(raw).battle).toBeNull();
  }
});
it("suggests only words that are close", () => {
  expect([nearest("swfit", ["power", "swift"]), nearest("abcd", ["power", "swift"]), nearest("hit", ["dies", "hits"])]).toEqual(["swift", null, "hits"]);
});
it("lists each block once, and marks those whose key is the game's own word", () => {
  expect(new Set(BLOCKS.map((b) => `${b.group} ${b.word}`)).size).toBe(BLOCKS.length);
  expect(BLOCKS.filter((b) => b.own).map((b) => [b.group, b.own])).toEqual([["change", "numbers"], ["cost", "kinds"]]);
});
it("gives editors schemas that accept Ember Arena's files, and offer its words once they know it", () => {
  const dir = "rulesets/battle/ember-arena";
  const read = (f: string) => JSON.parse(readFileSync(`${dir}/${f}`, "utf8"));
  const kinds = { cards: "cards", deck: "decks", scenario: "scenarios" } as const;
  for (const raw of [undefined, ember()]) {
    const schemas = battleJsonSchemas(raw);
    const fits = (kind: keyof typeof schemas, file: unknown) => z.fromJSONSchema(schemas[kind] as any).safeParse(file).success;
    expect([fits("rules", read("rules.json")), fits("rules", ember())]).toEqual([true, true]);
    for (const [kind, folder] of Object.entries(kinds)) for (const f of readdirSync(`${dir}/${folder}`)) {
      expect(fits(kind as keyof typeof kinds, read(`${folder}/${f}`)), f).toBe(true);
    }
    const open = raw === undefined;
    expect(fits("cards", { X: { type: "figther", keywords: ["swfit"] } })).toBe(open);
    expect(fits("deck", { name: "X", cards: { "Fire Drat": 3 } })).toBe(open);
  }
});
