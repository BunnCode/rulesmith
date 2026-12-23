import { describe, expect, it } from "vitest";
import { sampleChance, type ZonesView } from "../src/core/game.js";
import { makeRng, pick } from "../src/core/rng.js";
import { mergePatch } from "../src/experiments/experiment.js";
import { checkBattle, issueText } from "../src/games/battle/check.js";
import { createBattle, type BattleGame } from "../src/games/battle/engine.js";
import { startPosition } from "../src/games/battle/scenario.js";
import type { BState } from "../src/games/battle/state.js";
import { ember, expectScenarios, move, plain, playTexts, statesOf, withRules } from "./battle-helpers.js";
import { checkClicks, checkNoLeak, checkTexts } from "./conformance.js";

/** What a player may do or refuse, cards that answer cards, copies, and the ways to play a card. */

const trick = <T extends object>(more: T) => ({ type: "trick", cost: {}, defence: 1, ...more });
const fighter = (more: object) => ({ type: "fighter", cost: {}, power: 1, health: 2, ...more });
const EXTRA = { extra: { takes: "cost", alsoPay: "$cost", optional: true } };
const BASE = { zones: { exile: { label: "Exile", seenBy: "everyone" } }, keywords: EXTRA };
interface Case { start: object; moves: string[]; legal?: string[]; notLegal?: string[]; expect?: object }
/** Ember Arena with a card "Mine", and these scenarios. */
const act = (card: object, scenario: Case, more: object = {}) =>
  expectScenarios(withRules(mergePatch(mergePatch(BASE, { cards: { Mine: card } }), more) as object), [{ name: "x", ...scenario } as any]);
const game = (cards: object, more: object = {}) => createBattle(withRules(mergePatch(mergePatch(BASE, { responses: false, cards }), more) as object));
const HAND = (more: object = {}) => ({ choose: { of: "you", zone: "hand", ...more } });

describe("an offer", () => {
  const start = { you: { energy: 1, hand: ["Mine", "Fire Dart"] } };
  it("asks yes or no, and for a card if the first effect chooses one", () => {
    const heal = trick({ do: [{ may: [{ gainLife: 2 }], then: [{ gainLife: 3 }], else: [{ gainLife: 1 }] }, { gainLife: 10 }] });
    act(heal, { start, moves: ["play Mine"], legal: ["yes", "no"], notLegal: ["end turn", "play Fire Dart > P2"] });
    act(heal, { start, moves: ["play Mine", "yes"], expect: { you: { life: 35 } } });
    act(heal, { start, moves: ["play Mine", "no"], expect: { you: { life: 31 } } });
    const drop = trick({ do: [{ may: [{ discard: 1 }], then: [{ gainLife: 3 }], else: [{ gainLife: 1 }] }] });
    act(drop, { start, moves: ["play Mine"], legal: ["discard Fire Dart", "no"], notLegal: ["yes", "done"] });
    act(drop, { start, moves: ["play Mine", "discard Fire Dart"], expect: { you: { life: 23, hand: 0 } } });
    act(drop, { start, moves: ["play Mine", "no"], expect: { you: { life: 21, hand: ["Fire Dart"] } } });
  });
  it("can't be refused halfway, and up to so many cards end with done", () => {
    const two = trick({ do: [{ may: [{ discard: 2 }], then: [{ gainLife: 3 }] }] }), some = trick({ do: [{ may: [{ discard: { upTo: 2 } }], then: [{ gainLife: 3 }] }] });
    const start = { you: { hand: ["Mine", "Fire Dart", "Flare Up"] } };
    act(two, { start, moves: ["play Mine", "discard Flare Up"], legal: ["discard Fire Dart"], notLegal: ["no", "done"] });
    act(some, { start, moves: ["play Mine", "discard Flare Up"], legal: ["done"], notLegal: ["no"] });
    act(some, { start, moves: ["play Mine", "discard Flare Up", "done"], expect: { you: { life: 23, hand: ["Fire Dart"] } } });
  });
  it.each<[string, object, object]>([
    ["pay", { pay: { energy: 2 } }, {}], ["pay with cards", { pay: { discard: 2 } }, {}], ["pay with what isn't there", { pay: { sacrifice: { choose: {} } } }, {}],
    ["find enough cards", { discard: 2 }, {}], ["find a card", { destroy: { choose: {} } }, {}], ["do anything to those meant", { tap: { each: { of: "you" } } }, {}],
  ])("counts as refused if they can't %s: nobody is asked", (_, first) =>
    act(trick({ do: [{ may: [first], then: [{ gainLife: 5 }], else: [{ gainLife: 1 }] }] }), { start, moves: ["play Mine"], legal: ["end turn"], expect: { you: { life: 21, hand: ["Fire Dart"] } } }));
  it("can stand within another, and in what happens after one", () => {
    const nested = trick({ do: [{ may: [{ may: [{ gainLife: 1 }], then: [{ gainLife: 2 }] }], then: [{ may: [{ gainLife: 10 }], else: [{ gainLife: 4 }] }] }] });
    const start = { you: { hand: ["Mine"] } };
    act(nested, { start, moves: ["play Mine", "yes", "no", "no"], expect: { you: { life: 24 } } });
    act(nested, { start, moves: ["play Mine", "yes", "yes", "yes"], expect: { you: { life: 33 } } });
    act(nested, { start, moves: ["play Mine", "no"], legal: ["end turn"], expect: { you: { life: 20 } } });
  });
  it("to another player is theirs, and what they don't do is the first player's again", () => {
    const toll = trick({ do: [{ destroy: { target: { of: "opponent" } } }, { may: [{ discard: 1 }], who: { controllerOf: "it" }, then: [{ draw: 1 }], else: [{ gainLife: 5 }] }, { gainLife: 1 }] });
    const start = { you: { hand: ["Mine", "Fire Dart"] }, opponent: { hand: ["Flare Up"], table: ["Ash Guard"] } };
    act(toll, { start, moves: ["play Mine > P2 Ash Guard", "discard Flare Up"], expect: { you: { life: 21, hand: ["Fire Dart"] }, opponent: { life: 20, hand: 1 } } });
    act(toll, { start, moves: ["play Mine > P2 Ash Guard", "no"], expect: { you: { life: 26 }, opponent: { life: 20, hand: ["Flare Up"] } } });
  });
  it("asks nobody if there is no card whose player is meant", () =>
    act(trick({ do: [{ may: [{ gainLife: 2 }], who: { controllerOf: { choose: {} } }, else: [{ gainLife: 1 }] }] }), { start: { you: { hand: ["Mine"] } }, moves: ["play Mine"], legal: ["end turn"], expect: { you: { life: 21 }, opponent: { life: 20 } } }));
  it("can be a cost with several parts", () => {
    const card = trick({ do: [{ may: [{ pay: [{ energy: 1 }, { discard: 1 }] }], then: [{ gainLife: 5 }] }] });
    act(card, { start, moves: ["play Mine"], legal: ["discard Fire Dart", "no"], notLegal: ["yes"] });
    act(card, { start, moves: ["play Mine", "discard Fire Dart"], expect: { you: { energy: 0, hand: 0, life: 25 } } });
    act(card, { start: { you: { hand: ["Mine", "Fire Dart"] } }, moves: ["play Mine"], legal: ["end turn"] });
  });
});

describe("what the other player learns from an offer", () => {
  const secret = trick({ do: [{ may: [{ move: HAND({ type: "fighter" }), to: "exile" }], then: [{ gainLife: 1 }] }] });
  const at = (g: BattleGame, start: object, ...moves: string[]): BState => playTexts(g, moves, 1, startPosition(g, start)).state;
  const both = (other: string) => ({ you: { hand: ["Mine", other], deck: ["Cinder Pup", "Fire Dart"].filter((name) => name !== other) } });

  it("isn't whether there was a card to choose", () => {
    const g = game({ Mine: secret }), refused = at(g, both("Cinder Pup"), "play Mine", "no"), never = at(g, both("Fire Dart"), "play Mine");
    expect(plain(g.observe!(refused, 1))).toBe(plain(g.observe!(never, 1)));
    const asked = at(g, both("Cinder Pup"), "play Mine");
    expect([0, 1].map((p) => g.logText!(asked, move(g, asked, "no"), p))).toEqual(["no", ""]);
  });
  it("is what was refused, if everybody saw the offer", () => {
    const g = game({ Mine: trick({ do: [{ may: [{ discard: 1 }], then: [{ gainLife: 1 }] }] }) }), asked = at(g, both("Cinder Pup"), "play Mine");
    expect(g.logText!(asked, move(g, asked, "no"), 1)).toBe("no");
    expect(g.applyMove(asked, move(g, asked, "no")).steps).toBeGreaterThan(asked.steps);
  });
  it("doesn't hang on who was asked", () => {
    // P1's card asks P2, who then answers with a hand of their own.
    const g = game({ Mine: trick({ do: [{ destroy: { target: { of: "opponent" } } }, { may: [{ move: HAND({ type: "fighter" }), to: "exile" }], who: { controllerOf: "it" }, else: [{ damage: 1, to: "opponent" }] }] }) });
    const start = (other: string) => ({ you: { hand: ["Mine"] }, opponent: { table: ["Ash Guard"], hand: [other], deck: ["Cinder Pup", "Fire Dart"].filter((name) => name !== other) } });
    const refused = at(g, start("Cinder Pup"), "play Mine > P2 Ash Guard", "no"), never = at(g, start("Fire Dart"), "play Mine > P2 Ash Guard");
    expect(refused.sides[1].life).toBe(19);
    expect(plain(g.observe!(refused, 0))).toBe(plain(g.observe!(never, 0)));
  });
  it("shows on the board to both, but not which cards could be chosen", () => {
    const g = game({ Mine: secret }), asked = at(g, both("Cinder Pup"), "play Mine");
    const view = (p?: 0 | 1) => plain((g.view!(asked, undefined, p) as ZonesView));
    expect(view(1)).not.toContain("Cinder Pup");
    expect(view(0)).toContain("Cinder Pup");
  });
});

describe("cards that answer cards", () => {
  const CARDS = {
    Not: trick({ do: [{ cancel: { target: { zone: "stack" } } }] }),
    Toll: trick({ do: [{ may: [{ pay: { energy: 1 } }], who: { controllerOf: { target: { zone: "stack" } } }, else: [{ cancel: "it" }] }] }),
    Heal: trick({ do: [{ gainLife: 5 }] }),
    Echo: trick({ do: [{ gainLife: 1 }, { may: [{ pay: { energy: 1 } }], then: [{ copy: "this", newTargets: true }] }] }),
    Bolt: trick({ do: [{ damage: 1, to: { target: {} } }, { may: [{ pay: { energy: 1 } }], then: [{ copy: "this", newTargets: true }] }] }),
    Same: trick({ do: [{ damage: 1, to: { target: {} } }, { may: [{ pay: { energy: 1 } }], then: [{ copy: "this" }] }] }),
  };
  const run = (scenario: Case) => expectScenarios(withRules(mergePatch(BASE, { cards: CARDS }) as object), [{ name: "x", ...scenario } as any]);

  it("stop a card, and stop each other", () => {
    const start = { you: { hand: ["Heal", "Not"] }, opponent: { hand: ["Not"] } }, moves = ["play Heal", "play Not > P1 Heal"];
    run({ start, moves: [...moves, "pass"], expect: { you: { life: 20, discard: ["Heal"], hand: ["Not"] }, opponent: { discard: ["Not"] } } });
    run({ start, moves: [...moves, "play Not > P2 Not"], expect: { you: { life: 25, hand: 0, discard: 2 }, opponent: { discard: ["Not"] } } });
  });
  it("do nothing if what they answer is gone", () =>
    run({ start: { you: { hand: ["Heal"] }, opponent: { hand: ["Not", "Not"] } }, moves: ["play Heal", "play Not > P1 Heal", "play Not > P1 Heal"], expect: { you: { life: 20, discard: ["Heal"] }, opponent: { discard: ["Not", "Not"] } } }));
  it("make an offer to who plays the card", () => {
    const start = { you: { energy: 1, hand: ["Heal"] }, opponent: { energy: 1, hand: ["Toll"] } }, moves = ["play Heal", "play Toll > P1 Heal"];
    run({ start, moves: [...moves, "yes"], expect: { you: { energy: 0, life: 25 }, opponent: { energy: 1 } } });
    run({ start, moves: [...moves, "no"], expect: { you: { energy: 1, life: 20, discard: ["Heal"] } } });
    run({ start: { ...start, you: { hand: ["Heal"] } }, moves, legal: ["end turn"], expect: { you: { life: 20 } } });      // they can't pay
  });
  it("copy themselves, copies too, and a copy is nowhere afterwards", () => {
    const start = { you: { energy: 2, hand: ["Echo"] } };
    run({ start, moves: ["play Echo", "yes", "yes"], expect: { you: { energy: 0, life: 23, discard: ["Echo"], hand: 0, table: 0, exile: 0 } } });
    run({ start, moves: ["play Echo", "yes", "no"], expect: { you: { energy: 1, life: 22, discard: ["Echo"] } } });
  });
  it("take new targets, or keep those of the first", () => {
    const start = { you: { energy: 1, hand: ["Bolt"], table: ["Ash Guard"] }, opponent: { table: ["Ash Guard"] } };
    run({ start, moves: ["play Bolt > P2 Ash Guard", "yes", "choose Ash Guard"], expect: { cards: { "Ash Guard": { damage: 1 }, "P2 Ash Guard": { damage: 1 } } } });
    run({ start: { ...start, you: { ...start.you, hand: ["Same"] } }, moves: ["play Same > P2 Ash Guard", "yes"], expect: { cards: { "Ash Guard": { damage: 0 }, "P2 Ash Guard": { damage: 2 } } } });
  });
  it("can stop a copy, which then isn't in the discard pile", () =>
    run({ start: { you: { energy: 1, hand: ["Echo"] }, opponent: { hand: ["Not"] } }, moves: ["play Echo", "pass", "yes", "play Not > P1 Echo #2"], expect: { you: { life: 21, discard: ["Echo"] }, opponent: { discard: ["Not"] } } }));
});

describe("the ways to play a card", () => {
  const PLAYABLE = { give: { can: "be played" }, to: "it", until: "endOfTurn" };
  const Dig = trick({ do: [{ move: { top: 1, of: "deck" }, to: "exile" }, PLAYABLE] });

  it("from another zone lasts until the end of the turn, and costs the same", () => {
    const start = { you: { energy: 3, hand: ["Mine"], deck: ["Fire Dart"] } };
    act(Dig, { start, moves: ["play Mine"], legal: ["play Fire Dart [from exile] > P2"] });
    act(Dig, { start, moves: ["play Mine", "play Fire Dart [from exile] > P2"], expect: { you: { energy: 1, exile: 0, discard: ["Mine", "Fire Dart"] }, opponent: { life: 17 } } });
    act(Dig, { start: { you: { ...start.you, energy: 1 } }, moves: ["play Mine"], notLegal: ["play Fire Dart [from exile] > P2"] });
    const long = { you: { hand: ["Mine"], deck: ["Fire Dart", "Fire Dart"] }, opponent: { deck: ["Ash Guard"] } };
    act(Dig, { start: long, moves: ["play Mine", "end turn", "end turn"], notLegal: ["play Fire Dart [from exile] > P2"] });
    const { until: _, ...always } = PLAYABLE;
    act(mergePatch(Dig, { do: [Dig.do[0], always] }) as object, { start: long, moves: ["play Mine", "end turn", "end turn"], legal: ["play Fire Dart [from exile] > P2"] });
  });
  it("has one text for cards that are alike, and another for the hand", () => {
    const start = { you: { energy: 6, hand: ["Mine", "Mine", "Fire Dart"], deck: ["Fire Dart", "Fire Dart"] } };
    act(Dig, { start, moves: ["play Mine", "pass", "play Mine", "pass", "play Fire Dart [from exile] > P2", "pass"], legal: ["play Fire Dart [from exile] > P2", "play Fire Dart > P2"], expect: { you: { exile: ["Fire Dart"], hand: ["Fire Dart"] } } });
  });
  it("is forgotten when the card moves on", () => {
    // Played from exile, it goes to the discard pile like any other: from there it can't be played.
    act(Dig, { start: { you: { energy: 4, hand: ["Mine"], deck: ["Fire Dart"] } }, moves: ["play Mine", "play Fire Dart [from exile] > P2"], notLegal: ["play Fire Dart [from discard] > P2", "play Fire Dart > P2"] });
  });
  it("may cost more for more, in all combinations that can be paid", () => {
    const card = trick({ cost: { energy: 1 }, keywords: [{ extra: { energy: 1 } }, "more"], do: [{ if: { paid: "extra" }, then: [{ gainLife: 1 }] }, { if: { paid: "more" }, then: [{ gainLife: 10 }] }] });
    const more = { keywords: { more: { alsoPay: { discard: 1 }, optional: true } } }, start = { you: { energy: 2, hand: ["Mine", "Fire Dart"] } };
    act(card, { start, moves: [], legal: ["play Mine", "play Mine [extra]", "play Mine [more]", "play Mine [extra] [more]"] }, more);
    act(card, { start, moves: ["play Mine [extra] [more]", "discard Fire Dart"], expect: { you: { energy: 0, hand: 0, life: 31 } } }, more);
    act(card, { start, moves: ["play Mine [more]", "discard Fire Dart"], expect: { you: { energy: 1, life: 30 } } }, more);
    act(card, { start: { you: { energy: 1, hand: ["Mine"] } }, moves: [], legal: ["play Mine"], notLegal: ["play Mine [extra]", "play Mine [more]"] }, more);
  });
  it("costs less while something is true, but never less than nothing", () => {
    const card = trick({ cost: { energy: 2 }, abilities: [{ while: { count: { of: "you" }, atLeast: 1 }, give: { cost: { energy: -3 } } }], do: [{ gainLife: 1 }] });
    act(card, { start: { you: { hand: ["Mine"], table: ["Ash Guard"] } }, moves: ["play Mine"], expect: { you: { energy: 0, life: 21 } } });
    act(card, { start: { you: { energy: 1, hand: ["Mine"] } }, moves: [], notLegal: ["play Mine"] });
  });
  it("allows a card to be played at any time, while something is true", () => {
    const quick = fighter({ abilities: [{ while: { you: { life: { atMost: 5 } } }, give: { timing: "anytime" } }] });
    const start = (life: number) => ({ turn: 2, you: { life, hand: ["Mine"] }, opponent: { table: ["Ash Guard"] } });
    act(quick, { start: start(5), moves: ["attack with Ash Guard"], legal: ["play Mine"] });
    act(quick, { start: start(20), moves: ["attack with Ash Guard"], notLegal: ["play Mine"] });
  });
  it("differs from a use from the hand, which shows the card", () => {
    const card = trick({ cost: { energy: 9 }, abilities: [{ pay: { energy: 1 }, from: "hand", timing: "main", do: [{ move: "this", to: "discard" }, { draw: 1 }] }] });
    act(card, { start: { you: { energy: 1, hand: ["Mine"], deck: ["Fire Dart"] } }, moves: ["use Mine [from hand]"], expect: { you: { energy: 0, hand: ["Fire Dart"], discard: ["Mine"] } } });
    act(card, { start: { turn: 2, you: { energy: 1, hand: ["Mine"] }, opponent: { table: ["Ash Guard"] } }, moves: ["attack with Ash Guard"], notLegal: ["use Mine [from hand]"] });
    act(card, { start: { you: { energy: 1, table: ["Ash Guard"], discard: ["Mine"] } }, moves: [], notLegal: ["use Mine", "use Mine [from hand]"] });
    const g = game({ Mine: trick({ abilities: [{ pay: {}, from: "hand", do: [{ gainLife: 1 }] }] }) }), s = startPosition(g, { you: { hand: ["Mine", "Fire Dart"] } });
    const hand = (at: BState) => (g.view!(at, undefined, 1) as ZonesView).zones.find((z) => z.name === "P1 hand (2)")!.cards.map((c: any) => c?.name ?? null);
    expect([hand(s), hand(g.applyMove(s, move(g, s, "use Mine [from hand]")))]).toEqual([[null, null], [null, "Mine"]]);
  });
});

describe("words of the game's own", () => {
  const verbs = {
    foresee: { takes: "number", do: [{ look: "$number", of: "deck", put: "any to the bottom" }] },
    repay: { takes: "player", do: [{ damage: 2, to: "$player" }] },
    ifMany: { takes: "number", alsoTakes: "effects", do: [{ if: { count: { of: "you" }, atLeast: "$number" }, then: "$effects" }] },
  };
  it("take a number, a player and effects", () => {
    const start = { you: { hand: ["Mine"], table: ["Ash Guard"], deck: ["Fire Dart", "Flare Up"] } };
    act(trick({ do: [{ foresee: 1 }] }), { start, moves: ["play Mine", "P1 finds Fire Dart on top"], legal: ["choose Fire Dart", "done"] }, { verbs });
    act(trick({ do: [{ repay: "opponent" }] }), { start, moves: ["play Mine"], expect: { opponent: { life: 18 }, you: { life: 20 } } }, { verbs });
    act(trick({ do: [{ ifMany: 1, do: [{ gainLife: 3 }] }, { ifMany: 2, do: [{ gainLife: 30 }] }] }), { start, moves: ["play Mine"], expect: { you: { life: 23 } } }, { verbs });
  });
  it("on keywords give each card its own number and effects", () => {
    const keywords = { greet: { takes: "effects", when: "enters", do: "$effects" }, tough: { takes: "number", when: "enters", do: [{ gainLife: "$number" }] } };
    act(fighter({ keywords: [{ greet: [{ draw: 1 }] }, { tough: 4 }] }), { start: { you: { hand: ["Mine"] } }, moves: ["play Mine"], expect: { you: { life: 24, hand: 1 } } }, { keywords });
  });
});

describe('an ability with "if"', () => {
  const late = fighter({ abilities: [{ if: { count: { of: "you" }, atLeast: 2 }, when: "enters", do: [{ gainLife: 5 }] }] });
  it("is asked when it is set off, and again when it happens", () => {
    const start = { you: { hand: ["Mine"], table: ["Cinder Pup"] }, opponent: { energy: 2, hand: ["Fire Dart"] } };
    act(late, { start: { you: { hand: ["Mine"] } }, moves: ["play Mine"], expect: { you: { life: 20 } } });
    act(late, { start, moves: ["play Mine", "pass", "pass"], expect: { you: { life: 25 } } });
    act(late, { start, moves: ["play Mine", "pass", "play Fire Dart > P1 Cinder Pup"], expect: { you: { life: 20, table: ["Mine"] } } });
  });
});

/** Every word of this file on some card. */
const FULL = mergePatch(BASE, {
  keywords: { more: { alsoPay: { discard: 1 }, optional: true } },
  verbs: { shine: { do: [{ may: [{ pay: { energy: 1 } }], then: [{ look: 1, of: "deck", put: "any to the bottom" }] }] } },
  cards: {
    Digger: trick({ do: [{ move: { top: 1, of: "deck" }, to: "exile" }, { give: { can: "be played" }, to: "it", until: "endOfTurn" }] }),
    Stower: trick({ do: [{ may: [{ move: HAND({ type: "fighter" }), to: "exile" }], then: [{ give: { can: "be played" }, to: "it" }, { draw: 1 }], else: [{ gainLife: 1 }] }] }),
    Denial: trick({ do: [{ cancel: { target: { zone: "stack" } } }] }),
    Toll: trick({ do: [{ may: [{ pay: { discard: 1 } }], who: { controllerOf: { target: { zone: "stack" } } }, else: [{ cancel: "it" }] }] }),
    Levy: trick({ do: [{ tap: { target: { of: "opponent" } } }, { may: [{ move: HAND({ cost: { atMost: 1 } }), to: "discard" }], who: { controllerOf: "it" }, else: [{ damage: 2, to: "it" }] }] }),
    Echo: trick({ cost: { energy: 1 }, do: [{ damage: 1, to: { target: {} } }, { may: [{ pay: { energy: 1 } }], then: [{ copy: "this", newTargets: true }] }] }),
    Growth: fighter({ cost: { energy: 1 }, keywords: [{ extra: { energy: 1 } }, "more"], abilities: [{ if: { paid: "extra" }, when: "enters", do: [{ draw: 1 }] }, { if: { paid: "more" }, when: "dies", do: [{ shine: true }] }] }),
    Ambush: fighter({ cost: { energy: 2 }, abilities: [{ always: true, give: { timing: "anytime" } }, { while: { count: { of: "you" }, atLeast: 2 }, give: { cost: { energy: -2 } } }] }),
    Cycler: fighter({ cost: { energy: 3 }, abilities: [{ pay: { energy: 1 }, from: "hand", do: [{ move: "this", to: "discard" }, { draw: 1 }] }] }),
  },
}) as object;
const DECK = { Digger: 3, Stower: 4, Denial: 3, Toll: 3, Levy: 3, Echo: 3, Growth: 4, Ambush: 4, Cycler: 3, "Cinder Pup": 4 };
const full = (patch: object = {}) => {
  const rules = mergePatch(mergePatch(ember(), FULL), patch) as any;
  for (const seat of rules.seats) rules.decks[seat].cards = DECK;
  const { battle, problems, warnings } = checkBattle(rules);
  expect([...problems, ...warnings].map(issueText).filter((t) => !/^decks|"responses" is false/.test(t))).toEqual([]);
  return createBattle(battle!);
};
it("plays games full of these words: texts, clicks, observations and views hold", () => {
  const g = full(), states = statesOf(g, 4, 150);
  checkTexts(g, states); checkNoLeak(g, states); checkClicks(g, states);
  states.forEach((s, i) => {
    for (const p of [0, 1] as const) {
      const seen = g.observe!(s, p);
      expect(plain(g.observe!(g.determinize!(seen, p, makeRng(i)), p)), `state ${i}, player ${p}`).toBe(plain(seen));
    }
  });
});
it("tells the other player nothing by a move that they would also see in a hand that they imagine", () => {
  // Who is asked for a hidden card says no here, as if they had none.
  const g = full({ responses: false }), no = (s: BState): BState => {
    const head = s.queue[0], quiet = head?.t === "defend" ? "done" : head?.t === "choose" && head.offered && g.battle.asks[head.ask].secret ? "no" : undefined;
    return quiet ? no(g.applyMove(s, move(g, s, quiet))) : s;
  };
  const kinds = new Set<string>();
  for (let n = 0; n < 12; n++) {
    const rng = makeRng(n);
    let s = g.initialState();
    for (let i = 0; i < 200 && g.actor(s) !== null; i++) {
      const p = g.actor(s), m = p === "chance" ? sampleChance(g, s, rng) : pick(rng, g.legalMoves(s)), text = g.moveToString(s, m);
      if (typeof p === "number" && g.logText!(s, m, 1 - p) === text) {
        const viewer = 1 - p as 0 | 1, other = g.determinize!(g.observe!(s, viewer), viewer, makeRng(i));
        if (g.legalMoves(other).some((x) => g.moveToString(other, x) === text)) {
          kinds.add(/\[.*\]/.exec(text)?.[0] ?? m.k);
          const after = (at: BState) => plain(g.observe!(no(g.applyMove(at, move(g, at, text))), viewer));
          expect(after(other), `game ${n}, move ${i}: ${text}`).toBe(after(s));
        }
      }
      s = g.applyMove(s, m);
    }
  }
  expect([...kinds].sort()).toEqual(expect.arrayContaining(["[extra]", "[from exile]", "[from hand]", "no", "yes"]));
});
it("ends a turn in which a card copies itself again and again", () => {
  const g = game({ Mine: trick({ do: [{ copy: "this" }] }) }), s = startPosition(g, { you: { hand: ["Mine"] } });
  expect(g.applyMove(s, move(g, s, "play Mine")).outcome?.reason).toBe("step-limit");
});
