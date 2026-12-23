import { describe, expect, it } from "vitest";
import { mergePatch } from "../src/experiments/experiment.js";
import { checkBattle, issueText } from "../src/games/battle/check.js";
import { createBattle } from "../src/games/battle/engine.js";
import { readCard } from "../src/games/battle/english.js";
import { startPosition } from "../src/games/battle/scenario.js";
import { ember, expectScenarios, playTexts, withRules } from "./battle-helpers.js";

/** Cards of several types, changes that last into a later turn, and the order of cards put at the bottom of a deck. */

const RELIC = { relic: { play: "main", goesTo: "table", stats: ["charge"] }, omen: { play: "main", goesTo: "discard", perTurn: 1 } };
const GOLEM = { type: ["fighter", "relic"], cost: { energy: 2 }, power: 2, health: 3, charge: 1 };
const trick = (more: object) => ({ type: "trick", cost: {}, defence: 1, ...more });
const BASE = {
  types: RELIC, zones: { exile: { label: "Exile", seenBy: "everyone" } },
  cards: {
    Golem: GOLEM, Lamp: { type: "relic", cost: {}, charge: 2 },
    "Break It": trick({ do: [{ destroy: { target: { type: "relic" } } }] }),
    "Knock Down": trick({ do: [{ destroy: { target: { type: "fighter" } } }] }),
    "Tally Up": trick({ do: [{ gainLife: { count: { of: "you", type: ["fighter", "relic"] } } }] }),
  },
};
const checked = (patch: object) => checkBattle(mergePatch(mergePatch(ember(), BASE), patch));
const problems = (patch: object) => checked(patch).problems.map(issueText);
/** Without what is said of decks and of cards that these tests don't use. */
const warnings = (card: string, patch: object = {}) => checked(patch).warnings.filter(({ path }) => path[1] === card).map(issueText);
const act = (list: any[], patch: object = {}) => expectScenarios(withRules(mergePatch(BASE, patch) as object), list.map((s) => ({ name: "x", ...s })));

describe("a card of several types", () => {
  it("is found by a filter for each of them, and counted once", () => {
    const start = { you: { hand: ["Break It", "Knock Down", "Tally Up"], table: ["Golem", "Lamp", "Cinder Pup"] } };
    act([
      { start, moves: [], legal: ["play Break It > Golem", "play Break It > Lamp", "play Knock Down > Golem", "play Knock Down > Cinder Pup"], notLegal: ["play Break It > Cinder Pup", "play Knock Down > Lamp"] },
      { start, moves: ["play Tally Up"], expect: { you: { life: 23 } } },
    ]);
  });
  it("is played as its first type says, has the numbers of all, and does what the rules say of each", () => {
    act([
      { start: { you: { energy: 2, hand: ["Golem"] } }, moves: ["play Golem"], notLegal: ["attack with Golem"], expect: { you: { energy: 0, table: ["Golem"] }, cards: { Golem: { power: 2, health: 3, charge: 1 } } } },
      { start: { you: { table: ["Golem"] } }, moves: ["attack with Golem"], expect: { opponent: { life: 18 } } },
      { start: { you: { hand: ["Fire Dart", "Fire Dart"], energy: 8, table: ["Golem"] } }, moves: ["play Fire Dart > Golem", "play Fire Dart > Golem"], expect: { you: { table: 0 } } },
    ]);
    const dies = { cards: { Golem: { type: ["relic", "fighter"] } } };
    act([{ start: { you: { hand: ["Fire Dart", "Fire Dart"], energy: 8, table: ["Golem"] } }, moves: ["play Fire Dart > Golem", "play Fire Dart > Golem"], expect: { you: { table: 0 } } }], dies);
  });
  it("counts for the limit of its first type only", () => {
    const start = { you: { hand: ["Tin Omen", "Sign", "Sign"] } };
    const patch = { cards: { "Tin Omen": { type: ["relic", "omen"], cost: {}, charge: 1 }, Sign: { type: ["omen", "trick"], cost: {}, defence: 1, do: [{ gainLife: 1 }] } } };
    act([{ start, moves: ["play Tin Omen"], legal: ["play Sign"] }, { start, moves: ["play Sign"], legal: ["play Tin Omen"], notLegal: ["play Sign"] }], patch);
  });
  it("is read out with all of them", () => {
    expect(readCard(checked({}).battle!, "Golem")).toBe("Golem. Fighter and relic, cost 2, power 2, health 3, charge 1.");
    expect(readCard(checked({}).battle!, "Lamp")).toBe("Lamp. Relic, cost nothing, charge 2.");
  });
  it.each<[string, object]>([
    ['cards › Golem: unknown type "relik". Did you mean "relic"?', { cards: { Golem: { type: ["fighter", "relik"] } } }],
    ["cards › Golem › type: this list can't be empty", { cards: { Golem: { type: [] } } }],
    ['cards › Golem › type: "relic" is here twice', { cards: { Golem: { type: ["relic", "relic"], power: null, health: null } } }],
    ['cards › Golem: types "fighter" and "relic" have no number "defence"', { cards: { Golem: { defence: 1 } } }],
    ['cards › Lamp: type "relic" has no number "power"', { cards: { Lamp: { power: 1 } } }],
  ])("says what is wrong: %s", (message, patch) => expect(problems(patch)).toEqual([message]));
  it("gets no wrong warning, and the right ones", () => {
    expect(warnings("Golem")).toEqual([]);
    const onlyGolem = { cards: { Lamp: null, "Break It": { do: [{ give: { power: 1 }, to: { target: { type: "relic" } }, until: "endOfTurn" }] } } };
    expect(warnings("Break It", onlyGolem)).toEqual([]);
    expect(warnings("Golem", { cards: { Golem: { charge: null } } })).toEqual(['cards › Golem: no "charge": it counts as 0, and no filter that asks for it finds this card']);
    expect(warnings("Golem", { cards: { Golem: { type: ["relic", "fighter"], health: null } } })).toEqual(['cards › Golem: no "health", so damage never destroys it']);
    expect(warnings("Golem", { cards: { Golem: { type: ["relic", "fighter"], abilities: [{ when: ["attacks", "dies"], do: [{ draw: 1 }] }] } } })).toEqual([]);
  });
});

describe("a change until the end of your next turn", () => {
  const patch = { cards: {
    "Plan Ahead": trick({ do: [{ move: { top: 1, of: "deck" }, to: "exile" }, { give: { can: "be played" }, to: "it", until: "endOfYourNextTurn" }] }),
    "Train Hard": trick({ do: [{ give: { power: 2 }, to: { target: { type: "fighter" } }, until: "endOfYourNextTurn" }] }),
  } };
  const deck = Array.from({ length: 6 }, () => "Cinder Pup"), you = { hand: ["Plan Ahead"], deck }, opponent = { deck };
  const can = { legal: ["play Cinder Pup [from exile]"] }, cannot = { notLegal: ["play Cinder Pup [from exile]"], expect: { you: { exile: ["Cinder Pup"] } } };
  const turns = (n: number) => Array.from({ length: n }, () => "end turn");
  it("lasts through that turn and no longer, if it begins in yours", () => {
    const start = { you: { ...you, energy: 1 }, opponent };
    act([{ start, moves: ["play Plan Ahead"], ...can }, { start, moves: ["play Plan Ahead", ...turns(2)], ...can }, { start, moves: ["play Plan Ahead", ...turns(4)], ...cannot }], patch);
  });
  it("lasts through the turn that comes next, if it begins in the other player's", () => {
    const start = { turn: 2, you, opponent: { ...opponent, table: ["Ash Guard"] } }, moves = ["attack with Ash Guard", "play Plan Ahead", "end turn"];
    act([{ start, moves, ...can }, { start, moves: [...moves, ...turns(2)], ...cannot }], patch);
  });
  it("is the turn of who has the ability, also for the other's card", () => {
    const start = { you: { hand: ["Train Hard"] }, opponent: { table: ["Cinder Pup"] } }, powers = (n: number, power: number) =>
      ({ start, moves: ["play Train Hard > P2 Cinder Pup", ...turns(n)], expect: { cards: { "P2 Cinder Pup": { power } } } });
    act([powers(0, 4), powers(1, 4), powers(2, 4), powers(3, 2)], patch);
  });
  it("ends with the shorter one first, if a card may be played for two reasons", () => {
    const twice = { cards: { "Plan Ahead": trick({ do: [{ move: { top: 1, of: "deck" }, to: "exile" }, { give: { can: "be played" }, to: "it", until: "endOfTurn" }, { give: { can: "be played" }, to: "it", until: "endOfYourNextTurn" }] }) } };
    const start = { you: { ...you, energy: 1 }, opponent };
    act([{ start, moves: ["play Plan Ahead", ...turns(2)], ...can }], twice);
  });
  it("is read out", () => {
    const { battle } = checked(patch);
    expect(readCard(battle!, "Plan Ahead")).toContain("Put the top card of your deck into exile. You can play it until the end of your next turn.");
    expect(readCard(battle!, "Train Hard")).toContain("Target fighter gets +2 power until the end of your next turn.");
  });
});

it("lets the player who looks at cards put them at the bottom in any order, and tells the other nothing of it", () => {
  const g = createBattle(withRules({ cards: { "Look Ahead": trick({ do: [{ look: 3, of: "deck", put: "any to the bottom" }] }) } }));
  const s = playTexts(g, ["play Look Ahead", "P1 finds Cinder Pup on top", "P1 finds Ash Guard on top", "P1 finds Fire Dart on top"], 1,
    startPosition(g, { you: { hand: ["Look Ahead"], deck: ["Cinder Pup", "Ash Guard", "Fire Dart"] } })).state;
  const down = (...names: string[]) => playTexts(g, names.map((name) => `choose ${name}`), 1, s).state;
  const bottom = (at: any) => at.sides[0].bottom.map((ref: number) => g.battle.cards[at.cards[ref].def].name);
  const seen = (at: any) => JSON.stringify({ ...g.observe!(at, 1), _legal: undefined, _now: undefined });
  expect(bottom(down("Fire Dart", "Cinder Pup", "Ash Guard"))).toEqual(["Fire Dart", "Cinder Pup", "Ash Guard"]);
  expect(seen(down("Fire Dart", "Cinder Pup"))).toBe(seen(down("Cinder Pup", "Ash Guard")));
  expect(playTexts(g, ["choose Ash Guard", "choose Cinder Pup"], 1, s).legal).toEqual(["choose Fire Dart", "done"]);
});
