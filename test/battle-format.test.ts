import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { z } from "zod";
import { mergePatch } from "../src/experiments/experiment.js";
import { BLOCKS } from "../src/games/battle/blocks/block.js";
import { checkBattle, issueText, nearest, type Origin } from "../src/games/battle/check.js";
import { BattleSchema, battleJsonSchemas, wordsOf } from "../src/games/battle/format.js";
import { ember, raw, withRules } from "./battle-helpers.js";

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
  ['setup › openingHand: needs 0 or more', { setup: { openingHand: -1 } }],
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
it.each<[message: string, patch: object]>([
  ['combat: attackers "together" needs a phase with "combat": true', { turn: [{ phase: "main", act: true }] }],
  ['combat: attackers "together" needs a phase with "combat": true', { turn: [{ phase: "main", act: true, combat: "any time" }] }],
  ['combat: defence "block" needs attackers "together" and damage "fight"', { combat: { damage: { style: "difference" } } }],
  ['combat: defence "block" needs attackers "together" and damage "fight"', { combat: { attackers: "one at a time" } }],
  ['combat: defence "add up" needs attackers "one at a time" and damage "difference"', { combat: { defence: { style: "add up", who: null, perAttacker: null, stat: "power", from: ["hand"] } } }],
  ['combat › defence › style: needs "add up" or "block"', { combat: { defence: { style: "blok" } } }],
  ['combat › defence: unknown field "stat"', { combat: { defence: { stat: "power" } } }],
  ['combat › tapToAttack › unless: unknown keyword "watchfull". Did you mean "watchful"?', { combat: { tapToAttack: { unless: { keyword: "watchfull" } } } }],
])("of a game with blockers: %s", (message, patch) => {
  expect(checkBattle(mergePatch(raw("rulesets/battle/lands-and-creatures"), patch)).problems.map(issueText)).toEqual([message]);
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
  expect(problems({ ...rest, keywords, types, resources: { ...resources, kinds: "energy" } })).toEqual(['resources › kinds: needs a list, like ["energy"]']);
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
    "cards › Spark Runner › ability 1 › effect 1 › draw: needs 0 or more",
    'cards › Spark Runner › ability 1: unknown event "hit". Did you mean "hits"?',
  ]);
});
it.each<[message: string, patch: object]>([
  ['cards › Fire Dart › do: needs a list, like [{ "draw": 1 }]', { cards: { "Fire Dart": { do: { draw: 1 } } } }],
  ["cards › Fire Dart › do: needs a list in [ ]", { cards: { "Fire Dart": { do: 5 } } }],
  ['cards › Fire Dart › effect 1: needs fields in { }, like { "draw": … }', { cards: { "Fire Dart": { do: ["draw"] } } }],
  ['cards › Fire Dart › cost: needs fields in { }, like { "energy": 2 }', { cards: { "Fire Dart": { cost: 2 } } }],
  ["cards › Spark Runner › power: needs a whole number without quotes, like 3", { cards: { "Spark Runner": { power: "3" } } }],
  ["cards › Spark Runner › power: needs a whole number", { cards: { "Spark Runner": { power: 2.5 } } }],
  ["cards › Spark Runner › power: needs 1000 or less", { cards: { "Spark Runner": { power: 1001 } } }],
  ['cards › Spark Runner › keywords: needs a list, like ["swift"]', { cards: { "Spark Runner": { keywords: "swift" } } }],
  ["cards › Spark Runner › type: needs a text in quotes or a list in [ ]", { cards: { "Spark Runner": { type: 5 } } }],
  ["cards › Spark Runner › ability 1 › when: needs a text in quotes or a list in [ ]", { cards: { "Spark Runner": { abilities: [{ when: 5, do: [] }] } } }],
  ['cards › Fire Dart › effect 1 › to › target: needs "any" or fields in { }, like { "type": "fighter" }', { cards: { "Fire Dart": { do: [{ damage: 3, to: { target: "fighter" } }] } } }],
  ['cards › Fire Dart › effect 1 › to: needs "this", "it", "you", "opponent" or fields in { }, like { "target": … }', { cards: { "Fire Dart": { do: [{ damage: 3, to: true }] } } }],
  ['players: needs fields in { }, like { "life": 20 }', { players: 20 }],
  ["responses: needs true or false, without quotes", { responses: "true" }],
  ["responses: needs true or false", { responses: 1 }],
  ['types › trick › play: needs "main" or "anytime"', { types: { trick: { play: "anytme" } } }],
  ["format: needs 1", { format: 2 }],
  ["name: this text can't be empty", { name: "" }],
  ['combat › canAttack 1: needs "opponent" or fields in { }', { combat: { canAttack: ["oponent"] } }],
  ["seats: needs 2 entries, not 1", { seats: ["Slow Burn"] }],
  ["seats: needs a list in [ ]", { seats: "Slow Burn" }],
])("says in plain words what belongs there: %s", (message, patch) => {
  expect(problems(mergePatch(ember(), patch))).toEqual([message]);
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
  expect(problems(mergePatch(ember(), { cards: { note: { type: "trick" } } }))).toEqual(["cards › note: needs a text in quotes"]);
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

const renamed = (o: any, from: string, to: string) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k === from ? to : k, v]));
it("reports a typo in a definition once, where the word is defined", () => {
  const e = ember(), { fighter } = e.types;
  expect(problems(mergePatch(e, { types: { fighter: { stats: ["power", "helth"] } } }))).toEqual(['types › fighter: nothing uses the number "helth", but 11 places use "health". Did you mean "health"?']);
  expect(problems(mergePatch(e, { resources: { kinds: ["enrgy"] } }))).toEqual(['resources: nothing uses the resource "enrgy", but 16 places use "energy". Did you mean "energy"?']);
  expect(problems({ ...e, types: renamed(e.types, "fighter", "figther") })).toEqual(['types: nothing uses the type "figther", but 17 places use "fighter". Did you mean "fighter"?']);
  expect(problems({ ...e, keywords: renamed(e.keywords, "swift", "swfit") })).toEqual(['keywords: nothing uses the keyword "swfit", but 2 places use "swift". Did you mean "swift"?']);
  // Another type spells the number right, so the word itself is known.
  const beast = { types: { fighter: { stats: ["power", "helth"] }, beast: fighter }, cards: { "Old Bear": { type: "beast", power: 2, health: 5 } } };
  expect(problems(mergePatch(e, beast))).toEqual(['types › fighter: nothing uses the number "helth", but 10 places use "health". Did you mean "health"?']);
  // One use against one definition: the use is the likelier slip.
  expect(problems(mergePatch(e, { cards: { "Flare Up": null, "Spark Runner": { keywords: ["swfit"] } }, decks: { "Quick Sparks": { cards: { "Flare Up": null } } } })))
    .toEqual(['cards › Spark Runner: unknown keyword "swfit". Did you mean "swift"?']);
});
it("counts the places of an unknown word that nothing resembles, but names every deck with an unknown card", () => {
  const e = ember(), scry = { do: [{ scry: 2 }] };
  expect(problems(mergePatch(e, { types: { fighter: { stats: ["health"] } } }))).toEqual(['combat › damage: unknown number "power" (15 places use it)']);
  expect(problems(mergePatch(e, { types: { trick: { stats: null } } }))).toEqual(['combat › defence: unknown number "defence" (6 places use it)']);
  expect(problems(mergePatch(e, { cards: { "Fire Dart": scry, "Warm Hearth": scry } }))).toEqual(['cards › Fire Dart › effect 1: unknown effect "scry" (2 places use it)']);
  expect(problems(mergePatch(e, { cards: { "Fire Dart": null } }))).toEqual(['decks › Quick Sparks: unknown card "Fire Dart"', 'decks › Slow Burn: unknown card "Fire Dart"']);
});
it.each([
  ["types › trick", "damage", "number", { types: { trick: { stats: ["defence", "damage"] } } }],
  ["types › trick", "type", "number", { types: { trick: { stats: ["defence", "type"] } } }],
  ["types › trick", "cost", "number", { types: { trick: { stats: ["defence", "cost"] } }, cards: { "Fire Dart": { cost: 3 } } }],
  ["resources", "tap", "resource", { resources: { kinds: ["energy", "tap"] }, cards: { "Fire Dart": { cost: { tap: 2 } } } }],
  ["resources", "hand", "resource", { resources: { kinds: ["energy", "hand"] } }],
])("%s: refuses the format's own word %j as a %s", (place, word, what, patch) => {
  expect(problems(mergePatch(ember(), patch))).toEqual([`${place}: "${word}" is a word of the format, so it can't name a ${what}`]);
});
it("refuses names that are empty or have spaces around them", () => {
  const card = { type: "trick" };
  expect(problems(mergePatch(ember(), { cards: { "": card, "Dart ": card, " Dart": card }, decks: { "Slow ": { cards: {} } } }))).toEqual([
    "cards: a card's name can't be empty",
    'cards › Dart: a card\'s name can\'t start or end with a space, as "Dart " does',
    'cards › Dart: a card\'s name can\'t start or end with a space, as " Dart" does',
    'decks › Slow: a deck\'s name can\'t start or end with a space, as "Slow " does',
  ]);
});
it.each(["P1", "P2", "P1 Pup", "P2 Ash Guard"])("refuses %j as a card's name, because moves call the players so", (name) => {
  expect(problems(mergePatch(ember(), { cards: { [name]: { type: "trick" } } }))).toEqual([`cards › ${name}: a card's name can't be P1 or P2, or start with one of them: that is what moves call the players`]);
});
it("refuses a name that ends as moves count abilities, but no name that only looks alike", () => {
  expect(problems(mergePatch(ember(), { cards: { "Pup (2)": { type: "trick" } } }))).toEqual(["cards › Pup (2): a card's name can't end with a number in brackets: that is how moves count abilities"]);
  const cards = Object.fromEntries(["P1ston", "P3", "Old P2", "Pup (red)", "(2) Pups"].map((name) => [name, { type: "trick" }]));
  expect(problems(mergePatch(ember(), { cards }))).toEqual([]);
});
it.each<[string[], object]>([
  [['gameRules › rule 1: "dies" happens to a card, and a rule of the game stands on none'], { gameRules: [{ when: ["emptyDraw", "dies"], do: [{ draw: 1 }] }] }],
  [['gameRules › rule 1: "pay" needs a card whose player pays; a rule of the game stands on none'], { gameRules: [{ pay: { energy: 1 }, do: [{ draw: 1 }] }] }],
  [['gameRules › rule 1: "always" lasts as long as its card is in play, and a rule of the game stands on none'], { gameRules: [{ always: true, give: { power: 1 }, to: { each: {} } }] }],
  [['gameRules › rule 1: "while" lasts as long as its card is in play, and a rule of the game stands on none'], { gameRules: [{ while: { you: { life: 1 } }, give: { power: 1 }, to: { each: {} } }] }],
  [['cards › Ash Guard › ability 1: nobody is asked for a "target" here; "each" means all cards like this'], { cards: { "Ash Guard": { abilities: [{ always: true, give: { power: 1 }, to: ["this", { target: {} }] }] } } }],
  [['cards › Flare Up › effect 1: "you" is a player, and only cards have numbers and keywords'], { cards: { "Flare Up": { do: [{ give: { power: 1 }, to: "you" }] } } }],
  [['cards › Ash Guard › ability 1: "opponent" is a player, and only cards have numbers and keywords'], { cards: { "Ash Guard": { abilities: [{ always: true, give: { power: 1 }, to: ["this", "opponent"] }] } } }],
  [['keywords › swift: "you" is a player, and only cards have numbers and keywords'], { keywords: { swift: { when: null, limit: null, do: null, while: { you: { life: 1 } }, give: { power: 1 }, to: "you" } } }],
  [['turn › start › effect 2: nobody is asked for a "target" here; "each" means all cards like this'], { turn: [{ phase: "start", do: [{ draw: 1 }, { destroy: { target: {} } }] }, { phase: "main", act: true, combat: "any time" }] }],
  [['gameRules › rule 1 › effect 1: nobody is asked for a "target" here; "each" means all cards like this'], { gameRules: [{ asSoonAs: { each: {} }, do: [{ damage: 1, to: ["you", { target: "any" }] }] }] }],
  [['cards › Ash Guard › ability 1 › effect 1: nobody is asked for a "target" here; "each" means all cards like this'], { cards: { "Ash Guard": { abilities: [{ asSoonAs: { each: {} }, do: [{ ready: { target: {} } }] }] } } }],
  [['keywords › swift › effect 1: nobody is asked for a "target" here; "each" means all cards like this'], { keywords: { swift: { when: null, limit: null, asSoonAs: { each: {} }, do: [{ ready: { target: {} } }] } } }],
  [["cards › Ash Guard › cost: a card is played from the hand, where it can't be tapped"], { cards: { "Ash Guard": { cost: { tap: "this" } } } }],
  [['cards › Coal Hatchling › ability 1 › effect 1: "Fire Dart" can\'t come into play: cards of type "trick" go to the discard pile'], { cards: { "Coal Hatchling": { abilities: [{ when: "dies", do: [{ create: "Fire Dart" }] }] } } }],
  [['cards › Warm Hearth › effect 1: "Warm Hearth" can\'t come into play: cards of type "trick" go to the discard pile'], { cards: { "Warm Hearth": { do: [{ create: "Warm Hearth" }] } } }],
  [['cards › Ash Guard: the keyword "swift" is here twice'], { cards: { "Ash Guard": { keywords: ["swift", "swift"] } } }],
  [['cards › Ash Guard › ability 1: "it" is what an effect dealt with, and this ability has no effects; "this" means the card itself'], { cards: { "Ash Guard": { abilities: [{ always: true, give: { power: 1 }, to: "it" }] } } }],
  [['keywords › swift: "it" is what an effect dealt with, and this ability has no effects; "this" means the card itself'], { keywords: { swift: { when: null, limit: null, do: null, while: { you: { life: 1 } }, give: { power: 1 }, to: ["this", "it"] } } }],
  [[], { gameRules: [{ when: "emptyDraw", do: [{ damage: 1, to: { target: "any" } }] }], cards: { "Ash Guard": { abilities: [{ pay: { tap: "this" }, do: [{ create: "Ember" }] }] } } }],
])("refuses what could never be played: %j", (messages, patch) => {
  expect(problems(mergePatch(ember(), patch))).toEqual(messages);
});
it("takes a list of picks, and says which of them is wrong", () => {
  const dart = (to: unknown) => problems(mergePatch(ember(), { cards: { "Fire Dart": { do: [{ damage: 3, to }] } } }));
  expect(dart(["you", "opponent", { target: "any" }, { each: { type: "fighter", note: "x" } }])).toEqual([]);
  expect(dart(["you", "oponent"])).toEqual(['cards › Fire Dart › effect 1: unknown pick "oponent". Did you mean "opponent"?']);
  expect(dart(["you", { each: { type: "figther" } }])).toEqual(['cards › Fire Dart › effect 1 › to 2 › each: unknown type "figther". Did you mean "fighter"?']);
  expect(dart([])).toEqual(["cards › Fire Dart › effect 1 › to: this list can't be empty"]);
  const cards = z.fromJSONSchema(battleJsonSchemas().cards as any);
  const fits = (to: unknown) => cards.safeParse({ "Fire Dart": { type: "trick", do: [{ damage: 1, to }] } }).success;
  expect([fits(["you", "opponent"]), fits("you"), fits(["you", 3])]).toEqual([true, true, false]);
});
it("warns if nothing keeps a card from attacking again and again", () => {
  const warnings = (combat: object) => checkBattle(mergePatch(ember(), { combat })).warnings.map(issueText);
  const forever = 'combat: a card can attack again and again in one turn; "tapToAttack": true and "ready": true in "who" prevent that';
  for (const combat of [{ tapToAttack: false }, { tapToAttack: null }, { who: { ready: null } }, { who: { ready: false } }]) expect(warnings(combat)).toEqual([forever]);
  expect(warnings({})).toEqual([]);
});
it("warns about a token in a deck", () => {
  const c = checkBattle(mergePatch(ember(), { decks: { "Slow Burn": { cards: { "Fire Dart": null, Ember: 3 } } } }));
  expect([c.problems, c.warnings.map(issueText)]).toEqual([[], ['decks › Slow Burn: "Ember" is a token; tokens don\'t belong in a deck']]);
});
it("explains the words that stand alone, too", () => {
  const alone = BLOCKS.filter((b) => b.group === "pick" && b.alone);
  expect(alone.map((b) => b.word)).toEqual(["this", "it", "you", "opponent"]);
  expect(BLOCKS.every((b) => b.text.length > 0)).toBe(true);
});
it("refuses a card's number where the rules speak of a player and there is no card", () => {
  const low = { you: { life: { atMost: "power" } } }, give = { power: 1 };
  expect(problems(mergePatch(ember(), { loses: [low, { you: { energy: "health" } }] })).sort()).toEqual([
    'loses › condition 1 › you › life: there is no card here that could have a number "power"',
    'loses › condition 2 › you › energy: there is no card here that could have a number "health"',
  ]);
  expect(problems(mergePatch(ember(), { cards: { "Ash Guard": { abilities: [{ while: low, give }] } } }))).toEqual([]);      // this card's
});
