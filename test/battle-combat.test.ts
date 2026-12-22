import { describe, expect, it } from "vitest";
import { makeRng, pick } from "../src/core/rng.js";
import { createBattle, type BattleGame } from "../src/games/battle/engine.js";
import { runScenario, startPosition } from "../src/games/battle/scenario.js";
import { change, copy, type BState } from "../src/games/battle/state.js";
import { num } from "../src/games/battle/values.js";
import { cardsIn, ember, expectScenarios, plain, playTexts, scenariosOf, withRules } from "./battle-helpers.js";

it.each(["attacks.json", "cards.json", "swift.json"])("plays Ember Arena's scenarios: %s", (file) => {
  expectScenarios(withRules({}), scenariosOf("rulesets/battle/ember-arena", file));
});

const trick = (...effects: object[]) => ({ type: "trick", cost: {}, defence: 1, do: effects });
const fighter = (...abilities: object[]) => ({ type: "fighter", cost: {}, power: 1, health: 1, abilities });
/** Ember Arena with these cards added. */
const withCards = (cards: object, patch: object = {}): BattleGame => createBattle(withRules({ ...patch, cards }));
/** What can be done after these moves, and by whom. */
const after = (game: BattleGame, start: object, ...moves: string[]) => {
  const { state, legal } = playTexts(game, moves, 1, startPosition(game, start));
  return { player: game.actor(state), legal, state: state as BState };
};
const passes = (game: BattleGame, scenario: object) => expect(runScenario(game, { name: "x", moves: [], ...scenario })).toEqual([]);
const arena = createBattle(withRules({}));
const YOURS = { each: { of: "you", type: "fighter" } }, FIGHTER = { target: { type: "fighter" } };

describe("battle: attacks", () => {
  it("offers the opponent and their cards, and only attackers that are ready and not new", () => {
    const table = ["Ash Guard", { card: "Cinder Pup", ready: false }, { card: "Kiln Keeper", new: true }, "Spark Runner"];
    const start = { you: { table }, opponent: { table: ["Cinder Pup", "Cinder Pup", { card: "Ember", ready: false, new: true }] } };
    expect(after(arena, start).legal).toEqual(["Ash Guard", "Spark Runner"].flatMap((name) =>
      ["", " > P2 Cinder Pup", " > P2 Ember"].map((target) => `attack with ${name}${target}`)).concat("end turn"));
  });
  it("attacks only where the rules allow it, and taps only if they say so", () => {
    const start = { you: { table: ["Ash Guard"] }, opponent: { table: ["Cinder Pup", { card: "Ember", ready: false }] } };
    const cardsOnly = withCards({}, { combat: { canAttack: [{ type: "fighter", ready: false }] } });
    expect(after(cardsOnly, start).legal).toEqual(["attack with Ash Guard > P2 Ember", "end turn"]);
    const restless = withCards({}, { combat: { tapToAttack: false } });
    passes(restless, { start, moves: ["attack with Ash Guard", "attack with Ash Guard"], legal: ["attack with Ash Guard"], expect: { opponent: { life: 14 } } });
    const turn = [{ phase: "main", act: true }, { phase: "battle", combat: "any time" }];
    expect(after(withCards({}, { turn }), start).legal).toEqual(["go to battle"]);
    expect(after(withCards({}, { turn }), start, "go to battle").legal).toEqual(["attack with Ash Guard", "attack with Ash Guard > P2 Cinder Pup", "attack with Ash Guard > P2 Ember", "end turn"]);
  });

  it("asks for defending cards one at a time, each further right than the last", () => {
    const start = { you: { table: ["Smoulder Giant"], deck: ["Ember"] }, opponent: { hand: ["Ash Guard", "Smoke Screen", "Fire Dart", "Fire Dart", "Warm Hearth"] } };
    const at = (...moves: string[]) => after(arena, start, "attack with Smoulder Giant", "P1 draws Ember", ...moves);
    expect([at().player, at().legal]).toEqual([1, ["defend with Smoke Screen", "defend with Fire Dart", "defend with Warm Hearth", "done"]]);
    expect(at("defend with Fire Dart").legal).toEqual(["defend with Fire Dart", "defend with Warm Hearth", "done"]);
    expect(at("defend with Fire Dart", "defend with Fire Dart").legal).toEqual(["defend with Warm Hearth", "done"]);
    // With nothing left to choose it ends by itself: 6 power against 3.
    const last = at("defend with Warm Hearth");
    expect([last.player, last.state.sides[1].life]).toEqual([0, 17]);
    expect([cardsIn(arena, last.state, 1, "hand"), cardsIn(arena, last.state, 1, "discard")]).toEqual([["Ash Guard", "Smoke Screen", "Fire Dart", "Fire Dart"], ["Warm Hearth"]]);
    expect(at("done").state.sides[1].life).toBe(14);
  });
  it("gives a chance to answer after declaring, after defending and after the damage, the active player first", () => {
    const start = { you: { energy: 8, table: ["Cinder Pup"], hand: ["Warm Hearth"] }, opponent: { energy: 8, hand: ["Warm Hearth"] } };
    const at = (...moves: string[]) => {
      const { player, legal, state } = after(arena, start, "attack with Cinder Pup", ...moves);
      return [player, legal.join(), state.sides[1].life, state.attack?.defenders.length];
    };
    const window = "play Warm Hearth,pass", choice = "defend with Warm Hearth,done";
    expect(at()).toEqual([0, window, 20, 0]);
    expect(at("pass")).toEqual([1, window, 20, 0]);
    expect(at("pass", "pass")).toEqual([1, choice, 20, 0]);
    expect(at("pass", "pass", "done")).toEqual([0, window, 20, 0]);
    expect(at("pass", "pass", "done", "pass", "pass")).toEqual([0, window, 18, 0]);
    expect(at("pass", "pass", "done", "pass", "pass", "pass")).toEqual([1, window, 18, 0]);
    expect(at("pass", "pass", "done", "pass", "pass", "pass", "pass")).toEqual([0, "play Warm Hearth,end turn", 18, undefined]);
    // The defending card is in play until the damage is done, and an answer opens a new window.
    expect(at("pass", "pass", "defend with Warm Hearth")).toEqual([0, window, 20, 1]);
    expect(at("pass", "play Warm Hearth", "pass")).toEqual([0, window, 24, 0]);
  });
  it("asks nobody but the defender in a game without answers", () => {
    const game = withCards({}, { responses: false });
    const start = { you: { energy: 8, table: ["Cinder Pup"], hand: ["Warm Hearth"] }, opponent: { energy: 8, hand: ["Fire Dart"] } };
    expect(after(game, start, "attack with Cinder Pup")).toMatchObject({ player: 1, legal: ["defend with Fire Dart", "done"] });
    expect(after(game, start, "attack with Cinder Pup", "done")).toMatchObject({ player: 0, legal: ["play Warm Hearth", "end turn"], state: { attack: null } });
  });

  it("hits only if the attack does damage, to a player or to a card", () => {
    const start = (hand: string[]) => ({ you: { table: ["Spark Runner"], deck: ["Ember"] }, opponent: { hand, table: ["Ash Guard"] } });
    passes(arena, { start: start([]), moves: ["attack with Spark Runner > P2 Ash Guard"], expect: { you: { hand: 1 }, opponent: { life: 20 }, cards: { "P2 Ash Guard": { damage: 2 } } } });
    passes(arena, { start: start(["Flare Up"]), moves: ["attack with Spark Runner > P2 Ash Guard", "defend with Flare Up"], expect: { you: { hand: 0 }, opponent: { discard: ["Flare Up"] }, cards: { "P2 Ash Guard": { damage: 0 } } } });
    // Power below 0 counts as 0, but still adds up: the attack does nothing, and heals nobody.
    const weak = withCards({ Hex: trick({ give: { power: -9 }, to: FIGHTER }), Boost: trick({ give: { power: 8 }, to: FIGHTER }) });
    const table = ["Spark Runner"], attack = "attack with Spark Runner";
    passes(weak, { start: { you: { hand: ["Hex"], table } }, moves: ["play Hex > Spark Runner", attack], expect: { opponent: { life: 20 }, cards: { "Spark Runner": { power: 0 } } } });
    passes(weak, { start: { you: { hand: ["Hex", "Boost"], table } }, moves: ["play Hex > Spark Runner", "play Boost > Spark Runner", attack], expect: { opponent: { life: 19 } } });
  });
  it("remembers attacks and hits of this turn", () => {
    const ends = (event: string, hand: string[]) => after(createBattle(withRules({ loses: [{ happened: event, who: "opponent" }] })),
      { you: { table: ["Cinder Pup"] }, opponent: { hand } }, "attack with Cinder Pup", ...hand.map((name) => `defend with ${name}`)).state.outcome?.reason;
    expect([ends("attacks", []), ends("hits", []), ends("hits", ["Fire Dart"])]).toEqual(["attacks", "hits", undefined]);
  });

  it("ends the attack when the attacker leaves play, and discards the cards that defended", () => {
    const start = { you: { table: ["Cinder Pup"] }, opponent: { energy: 2, hand: ["Smoke Screen", "Fire Dart", "Fire Dart"] } };
    const dart = "play Fire Dart > P1 Cinder Pup";
    const early = after(arena, start, "attack with Cinder Pup", dart);
    expect([early.player, early.legal, early.state.attack, early.state.sides[1].life]).toEqual([0, ["end turn"], null, 20]);
    const late = after(arena, start, "attack with Cinder Pup", "pass", "defend with Smoke Screen", "done", dart);
    expect([late.player, late.legal, late.state.attack, late.state.sides[1].life]).toEqual([0, ["end turn"], null, 20]);
    expect(cardsIn(arena, late.state, 1, "discard")).toEqual(["Fire Dart", "Smoke Screen"]);
    expect(late.state.cards.filter((c) => c!.nr > 0)).toEqual([]);
    // After the damage it ends as well, and the damage stands.
    const hit = after(arena, start, "attack with Cinder Pup", "pass", "done", "pass", dart);
    expect([hit.player, hit.legal, hit.state.attack, hit.state.sides[1].life]).toEqual([0, ["end turn"], null, 18]);
  });
  it("ends the attack without damage or hits when the attacked card leaves play first", () => {
    const start = { you: { energy: 2, table: ["Spark Runner"], hand: ["Fire Dart"] }, opponent: { table: ["Cinder Pup"], hand: ["Smoke Screen"] } };
    const { player, legal, state } = after(arena, start, "attack with Spark Runner > P2 Cinder Pup", "play Fire Dart > P2 Cinder Pup");
    // Swift had readied the attacker. The defender isn't asked for cards any more.
    expect([player, legal, state.attack]).toEqual([0, ["attack with Spark Runner", "end turn"], null]);
    expect([state.sides[0].hand, state.sides[1].life, cardsIn(arena, state, 1, "hand")]).toEqual([[], 20, ["Smoke Screen"]]);
    // If the damage itself destroys it, there is still a chance to answer.
    const answer = { ...start, you: { energy: 2, table: ["Ash Guard"], hand: ["Warm Hearth"] }, opponent: { table: ["Cinder Pup"] } };
    const dealt = after(arena, answer, "attack with Ash Guard > P2 Cinder Pup", "pass", "pass");
    expect([dealt.player, dealt.legal, dealt.state.sides[1].table]).toEqual([0, ["play Warm Hearth", "pass"], []]);
  });
  it("counts defending cards as cards in play, with numbers of their own", () => {
    const wall = { ...fighter({ pay: { tap: "this" }, do: [{ gainLife: 1 }] }), type: "wall", defence: 2 };
    const types = { wall: { play: "main", goesTo: "table", stats: ["power", "health", "defence"] } };
    const game = withCards({ Wall: wall, Purge: trick({ destroy: { target: { type: "wall" } } }) }, { types });
    const start = { you: { table: ["Ash Guard"], hand: ["Purge"] }, opponent: { table: ["Wall"], hand: ["Wall", "Wall"] } };
    const defended = ["attack with Ash Guard", "pass", "pass", "defend with Wall", "defend with Wall"];
    expect(after(game, start, ...defended).legal).toEqual(["play Purge > P2 Wall", "play Purge > P2 Wall #2", "pass"]);
    expect(after(game, start, ...defended, "pass").legal).toEqual(["use Wall", "use Wall #2", "pass"]);
    const gone = [...defended, "play Purge > P2 Wall #2", "pass", "pass"];
    passes(game, { start, moves: gone, expect: { opponent: { life: 19, table: ["Wall"], discard: ["Wall", "Wall"] } } });
  });
  it("offers attackers and attacked cards that are alike once, and keeps those apart that attacks or changes set apart", () => {
    const start = { you: { energy: 1, table: ["Ash Guard", "Ash Guard"], hand: ["Flare Up", "Flare Up"] } };
    expect(after(arena, start).legal).toEqual(["play Flare Up > Ash Guard", "attack with Ash Guard", "end turn"]);
    expect(after(arena, start, "play Flare Up > Ash Guard").legal).toEqual(["attack with Ash Guard", "attack with Ash Guard #2", "end turn"]);
    // The first is ready again after its attack, but it is the one that attacks.
    const restless = withCards({ Zap: trick({ damage: 1, to: FIGHTER }) }, { combat: { tapToAttack: false } });
    const zaps = after(restless, { you: { table: ["Ash Guard", "Ash Guard", "Ash Guard"], hand: ["Zap"] } }, "attack with Ash Guard").legal;
    expect(zaps).toEqual(["play Zap > Ash Guard", "play Zap > Ash Guard #2", "pass"]);
    // Even if both have attacked and hit this turn.
    const both = after(restless, { you: { table: ["Ash Guard", "Ash Guard"], hand: ["Zap"] } }, "attack with Ash Guard", "pass", "pass", "pass", "attack with Ash Guard #2", "pass", "pass");
    expect([both.state.attack!.step, both.legal]).toEqual(["dealt", ["play Zap > Ash Guard", "play Zap > Ash Guard #2", "pass"]]);
    const attacked = after(restless, { you: { table: ["Cinder Pup"], hand: ["Zap"] }, opponent: { table: ["Ash Guard", "Ash Guard", "Ash Guard"] } }, "attack with Cinder Pup > P2 Ash Guard").legal;
    expect(attacked).toEqual(["play Zap > Cinder Pup", "play Zap > P2 Ash Guard", "play Zap > P2 Ash Guard #2", "pass"]);
    const stronger = withCards({ Train: trick({ give: { power: 1 }, to: FIGHTER }) });
    expect(after(stronger, { you: { table: ["Ash Guard", "Ash Guard", "Ash Guard"], hand: ["Train"] } }, "play Train > Ash Guard").legal).toEqual(["attack with Ash Guard", "attack with Ash Guard #2", "end turn"]);
  });
});

/** Rules that are true all the time: they change nothing, and must leave no trace either. */
const eager = fighter({ asSoonAs: { each: { of: "you", type: "fighter" } }, do: [{ ready: "it" }] });
describe("battle: attacks tell nothing about a hand", () => {
  const game = withCards({ Eager: eager });
  /** What `viewer` sees after these moves, if the defender holds `hand` and the rest of the pool is in their deck. */
  const seen = (viewer: 0 | 1, table: string[], hand: string[], deck: string[], energy: number, ...moves: string[]) => {
    const { state } = after(game, { you: { table: ["Cinder Pup"], deck: ["Ember"] }, opponent: { energy, hand, deck, table } }, "attack with Cinder Pup", ...moves);
    return { window: state.attack?.step, view: plain(game.observe!(state, viewer)) };
  };
  const tables = [[], ["Eager"], ["Eager", "Eager", "Ash Guard"]];
  it.each(tables.map((t) => [t]))("whether the defender chose nothing or had nothing to choose, with %j in play", (table) => {
    const chose = seen(0, table, ["Warm Hearth"], ["Ash Guard"], 0, "done");
    expect(chose).toEqual(seen(0, table, ["Ash Guard"], ["Warm Hearth"], 0));
    // The same after one card has been chosen.
    const more = seen(0, table, ["Smoke Screen", "Warm Hearth"], ["Ash Guard"], 0, "defend with Smoke Screen", "done");
    expect(more).toEqual(seen(0, table, ["Ash Guard", "Smoke Screen"], ["Warm Hearth"], 0, "defend with Smoke Screen"));
  });
  it.each(tables.map((t) => [t]))("whether the defender could have answered in any of the windows, with %j in play", (table) => {
    const could = seen(0, table, ["Warm Hearth"], ["Ash Guard"], 2, "pass", "done", "pass", "pass");
    expect(could).toEqual(seen(0, table, ["Ash Guard"], ["Warm Hearth"], 2));
    expect(could.window).toBeUndefined();
  });
  it("whether the attacker could have answered", () => {
    const view = (hand: string, deck: string, ...moves: string[]) => {
      const start = { you: { energy: 2, hand: [hand], deck: [deck], table: ["Cinder Pup", "Eager"] }, opponent: { energy: 2, hand: ["Warm Hearth"] } };
      const { state } = after(game, start, "attack with Cinder Pup", ...moves);
      return [state.attack?.step, game.actor(state), plain(game.observe!(state, 1))];
    };
    const skipped = ["pass", "done", "pass", "pass"], asked = ["pass", "pass", "done", "pass", "pass", "pass", "pass"];
    for (const [a, b] of [[1, 0], [2, 1], [4, 2], [6, 3]]) expect(view("Fire Dart", "Ash Guard", ...asked.slice(0, a))).toEqual(view("Ash Guard", "Fire Dart", ...skipped.slice(0, b)));
  });
  it("and an imagined defender may have nothing to choose", () => {
    const { state } = after(game, { you: { table: ["Cinder Pup"] }, opponent: { hand: ["Fire Dart"], deck: ["Ash Guard", "Warm Hearth"] } }, "attack with Cinder Pup");
    const obs = game.observe!(state, 0), legal = new Set<string>();
    for (let seed = 0; seed < 30; seed++) {
      const d = game.determinize!(obs, 0, makeRng(seed));
      legal.add(game.legalMoves(d).map((m) => game.moveToString(d, m)).join());
    }
    expect([...legal].sort()).toEqual(["defend with Fire Dart,done", "defend with Warm Hearth,done", "done"]);
  });
});

describe("battle: changes", () => {
  /** A number of the first card with this name in play. */
  const numberOf = (game: BattleGame, s: BState, name: string, number: string) => {
    const ref = [...s.sides[0].table, ...s.sides[1].table].find((r) => game.battle.cards[s.cards[r]!.def].name === name)!;
    return num(game.battle, s, ref, number);
  };
  it("ends what lasts until the end of the turn with that turn, whoever's it is", () => {
    const start = { you: { energy: 1, hand: ["Flare Up"], table: ["Ash Guard"] }, opponent: { table: ["Ash Guard"] } };
    const power = (turn: number, ...moves: string[]) => {
      const s = after(arena, { ...start, turn }, ...moves).state;
      return [s.turn, num(arena.battle, s, s.sides[0].table[0], "power")];
    };
    expect(power(1, "play Flare Up > Ash Guard")).toEqual([1, 5]);
    expect(power(1, "play Flare Up > Ash Guard", "end turn")).toEqual([2, 3]);
    // Played in the opponent's turn, it ends with that one.
    const theirs = { turn: 2, you: { energy: 2, hand: ["Fire Dart", "Flare Up"], table: ["Ash Guard"] }, opponent: { table: ["Cinder Pup"] } };
    const played = after(arena, theirs, "attack with Cinder Pup", "play Flare Up > Ash Guard").state;
    expect([played.turn, numberOf(arena, played, "Ash Guard", "power")]).toEqual([2, 5]);
    const next = after(arena, theirs, "attack with Cinder Pup", "play Flare Up > Ash Guard", "done", "end turn").state;
    expect([next.turn, numberOf(arena, next, "Ash Guard", "power")]).toEqual([3, 3]);
  });
  it("lets a change last through the end phase, and checks the rules before the next turn begins", () => {
    // The dying card's owner draws the last card before their opponent's turn starts.
    const game = withCards({ Tonic: trick({ give: { health: 3 }, to: FIGHTER, until: "endOfTurn" }), Heir: fighter({ when: "dies", do: [{ gainLife: 1 }] }) },
      { turn: [...ember().turn.slice(0, 2), { phase: "end", do: [{ damage: 1, to: { each: { health: { atLeast: 4 } } } }] }] });
    const start = { you: { hand: ["Tonic"], table: ["Heir"] }, opponent: { deck: ["Ember"] } };
    const { state } = after(game, start, "play Tonic > Heir", "end turn");
    expect([state.turn, state.sides[0].life, cardsIn(game, state, 0, "discard")]).toEqual([2, 21, ["Heir", "Tonic"].reverse()]);
    expect(state.happened.some((h) => h.event === "dies")).toBe(false);                // that was last turn
    const lone = createBattle(withRules({ turn: [{ phase: "main", act: true, combat: "any time" }] }));        // no phase after the main phase
    expect(after(lone, { you: { energy: 1, hand: ["Flare Up"], table: ["Ash Guard"] } }, "play Flare Up > Ash Guard", "end turn").state).toMatchObject({ turn: 2, phase: 0 });
  });
  it("ends a change that is given while the turn ends with that turn, too", () => {
    const brave = { give: { power: 5 }, to: { each: { type: "fighter" } }, until: "endOfTurn" };
    const cards = { Martyr: fighter({ when: "dies", do: [brave] }), Brew: trick({ give: { health: 3 }, to: FIGHTER, until: "endOfTurn" }, { damage: 1, to: "it" }) };
    const start = { you: { hand: ["Brew"], table: ["Martyr", "Ash Guard"] }, opponent: { table: ["Ash Guard"] } }, moves = ["play Brew > Martyr"];
    const guards = (power: number) => ({ "Ash Guard": { power }, "P2 Ash Guard": { power } });
    for (const responses of [true, false]) {
      const game = withCards(cards, { responses });
      passes(game, { start, moves, expect: { you: { table: 2 }, cards: guards(3) } });
      passes(game, { start, moves: [...moves, "end turn"], expect: { you: { table: ["Ash Guard"] }, cards: guards(3) } });
    }
    // A ghost lives until its health drops back, and then leaves another one: the turn never ends.
    const ghost = { ...fighter({ when: "dies", do: [{ create: "Ghost" }, { give: { health: 1 }, to: "it", until: "endOfTurn" }] }), health: 0, token: true };
    const haunted = withCards({ Ghost: ghost, Summon: trick({ create: "Ghost" }, { give: { health: 1 }, to: "it", until: "endOfTurn" }) });
    passes(haunted, { start: { you: { hand: ["Summon"] } }, moves: ["play Summon"], legal: ["end turn"], expect: { you: { table: 1 } } });
    passes(haunted, { start: { you: { hand: ["Summon"] } }, moves: ["play Summon", "end turn"], expect: { winner: "draw", ending: "step-limit" } });
  });
  it("keeps a change without an end until the card leaves play", () => {
    const game = withCards({ Train: trick({ give: { power: 2, health: 2 }, to: FIGHTER }) });
    const start = { you: { energy: 4, hand: ["Train", "Burn to Ash"], table: ["Ash Guard"] } };
    const kept = after(game, start, "play Train > Ash Guard", "pass", "end turn", "end turn").state;
    expect([numberOf(game, kept, "Ash Guard", "power"), numberOf(game, kept, "Ash Guard", "health")]).toEqual([5, 8]);
    const gone = after(game, start, "play Train > Ash Guard", "pass", "play Burn to Ash > Ash Guard").state;
    const [ref] = gone.sides[0].discard.filter((r) => game.battle.cards[gone.cards[r]!.def].name === "Ash Guard");
    expect([gone.cards[ref]!.given, num(game.battle, gone, ref, "power")]).toEqual([[], 3]);
  });
  it("fixes the cards of a change that is given once, and reads an ongoing one again and again", () => {
    const cards = { Rally: trick({ give: { power: 1 }, to: YOURS, until: "endOfTurn" }), Drum: fighter({ always: true, give: { power: 1 }, to: YOURS }) };
    const game = withCards(cards), pup = { you: { energy: 1, hand: ["Rally", "Cinder Pup"], table: ["Ash Guard"] } };
    const once = after(game, pup, "play Rally", "play Cinder Pup").state;
    expect([numberOf(game, once, "Ash Guard", "power"), numberOf(game, once, "Cinder Pup", "power")]).toEqual([4, 2]);
    const drum = after(game, { you: { ...pup.you, hand: ["Cinder Pup"], table: ["Ash Guard", "Drum"] } }, "play Cinder Pup").state;
    expect([numberOf(game, drum, "Drum", "power"), numberOf(game, drum, "Cinder Pup", "power")]).toEqual([2, 3]);
  });
  it("adds changes up: several of the same card, those of both kinds, and those of several sources", () => {
    const start = { you: { energy: 2, hand: ["Flare Up", "Flare Up"], table: ["Torch Bearer", "Torch Bearer", "Torch Bearer", "Ash Guard"] }, opponent: { table: ["Ash Guard"] } };
    const moves = ["play Flare Up > Ash Guard", "play Flare Up > Ash Guard"];
    passes(arena, { start, expect: { cards: { "Torch Bearer": { power: 3 }, "Torch Bearer #3": { power: 3 }, "Ash Guard": { power: 6 }, "P2 Ash Guard": { power: 3 } } } });
    passes(arena, { start, moves, expect: { cards: { "Ash Guard": { power: 10 } } } });
    passes(arena, { start, moves: [...moves, "end turn"], expect: { cards: { "Ash Guard": { power: 6 } } } });
  });
  it("asks for a condition again whenever something has changed", () => {
    const cards = {
      Sulker: fighter({ while: { you: { life: { atMost: 15 } } }, give: { power: 2 } }), Sting: trick({ damage: 5, to: "you" }),
      Social: fighter({ while: { count: { of: "you", other: true }, atLeast: 1 }, give: { power: 2 } }), Shout: trick({ create: "Ember" }),
    };
    for (const responses of [true, false]) {
      const game = withCards(cards, { responses }), start = { you: { hand: ["Sting", "Shout"], table: ["Sulker"] }, opponent: { table: ["Social"] } };
      passes(game, { start, expect: { cards: { Sulker: { power: 1 }, "P2 Social": { power: 1 } } } });
      passes(game, { start, moves: ["play Sting"], expect: { cards: { Sulker: { power: 3 } } } });
      passes(game, { start: { you: { hand: ["Shout"], table: ["Social"] } }, moves: ["play Shout"], expect: { cards: { Social: { power: 3 } } } });
      const { state } = after(game, start), s = copy(state), [ref] = s.sides[0].table;
      expect(num(game.battle, s, ref, "damage") + num(game.battle, s, ref, "power")).toBe(1);
      change(s, ref, { owner: 1 });                                                // whoever changes a card needn't think of what was remembered
      expect(s._now).toBeUndefined();
    }
  });
  it("destroys a card once its damage reaches its lowered health", () => {
    const game = withCards({ Wither: trick({ give: { health: -2 }, to: FIGHTER, until: "endOfTurn" }), Shield: fighter({ always: true, give: { health: 1 }, to: { each: { of: "you", other: true } } }) });
    const wither = (damage: number) => ({ start: { you: { hand: ["Wither"] }, opponent: { table: [{ card: "Ash Guard", damage }] } }, moves: ["play Wither > P2 Ash Guard"] });
    passes(game, { ...wither(3), expect: { opponent: { table: 1 } } });
    passes(game, { ...wither(4), expect: { opponent: { table: 0 } } });
    // Without the shield the pup falls, too.
    const start = { you: { energy: 2, hand: ["Fire Dart"] }, opponent: { table: ["Shield", { card: "Cinder Pup", damage: 1 }, "Cinder Pup"] } };
    passes(game, { start, moves: ["play Fire Dart > P2 Shield"], expect: { opponent: { table: ["Cinder Pup"], discard: 2 } } });
  });
  it("gives a number only to cards that have it", () => {
    const game = withCards({ Wall: trick({ give: { defence: 2 }, to: FIGHTER }, { destroy: { each: { defence: { atLeast: 0 } } } }) });
    passes(game, { start: { you: { hand: ["Wall"], table: ["Ash Guard"] } }, moves: ["play Wall > Ash Guard"], expect: { you: { table: 1 } } });
  });
  it("counts a card once for each source, even if several of its picks mean it", () => {
    const others = { each: { of: "you", type: "fighter", other: true } }, ready = { each: { of: "you", ready: true } };
    const power = (to: unknown, ...table: unknown[]) => {
      const game = withCards({ Band: fighter({ always: true, give: { power: 1 }, to }) });
      const { state } = after(game, { you: { table: ["Ash Guard", ...table] } });
      return state.sides[0].table.map((ref) => num(game.battle, state, ref, "power"));
    };
    expect(power(["this", others], "Band")).toEqual([4, 2]);
    expect(power(["this", others], "Band", "Band")).toEqual([5, 3, 3]);
    expect(power([others, ready], "Band", { card: "Band", ready: false })).toEqual([5, 3, 2]);
    expect(power(["this", ready], "Band", { card: "Band", ready: false })).toEqual([5, 3, 2]);
    expect(power([others, "this", ready, YOURS], "Band")).toEqual([4, 2]);
  });
  it("looks at numbers that a change asks for after all changes that ask for none, in whatever order the cards came", () => {
    const proud = fighter({ while: { count: { of: "you", power: { atLeast: 4 } }, atLeast: 1 }, give: { power: 3, keywords: ["swift"] } });
    const strong = fighter({ always: true, give: { health: 1 }, to: { each: { power: { atLeast: 4 } } } });
    const game = withCards({ Proud: proud, Strong: strong });
    const numbers = (table: string[]) => {
      const { state } = after(game, { you: { table } });
      return ["Proud", "Ash Guard", "Strong"].map((name) => [numberOf(game, state, name, "power"), numberOf(game, state, name, "health")]);
    };
    // Torch Bearer makes Ash Guard a 4. Proud gets its 3 for that, but only Ash Guard gets health: such changes don't see each other.
    for (const table of [["Proud", "Ash Guard", "Strong", "Torch Bearer"], ["Torch Bearer", "Strong", "Ash Guard", "Proud"]]) expect(numbers(table)).toEqual([[5, 1], [4, 7], [2, 1]]);
    expect(numbers(["Proud", "Ash Guard", "Strong"])).toEqual([[1, 1], [3, 6], [1, 1]]);
    passes(game, { start: { you: { table: ["Proud", "Smoulder Giant"], deck: [] } }, moves: ["attack with Proud"], expect: { opponent: { life: 16 }, cards: { Proud: { ready: true } } } });
  });
});

describe("battle: keywords that a card was given", () => {
  const keywords = {
    swift: ember().keywords.swift,
    vengeful: { when: "dies", do: [{ damage: 2, to: "opponent" }] },
    crafty: { pay: { energy: 1 }, do: [{ gainLife: 1 }] },
    frail: { asSoonAs: { each: { of: "opponent", ready: false } }, do: [{ destroy: "it" }] },
    sturdy: { always: true, give: { health: 2 } },
    leading: { always: true, give: { keywords: ["sturdy"] }, to: { each: { of: "you", other: true } } },
  };
  const teach = (keyword: string) => trick({ give: { keywords: [keyword] }, to: FIGHTER, until: "endOfTurn" });
  const cards = Object.fromEntries(Object.keys(keywords).map((k) => [`Learn ${k}`, teach(k)]));
  const game = withCards({ ...cards, Crafter: fighter({ pay: { tap: "this" }, do: [{ gainLife: 5 }] }) }, { keywords });
  it("sets off what they do, even as the card dies, and only while it has them", () => {
    const start = { you: { energy: 2, hand: ["Learn vengeful", "Fire Dart"], table: ["Cinder Pup", "Cinder Pup"] } };
    passes(game, { start, moves: ["play Learn vengeful > Cinder Pup", "pass", "play Fire Dart > Cinder Pup"], expect: { opponent: { life: 18 } } });
    passes(game, { start, moves: ["play Learn vengeful > Cinder Pup", "pass", "play Fire Dart > Cinder Pup #2"], expect: { opponent: { life: 20 } } });
    const later = { ...start, you: { ...start.you, energy: 0 } };
    passes(game, { start: later, moves: ["play Learn vengeful > Cinder Pup", "end turn", "end turn", "play Fire Dart > Cinder Pup"], expect: { opponent: { life: 20 } } });
  });
  it("destroys at the same moment all that a rule finds, whatever their order", () => {
    const teacher = fighter({ always: true, give: { keywords: ["vengeful"] }, to: { each: { of: "you", type: "fighter", other: true } } });
    const all = { damage: 1, to: { each: { type: "fighter" } } };
    const school = withCards({ Teacher: teacher, Blaze: trick(all), Zap: trick({ damage: 1, to: FIGHTER }, all), Moth: { ...fighter(), health: 2 } }, { keywords });
    const life = (card: string, table: string[], move = `play ${card}`) => after(school, { you: { hand: [card], table } }, move).state.sides[1].life;
    expect([life("Blaze", ["Teacher", "Cinder Pup"]), life("Blaze", ["Cinder Pup", "Teacher"])]).toEqual([18, 18]);
    expect(life("Blaze", ["Cinder Pup", "Teacher", "Cinder Pup"])).toBe(16);
    // So it makes no difference which of two like cards on either side of the teacher is hit, and one is offered.
    const start = { you: { hand: ["Zap"], table: ["Moth", "Teacher", "Moth"] } }, { state, legal } = after(school, start);
    expect(legal.filter((t) => t.startsWith("play"))).toEqual(["play Zap > Moth", "play Zap > Teacher"]);
    const [first, , last] = state.sides[0].table, [zap] = state.sides[0].hand;
    const lives = [first, last].map((ref) => (school.applyMove(state, { k: "play", ref: zap, targets: [ref] }) as BState).sides[1].life);
    expect(lives).toEqual([18, 18]);
  });
  it("does the rest of such a rule once for each card, for its owner", () => {
    const rule = (...effects: object[]) => withCards({ Blaze: trick({ damage: 1, to: { each: { type: "fighter" } } }) }, { keywords, gameRules: [{ asSoonAs: ember().gameRules[0].asSoonAs, do: effects }] });
    const start = { you: { hand: ["Blaze"], table: ["Cinder Pup", "Ash Guard", "Cinder Pup"] }, opponent: { table: ["Cinder Pup"] } }, moves = ["play Blaze"];
    const expected = { you: { life: 18, hand: 2, table: ["Ash Guard"], discard: 3 }, opponent: { life: 19, hand: 1, discard: 1 } };
    const each = [{ draw: 1 }, { damage: 1, to: "you" }];
    passes(rule({ destroy: "it" }, ...each), { start, moves, expect: expected });
    passes(rule(...each, { destroy: { each: { type: "fighter", damage: { atLeast: "health" } } } }), { start, moves, expect: expected });
    // "it" is for each what the effect before dealt with for them.
    const { state } = after(rule({ destroy: "it" }, { create: "Cinder Pup" }, { give: { power: 1 }, to: "it" }), start, ...moves);
    expect(state.sides.map((side) => side.table.map((ref) => state.cards[ref]!.given.length))).toEqual([[0, 1, 1], [1]]);
  });
  it("counts the first time in a turn from its start, not from when the keyword came", () => {
    const restless = withCards({}, { combat: { tapToAttack: false, who: { ready: null } } });
    const start = { you: { energy: 1, table: [{ card: "Ash Guard", ready: false }], hand: ["Flare Up"] } };
    const ready = (value: boolean) => ({ cards: { "Ash Guard": { ready: value } } });
    passes(restless, { start, moves: ["play Flare Up > Ash Guard", "attack with Ash Guard"], expect: ready(true) });
    passes(restless, { start, moves: ["attack with Ash Guard", "pass", "pass", "play Flare Up > Ash Guard", "attack with Ash Guard"], expect: ready(false) });
  });
  it("counts a keyword once, however often a card has it", () => {
    const start = (keyword: string) => ({ you: { energy: 2, hand: [keyword, keyword, "Fire Dart"], table: ["Cinder Pup"] } });
    const twice = (keyword: string) => [`play ${keyword} > Cinder Pup`, "pass", `play ${keyword} > Cinder Pup`, "pass"];
    passes(game, { start: start("Learn vengeful"), moves: [...twice("Learn vengeful"), "play Fire Dart > Cinder Pup"], expect: { opponent: { life: 18 } } });
    const { legal } = after(game, start("Learn crafty"), ...twice("Learn crafty"));
    const born = withCards({ ...cards, Smith: { ...fighter(), keywords: ["crafty"] } }, { keywords });
    expect(after(born, { you: { energy: 1, hand: ["Learn crafty"], table: ["Smith"] } }, "play Learn crafty > Smith", "pass").legal).toEqual(["use Smith", "attack with Smith", "end turn"]);
    expect(legal.filter((t) => t.startsWith("use"))).toEqual(["use Cinder Pup"]);
  });
  it("lets their abilities be used, numbered after the card's own", () => {
    const start = { you: { energy: 1, hand: ["Learn crafty"], table: ["Crafter"] } };
    passes(game, { start, moves: ["play Learn crafty > Crafter", "use Crafter (2)"], legal: ["use Crafter"], notLegal: ["use Crafter (2)"], expect: { you: { life: 21, energy: 0 } } });
  });
  it("applies the rules and the changes that they bring, and passes them on", () => {
    const start = { you: { hand: ["Learn frail", "Learn sturdy", "Learn leading"], table: ["Cinder Pup", "Ash Guard"] }, opponent: { table: [{ card: "Ash Guard", ready: false }] } };
    passes(game, { start, moves: ["play Learn frail > Cinder Pup"], expect: { opponent: { table: 0 }, you: { table: 2 } } });
    passes(game, { start, moves: ["play Learn sturdy > Cinder Pup"], expect: { cards: { "Cinder Pup": { health: 3 }, "Ash Guard": { health: 6 } } } });
    passes(game, { start, moves: ["play Learn leading > Cinder Pup"], expect: { cards: { "Cinder Pup": { health: 1 }, "Ash Guard": { health: 8 }, "P2 Ash Guard": { health: 6 } } } });
    // Two leaders teach each other as well.
    const led = withCards({ Leader: { ...fighter(), keywords: ["leading"] } }, { keywords });
    passes(led, { start: { you: { table: ["Leader", "Ash Guard"] } }, expect: { cards: { Leader: { health: 1 }, "Ash Guard": { health: 8 } } } });
    passes(led, { start: { you: { table: ["Leader", "Leader", "Leader", "Ash Guard"] } }, expect: { cards: { Leader: { health: 3 }, "Leader #2": { health: 3 }, "Leader #3": { health: 3 }, "Ash Guard": { health: 8 } } } });
  });
  it("keeps like cards apart if one was given something, or if a trigger that was given stands between them", () => {
    const vengeful = withCards({ ...cards, "Bad Pup": fighter({ when: "dies", do: [{ damage: 1, to: "you" }] }) }, { keywords });
    const darts = (table: string[], ...moves: string[]) => after(vengeful, { you: { energy: 2, hand: ["Fire Dart", "Learn vengeful"], table } }, ...moves)
      .legal.filter((t) => t.startsWith("play Fire Dart > ")).map((t) => t.slice(17)).slice(2);
    expect(darts(["Cinder Pup", "Cinder Pup", "Cinder Pup"], "play Learn vengeful > Cinder Pup", "pass")).toEqual(["Cinder Pup", "Cinder Pup #2"]);
    expect(darts(["Bad Pup", "Ash Guard", "Bad Pup"])).toEqual(["Bad Pup", "Ash Guard"]);
    expect(darts(["Bad Pup", "Ash Guard", "Bad Pup"], "play Learn vengeful > Ash Guard", "pass")).toEqual(["Bad Pup", "Ash Guard", "Bad Pup #2"]);
  });
});

describe("battle: attacks and changes in play", () => {
  const others = { each: { of: "you", type: "fighter", other: true } };
  it.each<[unknown]>([[others], [["this", others]], [[{ each: { ready: true } }, others, "this"]]])("ends loops quickly among cards that change %j", (to) => {        // within the time a test may take
    const crowd = { count: { of: "you", attacking: true, other: true }, atLeast: 1 };
    const echo = { ...fighter({ when: "enters", do: [{ create: "Echo" }] }, { always: true, give: { power: 1, health: 1, keywords: ["swift"] }, to }, { while: crowd, give: { power: 1 }, to }), token: true };
    const game = withCards({ Echo: echo, Shout: trick({ create: "Echo" }) });
    const start = { you: { hand: ["Shout"] }, opponent: { energy: 2, hand: ["Fire Dart"] } };
    passes(game, { start, moves: ["play Shout"], expect: { winner: "draw", ending: "step-limit" } });
  });
  it("remembers current numbers only for the state they belong to", () => {
    const rng = makeRng(5), fresh = (s: BState): BState => JSON.parse(plain(s));
    let s = arena.initialState();
    for (let i = 0; i < 400 && arena.actor(s) !== null; i++) {
      for (const ref of [...s.sides[0].table, ...s.sides[1].table]) for (const n of ["power", "health"]) {
        expect(num(arena.battle, s, ref, n)).toBe(num(arena.battle, fresh(s), ref, n));
      }
      s = arena.applyMove(s, pick(rng, arena.legalMoves(s)));
    }
    expect(s.turn).toBeGreaterThan(5);
  });
});
