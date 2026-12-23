import { describe, expect, it } from "vitest";
import type { ZonesView } from "../src/core/game.js";
import { makeRng } from "../src/core/rng.js";
import { mergePatch } from "../src/experiments/experiment.js";
import { checkBattle, issueText } from "../src/games/battle/check.js";
import { exampleGame } from "../src/games/battle/blocks/example.js";
import { createBattle, type BattleGame } from "../src/games/battle/engine.js";
import { battleFamily } from "../src/games/battle/family.js";
import { readCard } from "../src/games/battle/english.js";
import { startPosition } from "../src/games/battle/scenario.js";
import type { BState } from "../src/games/battle/state.js";
import { cardsIn, expectScenarios, load, move, plain, playTexts, raw, statesOf } from "./battle-helpers.js";
import { checkClicks, checkNoLeak, checkTexts } from "./conformance.js";

/** Attacks of all creatures together, blockers, and cards that join an attack. What the words of the format mean one by one is in the blocks' examples. */

const LANDS = "rulesets/battle/lands-and-creatures";
const charm = (...list: object[]) => ({ type: "charm", cost: {}, do: list });
const creature = (power: number, health: number, more: object = {}) => ({ type: "creature", cost: {}, power, health, ...more });
const SWAP = {
  takes: "cost", from: "hand", timing: "anytime",
  pay: ["$cost", { return: { choose: { of: "you", type: "creature", attacking: true, defended: false } } }],
  do: [{ move: "this", to: "table", tapped: true, attacking: "same" }],
};
const TARGET = { target: { type: "creature" } };
const CARDS = {
  Ox: creature(5, 5), Rat: creature(1, 1), Cub: creature(2, 2), Wall: creature(0, 4), Hawk: creature(2, 1, { keywords: ["soaring"] }),
  Herald: creature(1, 1, { abilities: [{ when: "attacks", do: [{ gainLife: 1 }] }] }),
  Heir: creature(1, 1, { abilities: [{ when: "dies", do: [{ gainLife: 1 }] }] }),
  Thief: creature(1, 1, { abilities: [{ when: "hits", do: [{ gainLife: 1 }] }] }),
  Shade: creature(3, 1, { keywords: [{ swap: { moon: 1 } }] }),
  Zap: charm({ destroy: TARGET }), Nudge: charm({ damage: 1, to: TARGET }), Rope: charm({ tap: TARGET }),
  Wings: charm({ give: { keywords: ["soaring"] }, to: TARGET, until: "endOfTurn" }), Grow: charm({ give: { power: 2 }, to: TARGET, until: "endOfTurn" }),
};
const PATCH = { keywords: { swap: SWAP }, cards: CARDS };
const rulesWith = (patch: object = {}) => load(LANDS, mergePatch(PATCH, patch) as object);
const game = createBattle(rulesWith());

interface Play { you?: object; opponent?: object; moves: string[]; legal?: string[]; notLegal?: string[]; expect?: object }
/** Each begins as the first player can choose attackers. */
const plays = (list: Record<string, Play>, patch?: object) => expectScenarios(patch ? rulesWith(patch) : game.rules,
  Object.entries(list).map(([name, { you, opponent, ...rest }]) => ({ name, start: { phase: "combat", you, opponent }, ...rest })));
const at = (g: BattleGame, start: object, ...moves: string[]) => {
  const { state, legal } = playTexts(g, moves, 1, startPosition(g, { phase: "combat", ...start }));
  return { state: state as BState, legal, player: g.actor(state) };
};
const legal = (start: object, ...moves: string[]) => at(game, start, ...moves).legal;
const phase = (g: BattleGame, s: BState) => `${s.turn} ${g.battle.phases[s.phase]?.name}`;

describe("attacking together", () => {
  it("chooses from left to right, cards that are alike once, until the player is done", () => {
    const start = { you: { table: ["Cub", "Ox", "Cub", "Rat"] } };
    expect(legal(start)).toEqual(["attack with Cub", "attack with Ox", "attack with Rat", "go to second main"]);
    expect(legal(start, "attack with Cub")).toEqual(["attack with Ox", "attack with Cub #2", "attack with Rat", "done"]);
    expect(legal(start, "attack with Ox")).toEqual(["attack with Cub #2", "attack with Rat", "done"]);
    const all = at(game, start, "attack with Cub #2".replace(" #2", ""), "attack with Ox", "done");
    expect(all.state.sides[1].life).toBe(13);
    expect(at(game, start, "attack with Rat").state.sides[1].life).toBe(19);
  });
  it("taps the attackers and sets off \"attacks\" once all are chosen", () => {
    const start = { you: { table: ["Herald", "Herald"], life: 5 } }, one = at(game, start, "attack with Herald");
    expect([one.state.sides[0].life, one.state.happened, one.state.cards.map((c) => c!.ready)]).toEqual([5, [], [true, true]]);
    const done = at(game, start, "attack with Herald", "done");
    expect([done.state.sides[0].life, done.state.cards.map((c) => c!.ready)]).toEqual([6, [false, true]]);
    expect(at(game, start, "attack with Herald", "attack with Herald #2").state.sides[0].life).toBe(7);
  });
  it("asks a player who can only answer in the phase as for any answer: they pass", () => {
    const start = { you: { table: [{ card: "Ox", ready: false }], hand: ["Zap"] } }, { state, legal: moves } = at(game, start);
    expect(moves).toEqual(["play Zap > Ox", "pass"]);
    const imagined = game.determinize!(game.observe!(state, 0), 0, makeRng(1));
    expect(game.legalMoves(imagined).map((m) => game.moveToString(imagined, m))).toEqual(moves);
  });
  it("happens once in a phase, even if a card could attack again", () => {
    const start = { you: { table: [{ card: "Tower Sentinel" }, "Ox"] } }, after = at(game, start, "attack with Tower Sentinel", "done");
    expect([phase(game, after.state), after.legal]).toEqual(["1 second main", ["end turn"]]);
    // In the next phase of attacks it can, and in the player's next turn.
    const twice = createBattle(rulesWith({ turn: [{ phase: "main", act: true }, { phase: "combat", combat: true }, { phase: "again", combat: true }] }));
    expect(at(twice, start, "attack with Tower Sentinel", "done").legal).toEqual(["attack with Tower Sentinel", "attack with Ox", "end turn"]);
  });
  it("asks nobody if nothing can attack", () => {
    const g = game, to = (table: unknown[], more: object = {}) => phase(g, playTexts(g, ["go to combat"], 1, startPosition(g, { you: { table }, ...more })).state);
    expect(to([])).toBe("2 main");
    expect(to([{ card: "Ox", ready: false }, { card: "Cub", new: true }])).toBe("2 main");
    expect(to(["Cub"])).toBe("1 combat");
    // Who could answer is still asked.
    expect(phase(g, playTexts(g, ["go to combat", "pass"], 1, startPosition(g, { opponent: { hand: ["Nudge"], table: ["Rat"] } })).state)).toBe("1 combat");
  });
  it("doesn't ask once more after the last window of an attack", () => {
    const start = { you: { table: ["Rat"] }, opponent: { hand: ["Nudge"], table: ["Ox"] } };
    const asked = at(game, start, "attack with Rat", "pass", "done", "pass", "pass");
    expect(phase(game, asked.state)).toBe("1 second main");
  });
  it("lets both players do something first or when nobody attacks", () => {
    const start = { you: { table: ["Rat"], hand: ["Grow"] }, opponent: { hand: ["Nudge"] } };
    expect(legal(start)).toEqual(["play Grow > Rat", "attack with Rat", "go to second main"]);
    expect(at(game, start, "go to second main")).toMatchObject({ player: 1, legal: ["play Nudge > P1 Rat", "pass"] });
    expect(phase(game, at(game, start, "go to second main", "pass").state)).toBe("1 second main");
  });
  it("can attack cards, too, if the game says so", () => {
    const patch = { combat: { canAttack: ["opponent", { type: "creature" }] } }, g = createBattle(rulesWith(patch));
    const start = { you: { table: ["Cub", "Rat"] }, opponent: { table: ["Ox", "Rat"] } };
    expect(at(g, start).legal.slice(0, 3)).toEqual(["attack with Cub", "attack with Cub > P2 Ox", "attack with Cub > P2 Rat"]);
    plays({
      "both hit it": { ...start, moves: ["attack with Cub > P2 Ox", "attack with Rat > P2 Ox"], expect: { opponent: { life: 20 }, cards: { "P2 Ox": { damage: 3 }, Cub: { damage: 0 } } } },
      "one each": { ...start, moves: ["attack with Cub > P2 Rat", "attack with Rat"], expect: { opponent: { life: 19, table: ["Ox"] } } },
      "it is gone": {
        you: { table: ["Cub", "Rat"], hand: ["Zap"] }, opponent: { table: ["Rat"] },
        moves: ["attack with Cub > P2 Rat", "attack with Rat", "play Zap > P2 Rat"], expect: { opponent: { life: 19 } },
      },
      "it blocks another": {
        ...start, moves: ["attack with Cub > P2 Ox", "attack with Rat", "block with Ox > P1 Rat"],
        expect: { you: { table: ["Cub"] }, opponent: { life: 20 }, cards: { "P2 Ox": { damage: 3 } } },
      },
    }, patch);
  });
});

describe("blocking", () => {
  const guards = { opponent: { table: ["Cub", "Cub", "Wall"] } };
  it("chooses from left to right what each card blocks, cards that are alike once", () => {
    const start = { you: { table: ["Ox", "Rat", "Rat"] }, ...guards }, attack = ["attack with Ox", "attack with Rat", "attack with Rat #2"];
    expect(at(game, start, ...attack)).toMatchObject({
      player: 1, legal: ["block with Cub > P1 Ox", "block with Cub > P1 Rat", "block with Wall > P1 Ox", "block with Wall > P1 Rat", "done"],
    });
    expect(legal(start, ...attack, "block with Cub > P1 Rat"))
      .toEqual(["block with Cub #2 > P1 Ox", "block with Cub #2 > P1 Rat", "block with Cub #2 > P1 Rat #2", "block with Wall > P1 Ox", "block with Wall > P1 Rat", "block with Wall > P1 Rat #2", "done"]);
    expect(legal(start, ...attack, "block with Wall > P1 Rat")).toEqual(["end turn"]);
    // Attackers that differ only in what waits for them, or in what blocks them, aren't alike.
    expect(at(game, { you: { table: ["Rat", "Rat"] }, opponent: { table: [{ card: "Cub", ready: false }] } }, "attack with Rat", "done").legal).toEqual(["end turn"]);
  });
  it("deals the damage in the order of the blockers: enough for the first, then the next, the rest to the last", () => plays({
    "all three": { you: { table: ["Ox"] }, ...guards, moves: ["attack with Ox", "block with Cub > P1 Ox", "block with Cub #2 > P1 Ox", "block with Wall > P1 Ox"], expect: { opponent: { table: ["Wall"], life: 20 }, cards: { "P2 Wall": { damage: 1 }, Ox: { damage: 4 } } } },
    "the last gets all that is left": { you: { table: ["Ox"] }, opponent: { table: ["Wall", "Rat"] }, moves: ["attack with Ox", "block with Wall > P1 Ox"], expect: { opponent: { table: ["Rat"] } } },
    "none is left for the last": { you: { table: ["Cub"] }, opponent: { table: ["Wall", "Rat"] }, moves: ["attack with Cub", "block with Wall > P1 Cub", "block with Rat > P1 Cub"], expect: { opponent: { table: ["Wall", "Rat"] }, cards: { "P2 Wall": { damage: 2 }, Cub: { damage: 1 } } } },
    "less for a damaged one": { you: { table: ["Ox"] }, opponent: { table: [{ card: "Wall", damage: 3 }, "Wall"] }, moves: ["attack with Ox", "block with Wall > P1 Ox", "block with Wall #2 > P1 Ox"], expect: { opponent: { table: 0 } } },
  }));
  it("gives all of it to a card that no damage destroys, and does nothing with a power of 0", () => {
    const land = { types: { creature: { stats: ["power", "health"] } }, cards: { Rock: { type: "creature", cost: {}, power: 1 } } };
    plays({
      "no limit": { you: { table: ["Ox"] }, opponent: { table: ["Rock", "Rat"] }, moves: ["attack with Ox", "block with Rock > P1 Ox", "block with Rat > P1 Ox"], expect: { opponent: { table: ["Rock", "Rat"] }, cards: { "P2 Rock": { damage: 5 }, Ox: { damage: 2 } } } },
      "nothing to deal": { you: { table: ["Wall"] }, moves: ["attack with Wall"], expect: { opponent: { life: 20 } } },
    }, land);
  });
  it("hits both sides at once, and only unblocked attackers hit", () => plays({
    "both die": { you: { table: ["Heir"], life: 5 }, opponent: { table: ["Heir"], life: 5 }, moves: ["attack with Heir", "block with Heir > P1 Heir"], expect: { you: { life: 6, table: 0 }, opponent: { life: 6, table: 0 } } },
    "blocked": { you: { table: ["Thief"], life: 5 }, opponent: { table: ["Wall"] }, moves: ["attack with Thief", "block with Wall > P1 Thief"], expect: { you: { life: 5 }, opponent: { life: 20 } } },
    "not blocked": { you: { table: ["Thief", "Thief"], life: 5 }, opponent: { table: ["Wall"] }, moves: ["attack with Thief", "attack with Thief #2", "block with Wall > P1 Thief"], expect: { you: { life: 6 }, opponent: { life: 19 } } },
  }));
  it("keeps an attacker blocked if its blocker has gone, or is tapped by then", () => {
    const start = { you: { table: ["Ox"], hand: ["Zap", "Rope"] }, opponent: { table: ["Cub"] } }, blocked = ["attack with Ox", "pass", "block with Cub > P1 Ox"];
    plays({
      "gone": { ...start, moves: [...blocked, "play Zap > P2 Cub"], expect: { opponent: { life: 20 }, cards: { Ox: { damage: 0 } } } },
      "tapped": { ...start, moves: [...blocked, "play Rope > P2 Cub"], expect: { opponent: { life: 20, table: 0 }, cards: { Ox: { damage: 2 } } } },
      "one of two": { ...start, opponent: { table: ["Cub", "Wall"] }, moves: [...blocked, "block with Wall > P1 Ox", "play Zap > P2 Cub"], expect: { opponent: { table: 0 }, cards: { Ox: { damage: 0 } } } },
    });
  });
  it("goes on without an attacker that leaves, and is over with the last one", () => {
    const start = { you: { table: ["Ox", "Rat"] }, opponent: { table: ["Cub"], hand: ["Zap"] } }, attack = ["attack with Ox", "attack with Rat"];
    plays({
      "before the blocks": { ...start, moves: [...attack, "play Zap > P1 Ox"], legal: ["block with Cub > P1 Rat", "done"], notLegal: ["block with Cub > P1 Ox"], expect: { opponent: { life: 19 } } },
      "after them": { ...start, moves: [...attack, "pass", "block with Cub > P1 Ox", "play Zap > P1 Ox"], expect: { opponent: { life: 19 }, cards: { "P2 Cub": { damage: 0 } } } },
    });
    const last = at(game, { ...start, you: { table: ["Rat"] } }, "attack with Rat", "play Zap > P1 Rat");
    expect([last.state.combat, last.legal, phase(game, last.state)]).toEqual([null, ["end turn"], "1 second main"]);
  });
  it("asks for no blocker if none can, and only cards that can defend", () => {
    const start = { you: { table: ["Hawk", "Rat"] }, opponent: { table: ["Cub", { card: "Hawk", ready: false }] } };
    expect(at(game, start, "attack with Hawk", "done")).toMatchObject({ player: 0, legal: ["end turn"] });
    expect(legal(start, "attack with Hawk", "attack with Rat")).toEqual(["block with Cub > P1 Rat", "done"]);
  });
  it("goes by what the attacker and the blocker are when they are chosen", () => {
    const start = { you: { table: ["Rat"], hand: ["Wings"] }, opponent: { table: ["Cub", "Hawk"] } }, taken = { ...start, you: { table: ["Rat"] }, opponent: { table: ["Cub"], hand: ["Wings"] } };
    expect(legal(start, "attack with Rat", "play Wings > Rat")).toEqual(["block with Hawk > P1 Rat", "done"]);
    // Too late: it is blocked already.
    expect(at(game, start, "attack with Rat", "pass", "block with Cub > P1 Rat", "done", "play Wings > Rat").state.sides[1].life).toBe(20);
    expect(legal({ ...taken, you: { table: ["Hawk"] } }, "attack with Hawk", "play Wings > Cub")).toEqual(["block with Cub > P1 Hawk", "done"]);
  });
  it("adds up what several changes say about who can't defend", () => {
    const sneaky = { always: true, give: { cannot: { "be defended": { by: { power: { atLeast: 2 } } } } } };
    plays({
      "neither": { you: { table: ["Sneak"] }, opponent: { table: ["Rat", "Cub", "Hawk", "Moth"] }, moves: ["attack with Sneak"], legal: ["block with Moth > P1 Sneak", "done"], notLegal: ["block with Rat > P1 Sneak", "block with Cub > P1 Sneak", "block with Hawk > P1 Sneak"] },
      "to others, for a turn": { you: { table: ["Rat"], hand: ["Veil"] }, opponent: { table: ["Rat", "Cub"] }, moves: ["play Veil > Rat", "attack with Rat"], legal: ["block with Rat > P1 Rat", "done"], notLegal: ["block with Cub > P1 Rat"] },
      "to all": { you: { table: ["Banner", "Rat"] }, opponent: { table: ["Rat", "Cub"] }, moves: ["attack with Banner", "attack with Rat"], legal: ["block with Rat > P1 Rat", "block with Cub > P1 Banner"], notLegal: ["block with Cub > P1 Rat"] },
    }, { cards: {
      Moth: creature(1, 1, { keywords: ["soaring"] }), Sneak: creature(1, 1, { keywords: ["soaring"], abilities: [sneaky] }), Veil: charm({ give: sneaky.give, to: TARGET, until: "endOfTurn" }),
      Banner: creature(1, 1, { abilities: [{ ...sneaky, to: { each: { of: "you", type: "creature", other: true } } }] }),
    } });
  });
});

describe("a card that joins an attack", () => {
  const attack = ["attack with Rat", "attack with Cub"], start = { you: { moon: 2, table: ["Rat", "Cub"], hand: ["Shade"] }, opponent: { table: ["Wall"] } };
  it("takes the place of one that nothing blocks, once blockers were chosen", () => {
    expect(legal({ ...start, opponent: {} }, ...attack)).toEqual(["use Shade [from hand]", "pass"]);                           // no blockers to choose: the next window
    plays({
      "not before the blocks": { ...start, opponent: { table: ["Wall"], hand: ["Zap"] }, moves: attack, notLegal: ["use Shade [from hand]"] },
      "only for the unblocked": { ...start, moves: [...attack, "block with Wall > P1 Rat", "use Shade [from hand]", "return Cub"], expect: { you: { hand: ["Cub"], table: ["Shade", "Rat"] }, opponent: { life: 17 }, cards: { Shade: { ready: false } } } },
      "not if all are blocked": { ...start, you: { moon: 2, table: ["Rat"], hand: ["Shade"] }, moves: ["attack with Rat", "block with Wall > P1 Rat"], notLegal: ["use Shade [from hand]"] },
    });
    expect(legal(start, ...attack, "done", "use Shade [from hand]")).toEqual(["return Rat", "return Cub"]);
  });
  it("comes into play, but hasn't attacked", () => plays({
    "enters": { ...start, moves: [...attack, "done", "use Shade [from hand]", "return Rat"], expect: { you: { life: 21, table: ["Cub", "Shade"] }, opponent: { life: 15 } } },
  }, { cards: { Shade: { abilities: [{ when: "enters", do: [{ gainLife: 1 }] }, { when: "attacks", do: [{ gainLife: 5 }] }] } } }));
  it("holds the attack while it waits, even if the returned card was the only one", () => {
    const alone = { you: { moon: 2, table: ["Rat"], hand: ["Shade"] }, opponent: { table: [{ card: "Cub", ready: false }], hand: ["Nudge"] } }, used = ["attack with Rat", "pass", "use Shade [from hand]", "return Rat"];
    const waits = at(game, alone, ...used);
    expect([waits.player, waits.state.combat?.attacks]).toEqual([1, []]);
    expect(at(game, alone, ...used, "pass", "pass").state.sides[1].life).toBe(17);
  });
  it("does nothing the second time if there is only the same card to use twice, and nothing if it has left the hand", () => {
    const again = ["done", "use Shade [from hand]", "return Rat", "use Shade [from hand]", "return Cub"];
    const { state } = at(game, start, ...attack, ...again);
    expect([cardsIn(game, state, 0, "table"), cardsIn(game, state, 0, "hand"), state.sides[1].life]).toEqual([["Shade"], ["Rat", "Cub"], 17]);
    const twice = at(game, { ...start, you: { ...start.you, hand: ["Shade", "Shade"] } }, ...attack, ...again);
    expect([cardsIn(game, twice.state, 0, "table"), cardsIn(game, twice.state, 0, "hand"), twice.state.sides[1].life]).toEqual([["Shade", "Shade"], ["Rat", "Cub"], 14]);
    // Or the first comes into play before the other is used.
    const both = at(game, { ...start, you: { ...start.you, hand: ["Shade", "Shade"] } }, ...attack, "done", "use Shade [from hand]", "return Rat", "pass", "use Shade [from hand]", "return Cub");
    expect([cardsIn(game, both.state, 0, "table"), both.state.sides[1].life]).toEqual([["Shade", "Shade"], 14]);
    // It has left play again before the first use happens: it doesn't come back from the discard pile.
    const g = createBattle(rulesWith({ cards: { Shade: { health: 0 } } })), gone = at(g, start, ...attack, ...again);
    expect([cardsIn(g, gone.state, 0, "discard"), cardsIn(g, gone.state, 0, "table"), gone.state.sides[1].life]).toEqual([["Shade"], [], 20]);
  });
  describe("with several in the hand", () => {
    const having = (n: number) => ({ you: { moon: 3, table: ["Rat", "Cub", "Ox"], hand: Array(n).fill("Shade") }, opponent: { hand: ["Ebb"] } });
    const all = ["attack with Rat", "attack with Cub", "attack with Ox"], use = "use Shade [from hand]";
    /** Which card a move uses, and where Play shows it. */
    const used = (g: BattleGame, s: BState) => {
      const m = g.legalMoves(s).find((x) => g.moveToString(s, x) === use) as { ref: number }, { card } = g.moveAnchors!(s, m as never), { zones } = g.view!(s, undefined, 0) as ZonesView;
      expect(zones[card!.zone].cards[card!.index]).toMatchObject({ name: "Shade" });
      expect(card!.index).toBe(s.sides[0].hand.indexOf(m.ref));
      checkClicks(g, [s]);
      return m.ref;
    };
    const waiting = (s: BState) => s.stack.map(({ f }) => f.self);
    it("uses three one after the other, and the first again only if none is left", () => {
      const three = at(game, having(3), ...all, use, "return Rat", use, "return Cub", use, "return Ox").state;
      expect([cardsIn(game, three, 0, "table"), three.sides[1].life]).toEqual([["Shade", "Shade", "Shade"], 11]);
      const two = at(game, having(2), ...all, use, "return Rat", use, "return Cub").state;
      expect(waiting(two)).toContain(used(game, two));
      expect(at(game, having(2), ...all, use, "return Rat", use, "return Cub", use, "return Ox").state.sides[1].life).toBe(14);
    });
    it("uses the one that the rival knows first, then one that they don't", () => {
      const s = at(game, having(3), ...all).state, [first] = s.sides[0].hand;
      s.cards[first] = { ...s.cards[first]!, known: 3 };
      expect(used(game, s)).toBe(first);
      const next = game.applyMove(game.applyMove(s, move(game, s, use)), { k: "choose", ref: s.sides[0].table[0] });
      expect(waiting(next)).toEqual([first]);
      expect(next.sides[0].hand).toContain(used(game, next));
      expect(used(game, next)).not.toBe(first);
      // Until it is used, the rival sees the same as if there were only one more card of any name.
      checkNoLeak(game, [s, next]);
    });
    it("goes by what still waits, whether the first was discarded or played since", () => {
      const g = createBattle(rulesWith({ cards: { Shade: { keywords: ["sudden", { swap: { moon: 1 } }] }, Drop: charm({ discard: 1 }) } }));
      const more = { ...having(2), you: { ...having(2).you, hand: ["Shade", "Shade", "Drop"] } };
      for (const away of [["play Shade"], ["play Drop", "pass", "discard Shade"]]) {
        const s = at(g, more, ...all, "pass", use, "return Rat", ...away).state;
        if (s.stack.length) expect(s.sides[0].hand).toContain(used(g, s));
        expect(waiting(s)).not.toContain(used(g, s));
      }
    });
  });
  it("just comes into play if what the other attacked has gone", () => {
    const g = createBattle(rulesWith({ combat: { canAttack: ["opponent", { type: "creature" }] } }));
    const s = at(g, { you: { moon: 1, table: ["Cub"], hand: ["Shade"] }, opponent: { table: ["Rat"], hand: ["Zap"] } }, "attack with Cub > P2 Rat", "pass", "done", "use Shade [from hand]", "return Cub", "play Zap > Rat").state;
    expect([cardsIn(g, s, 0, "table"), s.sides[1].life, s.combat]).toEqual([["Shade"], 20, null]);
  });
  it("can be blocked no more, and attacks what the other attacked", () => {
    const g = createBattle(rulesWith({ combat: { canAttack: ["opponent", { type: "creature" }] } }));
    const s = at(g, { you: { moon: 1, table: ["Cub"], hand: ["Shade"] }, opponent: { table: ["Ox"] } }, "attack with Cub > P2 Ox", "done", "use Shade [from hand]", "return Cub").state;
    expect([s.sides[1].life, s.cards.find((c) => g.battle.cards[c!.def].name === "Ox")!.damage]).toEqual([20, 3]);
  });
  it("comes too late after the damage: it is tapped in play", () => {
    const s = at(game, start, ...attack, "done", "pass", "use Shade [from hand]", "return Rat", "pass").state;
    expect([s.sides[1].life, cardsIn(game, s, 0, "table")]).toEqual([17, ["Cub", "Shade"]]);
    // Nor does it hit later, or attack once more.
    expect([s.combat, phase(game, s)]).toEqual([null, "1 second main"]);
  });
  it("is said once, with what it costs", () => expect(readCard(game.rules, "Shade")).toBe(
    "Shade. Creature, cost nothing, 3/1. Swap 1 moon (pay 1 moon and return an undefended attacking creature you have to its owner's hand: put this from your hand onto the table, tapped and attacking)."));
});

describe("putting cards onto the table", () => {
  const RISE = { move: { target: { of: "you", type: "creature", zone: "discard" } }, to: "table" };
  it("is coming into play, for a card that belongs there and isn't there yet", () => {
    const cards = { Rise: charm(RISE), Heap: charm({ move: { each: { of: "you", zone: "discard" } }, to: "table" }), Bell: creature(1, 1, { abilities: [{ when: "enters", do: [{ gainLife: 1 }] }] }), Again: charm({ move: TARGET, to: "table" }) };
    plays({
      "from the discard pile": { you: { hand: ["Rise"], discard: ["Bell", "Zap"] }, moves: ["play Rise > Bell"], notLegal: ["attack with Bell"], expect: { you: { table: ["Bell"], life: 21, discard: ["Zap", "Rise"] }, cards: { Bell: { ready: true, damage: 0 } } } },
      "each that can": { you: { hand: ["Heap"], discard: ["Bell", "Zap", "Bell"] }, moves: ["play Heap"], expect: { you: { table: ["Bell", "Bell"], life: 22, discard: ["Zap", "Heap"] } } },
      "it is there already": { you: { hand: ["Again"], table: [{ card: "Bell", ready: false }] }, moves: ["play Again > Bell"], expect: { you: { life: 20 }, cards: { Bell: { ready: false } } } },
    }, { cards });
    const rules = rulesWith({ cards });
    expect(readCard(rules, "Rise")).toBe("Rise. Charm, cost nothing. Put target creature in your discard pile onto the table.");
  });
});

const check = (patch: object, dir = LANDS) => {
  const { problems, warnings } = checkBattle(mergePatch(mergePatch(raw(dir), dir === LANDS ? PATCH : {}), patch));
  return { problems: problems.map(issueText), warnings: warnings.map(issueText) };
};
const usual = check({}).warnings;
const mine = (card: object) => ({ cards: { Mine: { type: "creature", cost: {}, power: 1, health: 1, ...card } } });
const swaps = (more: object, pay: object = SWAP.pay[1] as object) => mine({ abilities: [{ pay, from: "hand", do: [{ move: "this", to: "table", ...more }] }] });

describe("the check", () => {
  it.each<[string, object]>([
    ['cards › Mine › ability 1 › effect 1: "tapped" and "attacking" say how a card comes onto the table, so "to" is "table"', mine({ abilities: [{ when: "attacks", do: [{ move: "this", to: "hand", tapped: true }] }] })],
    ['cards › Mine › ability 1 › effect 1: "attacking": "same" is what a card attacked that was returned to pay for this, so the cost needs "return" with "attacking": true', swaps({ attacking: "same" }, { sun: 1 })],
    ['cards › Mine › ability 1 › effect 1: "attacking": "same" is what a card attacked that was returned to pay for this, so the cost needs "return" with "attacking": true', swaps({ attacking: "same" }, { return: { choose: {} } })],
    ['cards › Mine › ability 1 › return › choose › zone: only cards in play can be returned, so there is no "zone" to name', swaps({}, { return: { choose: { zone: "discard" } } })],
    ["cards › Mine › ability 1 › return › choose › of: only your own cards can be returned", swaps({}, { return: { choose: { of: "opponent" } } })],
    ['cards › Mine › ability 1 › pay › return: needs fields, like { "choose": … }', swaps({}, { return: "this" })],
  ])("refuses: %s", (message, patch) => {
    const { problems } = check(patch);
    expect(problems).toHaveLength(1);
    if (!/choose|pay/.test(message)) expect(problems).toEqual([message]);
  });
  it("finds nothing wrong with these cards", () => expect(usual).toEqual([]));
  const cannot = (by: object) => ({ always: true, give: { cannot: { "be defended": { by } } } });
  it.each<[string, object]>([
    ['cards › Mine › ability 1: this card can\'t attack ("who" in "combat" says which cards can), so nothing could defend against it anyway', mergePatch(mine({ tag: ["Rock"], abilities: [cannot({ power: 1 })] }), { combat: { who: { not: { tag: "Rock" } } } }) as object],
    ["cards › Mine › ability 1: no card that can defend is like that, so this changes nothing", mine({ abilities: [cannot({ type: "land" })] })],
  ])("warns: %s", (message, patch) => expect(check(patch).warnings.filter((w) => !usual.includes(w))).toEqual([message]));
  it("knows that cards hit which are put into an attack, though they can't attack", () => {
    const shade = (more: object = {}) => ({ combat: { who: { not: { tag: "Rock" } } }, cards: { Shade: { tag: ["Rock"], abilities: [{ when: "hits", do: [{ draw: 1 }] }, { when: "enters", do: [{ draw: 1 }] }], ...more } } });
    expect(check(shade()).warnings).toEqual([]);
    expect(check(shade({ keywords: null })).warnings).toEqual(['cards › Shade › ability 1: this card can\'t attack ("who" in "combat" says which cards can), so "hits" never happens']);
  });
  it("knows that such a card can be defended against, if it came before the blockers", () => {
    const eel = (cost: object) => ({ combat: { who: { not: { tag: "Rock" } } }, cards: { Eel: creature(2, 2, { tag: ["Rock"], abilities: [cannot({ type: "creature" }), { pay: cost, from: "hand", do: [{ move: "this", to: "table", attacking: "same" }] }] }) } });
    expect(check(eel({ return: { choose: { type: "creature", attacking: true } } })).warnings.filter((w) => w.includes("Eel"))).toEqual([]);
  });
  it("knows that a card is in play after it was put there, and leaves it for a cost", () => {
    expect(check(mine({ abilities: [{ pay: { moon: 1 }, from: "hand", do: [{ move: "this", to: "table" }, { tap: "this" }, { give: { power: 1 }, to: "it" }] }] })).warnings).toEqual([]);
    expect(check(mine({ abilities: [{ when: "leaves", do: [{ draw: 1 }] }] })).warnings).toEqual([]);
  });
});

describe("what is shown of an attack", () => {
  const start = { you: { table: ["Ox", "Rat"] }, opponent: { table: ["Cub", "Wall"] } }, moves = ["attack with Ox", "attack with Rat", "block with Cub > P1 Ox"];
  const tags = (s: BState, viewer?: 0 | 1) => Object.fromEntries((game.view!(s, undefined, viewer) as ZonesView).zones.flatMap((z) => z.cards).flatMap((c) => (typeof c === "object" && c?.tags?.length ? [[c.name, c.tags]] : [])));
  it("who attacks, and who blocks whom", () => {
    const { state } = at(game, start, ...moves);
    expect(tags(state)).toEqual({ Ox: ["attacking", "defended"], Rat: ["attacking"], Cub: ["defending", "> P1 Ox"], P2: ["attacked"] });
    expect((game.view!(state) as ZonesView).zones.map((z) => z.name)).not.toContain("Attack");
  });
  it("what is being chosen", () => {
    const info = (viewer: 0 | 1, ...texts: string[]) => (game.view!(at(game, start, ...texts).state, undefined, viewer) as ZonesView).info;
    expect([info(0, moves[0]), info(1, moves[0])]).toEqual([["Choose the next card that attacks, from left to right."], ["P1 chooses the cards that attack."]]);
    expect([info(0, ...moves.slice(0, 2)), info(1, ...moves.slice(0, 2))]).toEqual([["P2 chooses the cards that defend."], ["Choose a card that defends and what it defends against, from left to right."]]);
  });
  it("in the text about the phase", () => {
    const s = startPosition(game, { phase: "combat", you: { table: ["Ox"] } });
    expect((game.view!(s) as ZonesView).phase!.text).toBe(
      'P1 can attack P2 with ready creatures that didn\'t come into play this turn or have eager, all of them together and once. P2 can defend with ready creatures: each against one attacker, and several can defend against the same. Both players can play charms and cards that say so and use abilities, P1 first. When P1 is done: "go to second main"; P2 can answer that, too.');
  });
  it("and every move can be clicked, has a text of its own and tells nothing about hidden cards", () => {
    const states = [...statesOf(game, 6, 90), ...["done", "block with Cub > P1 Rat"].map((m) => at(game, start, ...moves.slice(0, 2), m).state), at(game, start, ...moves.slice(0, 2)).state, at(game, start, moves[0]).state];
    checkClicks(game, states);
    checkTexts(game, states);
    checkNoLeak(game, states);
  });
});

describe("attacks tell nothing about a hand", () => {
  /** What P2 reads and sees until the attack is over, if P1 holds this card and does nothing with it. */
  const seen = (viewer: 0 | 1, hand: string, deck: string) => {
    const other = ["Cub", "Rat", "Ox", "Village Guard"];
    let s = startPosition(game, { phase: "combat", you: { moon: 1, table: ["Rat"], hand: [hand], deck: [deck, ...other] }, opponent: { table: ["Ox"], hand: ["Cub"], deck: other } }), asked = 0;
    const log: string[] = [];
    for (const text of ["attack with Rat", "done"]) step(text);
    while (s.combat) step("pass");
    function step(text: string): void {
      const m = move(game, s, text);
      log.push(game.logText!(s, m, viewer));
      s = game.applyMove(s, m);
      asked++;
    }
    return { asked, seen: [log.filter(Boolean), plain(game.observe!(s, viewer)), plain(game.view!(s, undefined, viewer))] };
  };
  it("that a card could have joined", () => {
    const could = seen(1, "Shade", "Cub"), not = seen(1, "Cub", "Shade");
    expect(could.asked).toBeGreaterThan(not.asked);
    expect(could.seen).toEqual(not.seen);
  });
  it("in any imagined deal, whatever the bot thinks of", () => {
    for (const s of statesOf(game, 3, 60)) for (const p of [0, 1] as const) {
      const obs = plain(game.observe!(s, p));
      expect(plain(game.observe!(game.determinize!(game.observe!(s, p), p, makeRng(3)), p))).toBe(obs);
    }
  });
});

describe("the estimate", () => {
  it("lets an attack go on while attackers and blockers are chosen, and nobody blocks", () => {
    const worth = (...moves: string[]) => { const [p] = game.evaluate!(at(game, { you: { table: ["Rat", "Ox"] }, opponent: { table: ["Wall"] } }, ...moves).state); return 8 * Math.log(p / (1 - p)); };
    expect(worth("attack with Rat") - worth()).toBeCloseTo(1, 8);
    expect(worth("attack with Rat", "attack with Ox") - worth()).toBeCloseTo(6, 8);
  });
});

it("says in the notes how damage goes to several blockers", () => {
  const note = "An attacker's damage goes to its blockers in order, enough to destroy the first, then the next; a player could split it.";
  expect(battleFamily.notes!(game.rules)).toContain(note);
  expect(battleFamily.notes!(battleFamily.presets["ember-arena"])).not.toContain(note);
});

it("lets a card join one attack in a game in which cards attack one at a time", () => {
  const g = exampleGame({ card: { type: "figure", cost: { coin: 3 }, power: 3, health: 1, keywords: [{ swap: { coin: 1 } }] }, reads: "", scenarios: [] });
  const s = playTexts(g, ["attack with Scout", "done", "use Example [from hand]", "return Scout"], 1, startPosition(g, { you: { coin: 1, table: ["Scout"], hand: ["Example"] }, opponent: { hand: ["Shelter"] } }));
  expect([(s.state as BState).sides[1].life, s.legal]).toEqual([17, ["end turn"]]);
});
