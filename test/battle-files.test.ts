import { expect, it } from "vitest";
import { checkBattle, issueText } from "../src/games/battle/check.js";
import { layOut, mergeFiles, parseText, type FileText } from "../src/games/battle/files.js";
import { readFolder } from "../src/node/rulesets.js";

const EMBER = "rulesets/battle/ember-arena";
it.each([
  ['{\n  "A": 1,\n}', 2, 'a comma too many before "}"'],
  ['{\n  "A": 1\n  "B": 2\n}', 3, 'a comma is missing before "B"'],
  ["{ 'A': 1 }", 1, 'use double quotes (") around names and text'],
  ['{\n  // hot\n  "A": 1\n}', 2, 'JSON has no comments; put it in a "note" field'],
  ['{\n  "A": 1', 2, 'the file ends too early: a "}" is missing'],
  ['{\n  "A": 1,\n  "A": 2\n}', 3, '"A" is here twice'],
])("explains %j", (text, line, problem) => expect(parseText(text)).toEqual({ line, problem }));
it("reads a file that starts with a byte-order mark", () => expect(parseText('\uFEFF{ "A": 1 }')).toEqual({ value: { A: 1 } }));
it("reports every file's mistakes, but nothing that only follows from an unreadable file", () => {
  const broken = '{\n  "Smoke Screen": {\n    "type": "trick", "cost": { "energy": 1 }, "defence": 3\n    "do": [{ "draw": 1 }]\n  }\n}\n';
  const m = mergeFiles(readFolder(EMBER).map((f) =>
    f.path === "cards/tricks.json" ? { ...f, text: broken } : { ...f, text: f.text.replace('"when": "hits"', '"when": "hit"') }));
  expect([...m.problems, ...checkBattle(m.rules, m.origin).problems].map(issueText)).toEqual([
    'cards/tricks.json, line 4: a comma is missing before "do"',
    'cards/fighters.json › Spark Runner › ability 1: unknown event "hit". Did you mean "hits"?',
  ]);
});
it("finds a card that two files define", () => {
  const more = { path: "cards/more.json", text: '{ "Spark Runner": { "type": "fighter" } }' };
  expect(mergeFiles([...readFolder(EMBER), more]).problems.map(issueText)).toEqual(['cards/more.json: "Spark Runner" is already in cards/fighters.json']);
});
it("writes every file as it is in the repo", () => {
  for (const f of readFolder(EMBER)) expect(layOut(f.path, JSON.parse(f.text)), f.path).toBe(f.text);
});

it.each([
  ['[1 2]', 1, "a comma is missing before 2"],
  ['[\n  1,\n]', 2, 'a comma too many before "]"'],
  ['{ "A": [1', 1, 'the file ends too early: a "]" is missing'],
  ["{ A: 1 }", 1, 'use double quotes (") around names and text'],
  ['{\n  "A": 01\n}', 2, "this isn't valid JSON"],
  ['{ "A": 1 }\n}', 2, "this isn't valid JSON"],
  ["", 1, "this isn't valid JSON"],
])("also explains %j", (text, line, problem) => expect(parseText(text)).toEqual({ line, problem }));

/** Ember Arena with some files replaced, added or (null) removed: everything that is wrong with it. */
function problems(change: Record<string, string | null>): string[] {
  const files = new Map(readFolder(EMBER).map((f) => [f.path, f.text]));
  for (const [path, text] of Object.entries(change)) text === null ? files.delete(path) : files.set(path, text);
  const m = mergeFiles([...files].map(([path, text]): FileText => ({ path, text })));
  return [...m.problems, ...checkBattle(m.rules, m.origin).problems].map(issueText);
}
it.each<[string, Record<string, string | null>, string[]]>([
  ["a missing rules.json", { "rules.json": null }, ["rules.json: this file is missing"]],
  ["an unreadable rules.json", { "rules.json": "{" }, ['rules.json, line 1: the file ends too early: a "}" is missing']],
  ["a deck without a name", { "decks/slow-burn.json": '{ "cards": {} }' }, ['decks/slow-burn.json: this deck needs a "name"']],
  ["a deck defined twice", { "decks/more.json": '{ "name": "Slow Burn", "cards": {} }' }, ['decks/more.json: "Slow Burn" is already in decks/slow-burn.json']],
  ["a file that holds no object", { "cards/more.json": "[]" }, ["cards/more.json: this file must hold { … }"]],
  ["a card called note", { "cards/more.json": '{ "note": { "type": "trick" } }' }, ['cards/more.json: "note" is for text, so it can\'t name a card']],
])("says one thing about %s", (_, change, expected) => expect(problems(change)).toEqual(expected));

it("never takes a file's $schema or note for a card or a deck", () => {
  const top = '"$schema": "x", "note": "y"';
  const own = /\n  "\$schema": .*,/;                                        // the file's own line makes way
  const files = readFolder(EMBER).map((f) => (f.path === "rules.json" || f.path.startsWith("scenarios/") ? f : { ...f, text: f.text.replace(own, "").replace("{", `{ ${top},`) }));
  const m = mergeFiles(files), plain = mergeFiles(readFolder(EMBER));
  expect(m.problems).toEqual([]);
  expect(Object.keys(m.rules.cards)).toEqual(Object.keys(plain.rules.cards));
  expect(Object.keys(m.rules.decks)).toEqual(["Quick Sparks", "Slow Burn"]);
  expect(m.rules.decks["Slow Burn"]).toEqual({ ...plain.rules.decks["Slow Burn"], note: "y" });
  expect(checkBattle(m.rules, m.origin).problems).toEqual([]);
});
it("gives each scenario the file it is in", () => {
  const { scenarios } = mergeFiles(readFolder(EMBER));
  expect([scenarios.length, scenarios.at(-1)!.file]).toEqual([16, "scenarios/swift.json"]);
});
it("names every file that uses an unknown word", () => {
  const scry = (name: string) => `"${name}": { "type": "trick", "do": [{ "scry": 2 }] }`;
  expect(problems({ "cards/more.json": `{ ${scry("A")}, ${scry("B")} }`, "cards/other.json": `{ ${scry("C")} }` })).toEqual([
    'cards/more.json › A › effect 1: unknown effect "scry" (2 places use it)',
    'cards/other.json › C › effect 1: unknown effect "scry"',
  ]);
});
it("names the file in which a card or a deck has an empty name, or one with spaces around it", () => {
  const files = { "cards/more.json": '{ "": { "type": "trick" }, "Dart ": { "type": "trick" } }', "decks/more.json": '{ "name": "Slow ", "cards": {} }' };
  expect(problems(files)).toEqual([
    "cards/more.json: a card's name can't be empty",
    'cards/more.json › Dart: a card\'s name can\'t start or end with a space, as "Dart " does',
    'decks/more.json: a deck\'s name can\'t start or end with a space, as "Slow " does',
  ]);
});
it("keeps $schema and note where they stand when it lays a file out", () => {
  const cards = '{\n  "$schema": "x",\n  "note": "y",\n  "Dart": {\n    "type": "trick"\n  }\n}\n';
  expect(layOut("cards/a.json", JSON.parse(cards))).toBe(cards);
});
it("keeps a line to 120 columns with its comma, and the same without one", () => {
  const moves = (n: number, last: boolean) => {
    const list = ["x".repeat(n)];
    return layOut("scenarios/a.json", last ? { name: "y", moves: list } : { moves: list, name: "y" }).split("\n")[last ? 2 : 1];
  };
  expect([moves(104, false).length, moves(104, true).length]).toEqual([120, 119]);
  expect([moves(105, false), moves(105, true)]).toEqual(['  "moves": [', '  "moves": [']);
});

const rulesWith = (patch: string) => readFolder(EMBER).find((f) => f.path === "rules.json")!.text.replace("{", `{ ${patch},`);
it.each(["cards", "decks"].flatMap((section) => ["[]", '"x"', "5", "null"].map((value) => [section, value])))(
  'reports "%s": %s in rules.json, once', (section, value) => {
    const change = { "rules.json": rulesWith(`"${section}": ${value}`) };
    expect(problems(change)).toEqual([`rules.json › ${section}: this must hold { … }`]);
  });
it("says nothing about words that only an unreadable section of rules.json may define, and gives no battle", () => {
  const cards = { "rules.json": rulesWith('"cards": []'), "cards/tricks.json": null };      // the decks use its cards
  expect(problems(cards)).toEqual(["rules.json › cards: this must hold { … }"]);
  const decks = { "rules.json": rulesWith('"decks": []'), "decks/slow-burn.json": null };   // the seats name it
  expect(problems(decks)).toEqual(["rules.json › decks: this must hold { … }"]);
  const m = mergeFiles(readFolder(EMBER).map((f) => (f.path === "rules.json" ? { ...f, text: rulesWith('"cards": []') } : f)));
  expect(checkBattle(m.rules, m.origin).battle).toBeNull();
});
it.each(["[", '{ "a": '])("never throws, however deep %j is nested", (opening) => {
  expect(parseText(`\n${opening.repeat(100_000)}`)).toEqual({ line: 2, problem: "this isn't valid JSON" });
});
it("reads a very long text", () => {
  expect(parseText(`{ "A": "${"x\\n".repeat(5_000_000)}" }`)).toHaveProperty("value");
});
it.each<[string, Record<string, string>, string[]]>([
  ["a card", { "cards/more.json": '{ "__proto__": { "type": "nothing" } }' }, ['cards/more.json › __proto__: a card\'s name can\'t be "__proto__"']],
  ["a deck", { "decks/more.json": '{ "name": "__proto__", "cards": { "Nothing": 1 } }' }, ['decks/more.json: a deck\'s name can\'t be "__proto__"']],
  ["a card in a deck", { "decks/more.json": '{ "name": "More", "cards": { "__proto__": 1 } }' }, ['decks/more.json: unknown card "__proto__"']],
])("refuses the name __proto__ for %s", (_, change, expected) => expect(problems(change)).toEqual(expected));
