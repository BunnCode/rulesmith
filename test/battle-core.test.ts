import { expect, it } from "vitest";
import { makeRng } from "../src/core/rng.js";
import { checkBattle, issueText } from "../src/games/battle/check.js";
import { createBattle } from "../src/games/battle/engine.js";
import { runScenario, startPosition } from "../src/games/battle/scenario.js";
import { playGame } from "../src/sim/runner.js";
import { cardsIn, ember, expectScenarios, passer, plain, playTexts, statesOf, withoutUnbuilt, withRules } from "./battle-helpers.js";

const game = createBattle(withRules({}));
it("deals 5 and 6 cards, then offers each player one redraw", () => {
  const a = playTexts(game, ["keep"]), b = playTexts(game, ["keep", "redraw"]);
  expect(a.log.filter((t) => /^P\d draws/.test(t)).length).toBe(11);
  expect(a.legal).toEqual(["keep", "redraw"]);
  expect(b.log.filter((t) => t.startsWith("P2 draws")).length).toBe(12);
  expect(b.log.at(-1)).toMatch(/^P1 draws/);                                  // turn 1 has begun
  expect(b.legal).toContain("end turn");
});
it("ends when a deck runs out, or at the turn limit", () => {
  const end = (patch: object) => playGame(createBattle(withRules(patch)), [passer, passer], 1);
  expect(end({})).toMatchObject({ scores: [1, 0], reason: "emptyDraw", turns: 50 });
  expect(end({ maxTurns: 10 })).toMatchObject({ scores: [0.5, 0.5], reason: "turn-limit" });
});
it("gives each player the same draws on a seed, whatever the other does", () => {
  const draws = (second: string) => playTexts(game, ["keep", second, "end turn", "end turn"], 7).log.filter((t) => t.startsWith("P1 draws"));
  expect(draws("redraw")).toEqual(draws("keep"));
});
it("runs scenarios and explains failures", () => {
  expectScenarios(game.rules, [
    { name: "Energy grows", moves: ["end turn", "end turn"], expect: { you: { energy: 2 } } },
    { name: "Energy stops at 8", start: { turn: 17 }, moves: ["end turn", "end turn"], expect: { you: { energy: 8 } } },
  ]);
  expect(runScenario(game, { name: "x", moves: [], expect: { opponent: { life: 16 } } })).toEqual(["opponent life: expected 16, got 20"]);
  expect(runScenario(game, { name: "x", moves: ["attack with Ash Guard"] })).toEqual(['move 1: "attack with Ash Guard" isn\'t legal; legal: end turn']);
});
it("hides what a player can't know, and never changes a state in place", () => {
  const game = createBattle(withoutUnbuilt());
  for (const s of statesOf(game, 2, 120)) for (const p of [0, 1]) {
    const obs = game.observe!(s, p), before = plain(s);
    for (const seed of [1, 2]) expect(plain(game.observe!(game.determinize!(obs, p, makeRng(seed)), p))).toBe(plain(obs));
    if (game.actor(s) !== null) game.applyMove(s, game.legalMoves(s)[0]);
    expect(plain(s)).toBe(before);
  }
});

const pups = ["P1 draws Cinder Pup", "P1 draws Cinder Pup", "P1 draws Cinder Pup", "P1 draws Fire Dart", "P1 draws Fire Dart"];
it("shows the same to a player whichever cards the other holds, and in whatever order they came", () => {
  const seen = (...names: string[]) => plain(game.observe!(playTexts(game, [...pups, ...names.map((n) => `P2 draws ${n}`)]).state, 0));
  const a = ["Ash Guard", "Smoke Screen", "Fire Dart", "Spark Runner", "Ash Guard", "Burn to Ash"];
  expect(seen(...[...a].reverse())).toBe(seen(...a));
  expect(seen("Warm Hearth", "Warm Hearth", "Warm Hearth", "Kiln Keeper", "Fire Dart", "Smoulder Giant")).toBe(seen(...a));
});
it("imagines the other's cards from all that are unseen, and keeps what is known", () => {
  const s = startPosition(game, { you: { hand: ["Fire Dart"] }, opponent: { hand: ["Ash Guard"], deck: ["Fire Dart", "Smoke Screen"], table: ["Cinder Pup"] } });
  const obs = game.observe!(s, 0), hands = new Set<string>();
  for (let seed = 0; seed < 40; seed++) {
    const d = game.determinize!(obs, 0, makeRng(seed));
    hands.add(cardsIn(game, d, 1, "hand").join());
    expect([...cardsIn(game, d, 1, "hand"), ...cardsIn(game, d, 1, "deck")].sort()).toEqual(["Ash Guard", "Fire Dart", "Smoke Screen"]);
    expect([cardsIn(game, d, 0, "hand"), cardsIn(game, d, 0, "deck").length, cardsIn(game, d, 1, "table")]).toEqual([["Fire Dart"], 30, ["Cinder Pup"]]);
  }
  expect([...hands].sort()).toEqual(["Ash Guard", "Fire Dart", "Smoke Screen"]);
});
it("keeps hands in the order of the files", () => {
  const s = playTexts(game, ["P1 draws Fire Dart", "P1 draws Torch Bearer", "P1 draws Cinder Pup", "P1 draws Fire Dart", "P1 draws Spark Runner"]).state;
  expect(cardsIn(game, s, 0, "hand")).toEqual(["Cinder Pup", "Spark Runner", "Torch Bearer", "Fire Dart", "Fire Dart"]);
});

const phases = (battle: object = {}) => createBattle(withRules({ turn: [
  { phase: "start", do: [{ draw: 1 }] }, { phase: "main", act: true }, { phase: "battle", combat: "any time", ...battle }, { phase: "second main", act: true },
] }));
it("names the next phase, and skips a second acting phase if nothing happened since the first", () => {
  const moves = ["keep", "keep", "go to battle", "go to second main"];
  expect(playTexts(phases(), moves.slice(0, 3))).toMatchObject({ legal: ["go to second main"], state: { turn: 1 } });
  expect(playTexts(phases(), moves)).toMatchObject({ legal: ["go to battle"], state: { turn: 2, active: 1 } });
  expect(playTexts(phases({ do: [{ draw: 1 }] }), moves)).toMatchObject({ legal: ["end turn"], state: { turn: 1, active: 0 } });
});
it("refuses two phases with one name, because moves and scenarios go by it", () => {
  const turn = ["main", "end", "main", "main"].map((phase) => ({ phase, act: true, combat: "any time" }));
  expect(checkBattle({ ...ember(), turn }).problems.map(issueText)).toEqual(['turn: 3 phases are called "main"; moves and scenarios go by the name, so each needs its own']);
});
it("stops a turn that never ends, and calls it a draw when both players lose", () => {
  const turn = [{ phase: "start", do: [{ draw: 1000 }, { draw: 1000 }] }, { phase: "main", act: true, combat: "any time" }];
  const endless = createBattle(withRules({ turn, loses: [{ you: { life: { atMost: 0 } } }] }));
  expect(playGame(endless, [passer, passer], 1)).toMatchObject({ scores: [0.5, 0.5], reason: "step-limit", turns: 1 });
  expectScenarios(game.rules, [
    { name: "both", start: { you: { life: 0 }, opponent: { life: -1 } }, moves: [], expect: { winner: "draw", ending: "both-lose" } },
    { name: "one", start: { you: { life: 0 } }, moves: [], expect: { winner: "opponent", ending: "life" } },
    { name: "no cards", start: { opponent: { deck: [] } }, moves: ["end turn"], expect: { winner: "you", ending: "emptyDraw" } },
  ]);
});
it("readies only the cards that the rules say", () => {
  const start = { you: { table: [{ card: "Ash Guard", ready: false }] }, opponent: { table: [{ card: "Ash Guard", ready: false }] } };
  const ready = (you: boolean, opponent: boolean) => ({ cards: { "Ash Guard": { ready: you }, "P2 Ash Guard": { ready: opponent } } });
  expectScenarios(game.rules, [
    { name: "P2's turn", start, moves: ["end turn"], expect: ready(false, true) },
    { name: "P1's turn", start, moves: ["end turn", "end turn"], expect: ready(true, true) },
  ]);
  const old = createBattle(withRules({ turn: [{ phase: "start", do: [{ ready: { each: { of: "you", here: "since your turn began", power: { atLeast: "health" }, note: "x" } }, note: "x" }] }, ...ember().turn.slice(1)] }));
  const table = ["Ash Guard", "Cinder Pup"].map((card) => ({ card, ready: false }));
  expect(runScenario(old, { name: "x", start: { opponent: { table } }, moves: ["end turn"], expect: { cards: { "P2 Ash Guard": { ready: false }, "P2 Cinder Pup": { ready: true } } } })).toEqual([]);
});
it("sets up positions, and says everything that isn't as expected", () => {
  const start = {
    turn: 4, phase: "main",
    you: { life: 7, energy: 3, hand: ["Fire Dart", "Ash Guard"], discard: ["Ember"], deck: ["Cinder Pup"] },
    opponent: { table: ["Ash Guard", { card: "Ash Guard", damage: 2, ready: false, new: true }] },
  };
  const right = {
    you: { life: 7, energy: 3, hand: ["Ash Guard", "Fire Dart"], discard: 1, deck: ["Cinder Pup"], table: [] }, opponent: { life: 20, energy: 0, deck: 30, table: 2 },
    cards: { "P2 Ash Guard": { power: 3, damage: 0, ready: true }, "P2 Ash Guard #2": { damage: 2, ready: false } },
  };
  expect(runScenario(game, { name: "x", start, moves: [], legal: ["end turn"], notLegal: ["pass"], expect: right })).toEqual([]);
  const wrong = {
    you: { hand: ["Fire Dart", "Fire Dart"], discard: 0, table: ["Ember"] }, winner: "you" as const, ending: "life",
    cards: { "Ash Guard": { power: 3 }, "P2 Ash Guard #2": { damage: 3, ready: true } },
  };
  expect(runScenario(game, { name: "x", start, moves: [], legal: ["pass"], notLegal: ["end turn"], expect: wrong })).toEqual([
    'legal: "pass" isn\'t legal; legal: end turn',
    'notLegal: "end turn" is legal',
    "you hand: expected Fire Dart, Fire Dart, got Ash Guard, Fire Dart",
    "you discard: expected 0, got 1",
    "you table: expected Ember, got nothing",
    "Ash Guard: not in play",
    "P2 Ash Guard #2 damage: expected 3, got 2",
    "P2 Ash Guard #2 ready: expected true, got false",
    "winner: expected you, got none yet",
    "ending: expected life, got none yet",
  ]);
  expect(runScenario(game, { name: "x", start: { you: { life: 0 } }, moves: ["end turn"] })).toEqual(['move 1: "end turn" isn\'t legal; the game is over (life)']);
});
it("lets the moves of a scenario decide a draw", () => expectScenarios(game.rules, [
  { name: "drawn", moves: ["end turn", "P2 draws Warm Hearth"], expect: { opponent: { hand: ["Warm Hearth"], deck: 29 } } },
]));

const pup = (more: object) => ({ start: { you: { table: [{ card: "Cinder Pup", ...more }] } } });
it.each<[string, object]>([
  ['scenario: unknown field "expct". Did you mean "expect"?', { expct: {} }],
  ['scenario: unknown field "notLegl". Did you mean "notLegal"?', { notLegl: ["end turn"] }],
  ['scenario: needs "moves"', { moves: undefined }],
  ['start: unknown field "oponent". Did you mean "opponent"?', { start: { oponent: { life: 3 } } }],
  ['start: unknown field "trun". Did you mean "turn"?', { start: { trun: 3 } }],
  ['start: unknown phase "mian". Did you mean "main"?', { start: { phase: "mian" } }],
  ['start › you: unknown field "hnad". Did you mean "hand"?', { start: { you: { hnad: [] } } }],
  ['start › you: unknown card "Fire Drat". Did you mean "Fire Dart"?', { start: { you: { hand: ["Fire Drat"] } } }],
  ["start › you › hand: Invalid input: expected array, received number", { start: { you: { hand: 3 } } }],
  ['start › you › table 1: unknown field "redy". Did you mean "ready"?', pup({ redy: false })],
  ['start › you › table 1: unknown field "counters"', pup({ counters: 1 })],
  ['start › you › table 1: unknown field "faceDown"', pup({ faceDown: true })],
  ['expect: unknown field "oponent". Did you mean "opponent"?', { expect: { oponent: { life: 3 } } }],
  ['expect: unknown field "winer". Did you mean "winner"?', { expect: { winer: "you" } }],
  ['expect › cards › Ash Guard: unknown field "powr". Did you mean "power"?', { expect: { cards: { "Ash Guard": { powr: 0 } } } }],
])("a scenario reports its own mistake: %s", (message, scenario) => {
  expect(runScenario(game, { name: "x", moves: [], ...scenario } as any)).toEqual([message]);
});
it("starts only in a phase where the player can act or attack", () => {
  expect(runScenario(game, { name: "x", start: { phase: "start" }, moves: [] })).toEqual(['start: a scenario can\'t start in phase "start", because nobody can act or attack there']);
  expect(runScenario(phases(), { name: "x", start: { phase: "second main" }, moves: [], legal: ["end turn"] })).toEqual([]);
  expect(runScenario(phases(), { name: "x", start: { phase: "battle" }, moves: [], legal: ["go to second main"] })).toEqual([]);
});
it("says which move reached something that can't be played yet", () => {
  const stronger = createBattle(withRules({ turn: [{ phase: "start", do: [{ draw: 1 }, { give: { power: 1 }, to: { each: {} } }] }, ...ember().turn.slice(1)] }));
  expect(runScenario(stronger, { name: "x", moves: ["end turn", "end turn"] })).toEqual(['move 1 ("end turn"): battle: the engine can\'t play "give" yet']);
});
it("refuses cards in play whose abilities would do nothing", () => {                // until they are built
  const table = (card: string) => runScenario(game, { name: "x", start: { you: { table: ["Cinder Pup", card] } }, moves: [] });
  expect(table("Torch Bearer")).toEqual(['start: battle: the engine can\'t play "always" yet']);
  expect(table("Pack Howler")).toEqual(['start: battle: the engine can\'t play "while" yet']);
  for (const card of ["Ash Guard", "Spark Runner", "Kiln Keeper"]) expect(table(card)).toEqual([]);
});
