import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { AnyGame } from "../src/core/game.js";
import { BLOCKS } from "../src/games/battle/blocks/block.js";
import { EXAMPLE_RULES, exampleGame } from "../src/games/battle/blocks/example.js";
import { article } from "../src/games/battle/blocks/words.js";
import { checkBattle } from "../src/games/battle/check.js";
import { blocksPage, readCard } from "../src/games/battle/english.js";
import type { FileText } from "../src/games/battle/files.js";
import { wordsOf } from "../src/games/battle/format.js";
import { inspect } from "../src/games/battle/inspect.js";
import { runScenario } from "../src/games/battle/scenario.js";
import { FAMILIES, resolveRules } from "../src/games/registry.js";
import { readFolder } from "../src/node/rulesets.js";
import { soak } from "../src/sim/soak.js";

const words = wordsOf(EXAMPLE_RULES);
it.each(BLOCKS)("$group $word", (b) => {
  expect(b.examples.length).toBeGreaterThan(0);
  for (const e of b.examples) {
    const game = exampleGame(e);
    // A card says some words through a keyword of the game.
    expect(JSON.stringify([e.card, ...Object.entries(words.keywords).filter(([k]) => JSON.stringify(e.card).includes(`"${k}"`))])).toContain(b.own ? words[b.own][0] : b.word);
    expect(readCard(game.rules, "Example")).toContain(e.reads);
    for (const s of e.scenarios) expect(runScenario(game, s), s.name).toEqual([]);
  }
});
it("shows with every example what it does, in a game without mistakes", () => {
  for (const { word, examples } of BLOCKS) for (const { scenarios } of examples) {
    expect(scenarios.length, word).toBeGreaterThan(0);
    for (const s of scenarios) expect(s.expect ?? s.legal ?? s.notLegal, s.name).toBeDefined();
  }
  expect(checkBattle(EXAMPLE_RULES)).toMatchObject({ problems: [], warnings: [] });
  expect(() => exampleGame({ card: { type: "figur" }, reads: "", scenarios: [] })).toThrow('cards › Example: unknown type "figur". Did you mean "figure"?');
});
it("keeps the help page current (npm run blocks)", () => expect(readFileSync("docs/battle-blocks.md", "utf8").replace(/\r\n/g, "\n")).toBe(blocksPage()));
it("explains every block, every field beside it and every example on the help page", () => {
  const page = blocksPage();
  for (const b of BLOCKS) {
    const several = BLOCKS.filter(({ word }) => word === b.word).length > 1;
    expect(page).toContain(`### ${b.own ? b.word : `\`${b.word}\``}${several ? `, as ${article(b.group)}` : ""}\n\n${b.text}`);
    for (const [name, field] of Object.entries(b.fields?.(words) ?? {})) expect(field.description, `${b.word}, ${name}`).toBeTruthy();
    for (const e of b.examples) expect(page).toContain(`> ${readCard(exampleGame(e).rules, "Example")}\n`);
  }
  const headings = page.match(/^### .*/gm)!;
  expect(new Set(headings).size).toBe(headings.length);
  expect(page).toContain('- `limit` (can be left out; `"firstEachTurn"`): ');
});

describe("npm run check", () => {
  const files = readFolder("rulesets/battle/ember-arena"), quick = { games: 2, cards: false };
  /** The folder with some files added or replaced. */
  const having = (...more: [path: string, text: string][]): FileText[] => {
    const added = more.map(([path, text]) => ({ path, text }));
    return [...files.filter((f) => !added.some((a) => a.path === f.path)), ...added].sort((a, b) => (a.path < b.path ? -1 : 1));
  };
  const scenario = (more: object) => JSON.stringify({ name: "Mine", moves: [], ...more });

  it("warns if turns never end, and says what may cause it", () => {
    const rules = files.find((f) => f.path === "rules.json")!.text.replace(/"gameRules": \[[^]*?\n  \]/, '"gameRules": [{ "asSoonAs": { "each": { "type": "fighter" } }, "do": [{ "ready": "it" }, { "gainLife": 1 }] }]');
    const { lines } = inspect(having(["rules.json", rules]), { games: 10, cards: false }), at = lines.findIndex((l) => l.startsWith("Random games: "));
    const n = Number(/step-limit (\d+)/.exec(lines[at])![1]);
    expect(lines[at + 1]).toBe(`Warning: ${n} of 10 random games got stuck, in a turn that never ended or with more than 100 cards and abilities waiting to happen, so they were stopped as draws (step-limit). `
      + 'Either an ability can be used again and again (a "pay" that costs nothing), or a rule or ability keeps setting itself off (an "asSoonAs" that is still true after its effects, or a "when" whose effects make it happen again).');
    expect(inspect(files, { games: 10, cards: false }).lines.join()).not.toContain("Warning");
  });

  it("checks a whole game", () => {
    const { ok, lines } = inspect(readFolder("rulesets/battle/ember-arena"), { games: 20, cards: false });
    expect(ok, lines.join("\n")).toBe(true);
    expect(lines.slice(0, 3)).toEqual(["Ember Arena: 15 cards, 2 decks", "No problems, no warnings.", "Scenarios: 16 of 16 pass."]);
    expect(lines[3]).toMatch(/^Random games: 20 of 20 finished and replayed the same \(.+\); \d+ steps a game, [\d.]+ µs a step\.$/);
  });
  it("reads every card out if asked to", () => {
    const { lines } = inspect(files, { games: 0, cards: true });
    expect(lines).toHaveLength(3 + 15);
    expect(lines).toContain("Ash Guard. Fighter, cost 4, 3/6.");
  });
  it("names the file and the scenario that has a mistake, and runs the others", () => {
    const { ok, lines } = inspect(having(["scenarios/mine.json", `[${scenario({ expct: {} })}, ${scenario({ start: { you: { hand: ["Fire Drat"] } } })}]`]), quick);
    expect(ok).toBe(false);
    expect(lines.slice(1, 5)).toEqual([
      "2 problems, no warnings:",
      '  scenarios/mine.json › scenario 1 "Mine": unknown field "expct". Did you mean "expect"?',
      '  scenarios/mine.json › scenario 2 "Mine" › start › you: unknown card "Fire Drat". Did you mean "Fire Dart"?',
      "Scenarios: 16 of 18 pass.",
    ]);
    expect(lines[5]).toMatch(/^Random games: 2 of 2 /);
  });
  it("says what a failed scenario expected", () => {
    const { ok, lines } = inspect(having(["scenarios/mine.json", scenario({ expect: { you: { life: 3 } } })]), quick);
    expect(ok).toBe(false);
    expect(lines.slice(1, 4)).toEqual(["No problems, no warnings.", "Scenarios: 16 of 17 pass.", '  scenarios/mine.json › "Mine": you life: expected 3, got 20']);
  });
  it("still checks every other file if one can't be read", () => {
    const mine = scenario({ expct: {}, start: { you: { hand: ["Fire Dart"], deck: ["Embr"] } } });
    const broken = having(["cards/tricks.json", "{"], ["scenarios/mine.json", mine], ["scenarios/swift.json", "["]);
    const { ok, lines } = inspect(broken, quick);
    expect(ok).toBe(false);
    expect(lines.slice(1)).toEqual([
      "3 problems, no warnings:",
      '  cards/tricks.json, line 1: the file ends too early: a "}" is missing',
      '  scenarios/swift.json, line 1: the file ends too early: a "]" is missing',
      '  scenarios/mine.json › "Mine": unknown field "expct". Did you mean "expect"?',
      "The scenarios and random games can't run before the problems are solved.",
    ]);
    // Only the scenario file: the game itself is fine, so everything else runs.
    const rest = inspect(having(["scenarios/swift.json", "["], ["scenarios/mine.json", mine]), quick).lines;
    expect(rest.filter((l) => l.startsWith("  "))).toHaveLength(3);
    expect(rest).toContainEqual(expect.stringContaining('unknown card "Embr". Did you mean "Ember"?'));
    expect(rest.at(-1)).toMatch(/^Random games: 2 of 2 /);
  });
  it("doesn't blame scenarios for words that the rules file should define", () => {
    const { lines } = inspect(files.filter((f) => f.path !== "rules.json"), quick);
    expect(lines).toEqual([
      "A game without a name: 15 cards, 2 decks", "1 problem, no warnings:", "  rules.json: this file is missing",
      "The scenarios and random games can't run before the problems are solved.",
    ]);
  });
  it("passes a game that only has warnings", () => {
    const deck = JSON.stringify({ name: "Tiny", cards: { "Fire Dart": 3 } });
    const { ok, lines } = inspect(having(["decks/tiny.json", deck]), quick);
    expect(ok).toBe(true);
    expect(lines.slice(1, 3)).toEqual(["No problems, 1 warning:", "  decks/tiny.json: 3 cards; your deck rules say 30"]);
  });
});

describe("random games", () => {
  /** Count to three, with two moves to choose from; the options break it. */
  const counting = (broken: Partial<AnyGame> = {}): AnyGame => ({
    family: "test", name: "counting", numPlayers: 1, maxPlies: 5, initialState: () => 0,
    actor: (s) => (s >= 3 ? null : 0), legalMoves: () => ["a", "b"], applyMove: (s) => s + 1, moveToString: (_, m) => m,
    outcome: (s) => (s >= 3 ? { scores: [1], reason: "three" } : null), ...broken,
  });
  const of = (broken?: Partial<AnyGame>) => soak(counting(broken), { games: 2, seed: 7 });

  it("counts games, steps and endings", () => {
    expect(of()).toEqual({ games: 2, steps: 6, ms: expect.any(Number), reasons: { three: 2 }, problems: [] });
  });
  it("finds games that break, never end, or can't be replayed", () => {
    const twice = (text: string) => [`seed 7: ${text}`, `seed 8: ${text}`];
    expect(of({ applyMove: (s) => { if (s === 1) throw new Error("boom"); return s + 1; } }).problems).toEqual(twice("step 2: boom"));
    expect(of({ applyMove: (s) => s }).problems).toEqual(twice("no ending after 5 steps"));
    expect(of({ outcome: () => null }).problems).toEqual(twice("nobody can act after 3 steps, but the game has no outcome"));
    expect(of({ moveToString: () => "a" }).problems).toEqual(twice('step 1: two moves are called "a"'));
    let starts = 0;                                                            // every second start is a replay's
    for (const problem of of({ initialState: () => starts++ % 2 }).problems) expect(problem).toMatch(/^seed [78]: replay: ply 3 \([ab]\): the game was already over$/);
    const other = of({ initialState: () => (starts++ % 2) / 2, outcome: (s) => (s >= 3 ? { scores: [1], reason: `at ${s}` } : null) });
    expect(other.problems).toEqual(twice('the replay ends with {"scores":[1],"reason":"at 3.5"}, not with {"scores":[1],"reason":"at 3"}'));
  });
  it("plays the same games on the same seed, in every family", () => {
    for (const { id, create, presets } of Object.values(FAMILIES)) {
      const game = create(resolveRules(id, Object.keys(presets)[0])), once = soak(game, { games: 2, seed: 3 });
      expect(once.problems, game.name).toEqual([]);
      expect(soak(game, { games: 2, seed: 3 })).toEqual({ ...once, ms: expect.any(Number) });
    }
  });
});
