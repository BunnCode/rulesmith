import { describe, expect, it } from "vitest";
import type { ZonesView } from "../src/core/game.js";
import { makeRng } from "../src/core/rng.js";
import { mergePatch } from "../src/experiments/experiment.js";
import { checkBattle } from "../src/games/battle/check.js";
import { battleFamily } from "../src/games/battle/family.js";
import { createBattle, type BattleGame } from "../src/games/battle/engine.js";
import type { Scenario } from "../src/games/battle/format.js";
import { runScenario, startPosition } from "../src/games/battle/scenario.js";
import type { BState } from "../src/games/battle/state.js";
import { viewOf } from "../src/sim/replay.js";
import { cardsIn, expectScenarios, load, plain, playTexts, raw, scenariosOf, statesOf, withRules } from "./battle-helpers.js";
import { checkClicks, checkNoLeak, checkTexts } from "./conformance.js";

const LANDS = "rulesets/battle/lands-and-creatures";
const rules = load(LANDS);

const gives = (...kinds: object[]) => kinds.map((gain) => ({ pay: { tap: "this" }, whilePaying: true, do: [{ gain }] }));
const land = (...kinds: object[]) => ({ type: "land", abilities: gives(...kinds) });
const charm = (more: object) => ({ type: "charm", cost: {}, ...more });
const creature = (more: object) => ({ type: "creature", cost: {}, power: 1, health: 1, ...more });
/** That game with more in it; without its combat if none of its phases is for attacks. */
const having = (patch: any) => load(LANDS, patch.turn?.every((phase: any) => !phase.combat) ? mergePatch({ combat: null, keywords: { soaring: { always: null, give: null } } }, patch) as object : patch);
const withCards = (cards: object, patch: object = {}) => having(mergePatch({ cards: { "Dusk Shore": land({ sun: 1 }, { moon: 1 }), "Old Quarry": land({ sun: 2 }), ...cards } }, patch) as object);

interface Play { start: object; moves?: string[]; legal?: string[]; notLegal?: string[]; expect?: object }
const plays = (cards: object, list: Record<string, Play>, patch: object = {}) =>
  expectScenarios(withCards(cards, patch), Object.entries(list).map(([name, { moves = [], ...rest }]) => ({ name, moves, ...rest })));
const ready = (...names: string[]) => Object.fromEntries(names.map((name) => [name, { ready: true }]));
const tapped = (...names: string[]) => Object.fromEntries(names.map((name) => [name, { ready: false }]));

describe("lands and creatures", () => {
  it("has nothing that the check complains about", () => {
    const { problems, warnings } = checkBattle(raw(LANDS));
    expect([problems, warnings]).toEqual([[], []]);
  });
  it.each([["blocks.json", 8], ["lands.json", 5], ["spells.json", 11]])("plays its scenarios: %s", (file, n) => {
    const list = scenariosOf(LANDS, file);
    expect(list).toHaveLength(n);
    expectScenarios(rules, list);
  });

  it("deals 7, skips the first draw, and takes a card back for each redraw", () => {
    const hand = (texts: (string | RegExp)[], p: 0 | 1) => {
      const g = createBattle(rules);
      return cardsIn(g, playTexts(g, texts).state, p, "hand").length;
    };
    expect(hand(["keep", "keep"], 0)).toBe(7);
    expect(hand(["keep", "keep", "go to combat"], 1)).toBe(8);
    expect(hand(["redraw", "redraw", "keep", /^put back/, /^put back/, "keep"], 0)).toBe(5);
  });

  it("says that the tool picks which cards pay", () => {
    const note = "The tool picks which cards pay; a player could choose.";
    expect(battleFamily.notes!(rules)).toContain(note);
    expect(battleFamily.notes!(battleFamily.presets["ember-arena"])).not.toContain(note);
    expect(battleFamily.notes!(withRules({ resources: { paying: "automatic" } }))).not.toContain(note);
    const fertile = { pay: { tap: "this" }, whilePaying: true, do: [{ gain: { energy: 1 } }] };
    expect(battleFamily.notes!(withRules({ resources: { paying: "automatic" }, keywords: { fertile } }))).not.toContain(note);
    expect(battleFamily.notes!(withRules({ resources: { paying: "automatic" }, keywords: { fertile }, cards: { "Cinder Pup": { keywords: ["fertile"] } } }))).toContain(note);
    expect(battleFamily.notes!(withRules({ resources: { paying: "automatic" }, keywords: { fertile }, cards: { "Warm Hearth": { do: [{ give: { keywords: ["fertile"] }, to: { target: {} } }] } } }))).toContain(note);
  });
});

describe("paying with cards", () => {
  const start = (table: string[], hand: string[], more: object = {}) => ({ you: { table, hand, ...more } });

  it("uses first what is there already", () => plays({}, {
    "a sun in the pool": { start: start(["Sunlit Field"], ["Village Guard"], { sun: 1 }), moves: ["play Village Guard"], expect: { you: { sun: 0 }, cards: ready("Sunlit Field") } },
    "for any part, too": { start: start(["Sunlit Field"], ["Field Captain"], { moon: 1 }), moves: ["play Field Captain"], expect: { you: { moon: 0 }, cards: tapped("Sunlit Field") } },
    "but each part only with what can pay it": { start: start(["Moonlit Pool"], ["Field Captain"], { moon: 3 }), notLegal: ["play Field Captain"] },
  }));

  it("pays parts of one kind, then choices, then any, each with the first card that can", () => plays({
    Three: charm({ cost: { any: 1, "sun/moon": 1, sun: 1 } }), Choice: charm({ cost: { "moon/sun": 2 } }),
  }, {
    "sun from the first, any from the second": { start: start(["Dusk Shore", "Sunlit Field", "Moonlit Pool"], ["Field Captain"]), moves: ["play Field Captain"], expect: { cards: { ...tapped("Dusk Shore", "Sunlit Field"), ...ready("Moonlit Pool") } } },
    "all three": { start: start(["Moonlit Pool", "Moonlit Pool", "Sunlit Field", "Sunlit Field"], ["Three"]), moves: ["play Three"], expect: { cards: { ...tapped("Moonlit Pool", "Moonlit Pool #2", "Sunlit Field"), ...ready("Sunlit Field #2") } } },
    "a choice of either": { start: start(["Sunlit Field", "Moonlit Pool"], ["Choice"]), moves: ["play Choice"], expect: { cards: tapped("Sunlit Field", "Moonlit Pool") } },
  }));

  it("leaves a card that is needed for another part", () => plays({ Both: charm({ cost: { sun: 1, moon: 1 } }), Mixed: charm({ cost: { "sun/moon": 1, moon: 1 } }) }, {
    "the shore pays the moon": { start: start(["Dusk Shore", "Sunlit Field"], ["Both"]), moves: ["play Both"], expect: { cards: tapped("Dusk Shore", "Sunlit Field") } },
    "two shores pay anything": { start: start(["Dusk Shore", "Dusk Shore"], ["Both"]), moves: ["play Both"] },
    "what is there is left, too": { start: start(["Sunlit Field"], ["Mixed"], { moon: 1 }), moves: ["play Mixed"], expect: { you: { moon: 0 }, cards: tapped("Sunlit Field") } },
    "not enough of one": { start: start(["Sunlit Field", "Sunlit Field"], ["Both"]), notLegal: ["play Both"] },
  }));

  it("keeps what is left over until the phase ends", () => plays({}, {
    "in the pool": { start: start(["Old Quarry"], ["Village Guard", "Swift Courier"]), moves: ["play Village Guard"], legal: ["play Swift Courier"], expect: { you: { sun: 1 } } },
    "and no longer": { start: start(["Old Quarry", "Sunlit Field"], ["Village Guard", "Quiet Watcher"]), moves: ["play Village Guard", "end turn"], expect: { you: { sun: 0 } } },
  }, { turn: [{ phase: "main", act: true, respond: true }, { phase: "end", respond: true }] }));

  it("doesn't pay with a card that is tapped for the same cost, or was before", () => plays({
    Mill: { type: "land", abilities: [...gives({ sun: 1 }), { pay: { sun: 1, tap: "this" }, do: [{ gainLife: 1 }] }] },
  }, {
    "not for itself": { start: start(["Mill"], []), legal: ["go to combat"], notLegal: ["use Mill", "use Mill (2)"] },
    "another card pays": { start: start(["Mill", "Sunlit Field"], []), moves: ["use Mill"], notLegal: ["use Mill"], expect: { you: { life: 21 }, cards: tapped("Mill", "Sunlit Field") } },
    "tapped": { start: { you: { table: [{ card: "Sunlit Field", ready: false }], hand: ["Village Guard"] } }, notLegal: ["play Village Guard"] },
    "nor with the other side's": { start: { you: { hand: ["Village Guard"] }, opponent: { table: ["Sunlit Field"] } }, notLegal: ["play Village Guard"] },
  }));

  it("lets a card pay before it is sacrificed for the same cost", () => plays({
    Rite: charm({ cost: { sun: 1, sacrifice: { choose: { type: "land" } } }, do: [{ gainLife: 3 }] }),
    Hut: { type: "land", abilities: [...gives({ sun: 1 }), { pay: { sun: 1, sacrifice: "this" }, do: [{ gainLife: 1 }] }] },
  }, {
    "chosen": { start: start(["Sunlit Field"], ["Rite"]), moves: ["play Rite", "sacrifice Sunlit Field"], expect: { you: { table: 0, life: 23, sun: 0 } } },
    "itself": { start: start(["Hut"], []), moves: ["use Hut"], expect: { you: { table: 0, life: 21, sun: 0 } } },
  }));

  it("pays extra costs, changed costs and offers in the same way", () => plays({
    Gift: charm({ cost: { sun: 1 }, keywords: [{ more: { any: 1 } }], do: [{ gainLife: { if: { paid: "more" }, then: 5, else: 1 } }] }),
    Cheap: charm({ cost: { any: 3, moon: 1 }, abilities: [{ while: { you: { life: { atMost: 5 } } }, give: { cost: { any: -4 } } }] }),
    Offer: charm({ do: [{ may: [{ pay: { any: 1, moon: 1 } }], then: [{ gainLife: 2 }] }] }),
  }, {
    "both ways": { start: start(["Sunlit Field", "Moonlit Pool"], ["Gift"]), legal: ["play Gift", "play Gift [more]"] },
    "with the extra": { start: start(["Moonlit Pool", "Sunlit Field"], ["Gift"]), moves: ["play Gift [more]"], expect: { you: { life: 25 }, cards: tapped("Moonlit Pool", "Sunlit Field") } },
    "without a second land": { start: start(["Sunlit Field"], ["Gift"]), legal: ["play Gift"], notLegal: ["play Gift [more]"] },
    "less of any never makes a moon cheaper": { start: start(["Moonlit Pool", "Sunlit Field"], ["Cheap"], { life: 5 }), moves: ["play Cheap"], expect: { cards: { ...tapped("Moonlit Pool"), ...ready("Sunlit Field") } } },
    "an offer that can be paid": { start: start(["Sunlit Field", "Moonlit Pool"], ["Offer"]), moves: ["play Offer", "yes"], expect: { you: { life: 22 }, cards: tapped("Sunlit Field", "Moonlit Pool") } },
    "and one that can't": { start: start(["Sunlit Field", "Sunlit Field"], ["Offer"]), moves: ["play Offer"], legal: ["go to combat"], expect: { you: { life: 20 } } },
  }, { keywords: { more: { takes: "cost", alsoPay: "$cost", optional: true } } }));

  it("takes \"any\" for the only resource of a game that has one", () => expectScenarios(withRules({ cards: { Both: { type: "trick", cost: { any: 1, energy: 1 }, do: [{ gainLife: 1 }] }, One: { type: "trick", cost: { any: 1 }, do: [{ gainLife: 1 }] } } }), [
    { name: "one is too few for both parts", start: { you: { energy: 1, hand: ["Both", "One"] } }, moves: [], legal: ["play One"], notLegal: ["play Both"] },
    { name: "two are enough", start: { you: { energy: 3, hand: ["Both"] } }, moves: ["play Both"], expect: { you: { energy: 1, life: 21 } } },
  ]));

  it("knows an ability that a card was given", () => plays({
    Bless: charm({ do: [{ give: { keywords: ["fertile"] }, to: { target: { type: "creature" } }, until: "endOfTurn" }] }),
  }, {
    "a creature that pays": { start: start(["Tide Giant"], ["Bless", "Village Guard"]), moves: ["play Bless > Tide Giant", "play Village Guard"], notLegal: ["use Tide Giant"], expect: { cards: tapped("Tide Giant") } },
  }, { keywords: { fertile: gives({ sun: 1 })[0] } }));

  it("pays as was planned, even if playing the card changes what can pay", () => plays({
    Beacon: { type: "land", abilities: [{ while: { count: { of: "you", zone: "exile" }, atLeast: 1 }, give: { keywords: ["fertile"] } }] },
    Find: charm({ do: [{ move: { top: 1, of: "deck" }, to: "exile" }, { give: { can: "be played" }, to: "it", until: "endOfTurn" }] }),
    Crowd: { type: "land", abilities: [{ always: true, give: { keywords: ["fertile"] }, to: { each: { type: "creature" } } }] },
    Burn: charm({ cost: { sun: 1, sacrifice: { choose: { name: "Crowd" } } }, do: [{ gainLife: 1 }] }),
  }, {
    "what gives the ability is sacrificed": { start: start(["Crowd", "Tide Giant"], ["Burn"]), moves: ["play Burn", "sacrifice Crowd"], expect: { you: { life: 21, table: ["Tide Giant"] }, cards: tapped("Tide Giant") } },
    "the card itself was what gave it": {
      start: start(["Beacon"], ["Find"], { deck: ["Village Guard"] }), moves: ["play Find", "play Village Guard [from exile]"],
      expect: { you: { table: ["Beacon", "Village Guard"] }, cards: tapped("Beacon") },
    },
  }, { keywords: { fertile: gives({ sun: 1 })[0] }, zones: { exile: { label: "Exile", seenBy: "everyone" } } }));

  it("offers a card just when some way to pay for it exists", () => {
    const rng = makeRng(17), int = (n: number) => Math.floor(rng() * n), KINDS = ["sun", "moon", "star"];
    const lands: Record<string, Record<string, number>[]> = {
      Sun: [{ sun: 1 }], Moon: [{ moon: 1 }], Star: [{ star: 1 }], Dusk: [{ sun: 1 }, { moon: 1 }], Night: [{ moon: 1 }, { star: 1 }], Quarry: [{ sun: 2 }],
      Mixed: [{ sun: 1, star: 1 }], Odd: [{ moon: 2 }, { star: 1 }], Wild: [{ sun: 1 }, { moon: 1 }, { star: 1 }],
    };
    const words: Record<string, string[]> = { sun: ["sun"], moon: ["moon"], star: ["star"], "sun/moon": ["sun", "moon"], "moon/star": ["moon", "star"], any: KINDS };
    const costs = Array.from({ length: 40 }, () => Object.fromEntries(Object.keys(words).flatMap((w) => (int(3) ? [] : [[w, 1 + int(2)]]))));
    const cards = { ...Object.fromEntries(Object.entries(lands).map(([name, kinds]) => [name, land(...kinds)])), ...Object.fromEntries(costs.map((cost, i) => [`Card ${i}`, charm({ cost })])) };
    const g = createBattle(having({ resources: { kinds: KINDS }, cards }));
    /** Every way to tap or not, then every way to spend. */
    const payable = (table: string[], pool: number[], parts: string[][]): boolean => {
      if (table.length) return payable(table.slice(1), pool, parts) || lands[table[0]].some((gain) => payable(table.slice(1), pool.map((n, k) => n + (gain[KINDS[k]] ?? 0)), parts));
      if (!parts.length) return true;
      return parts[0].some((kind) => { const k = KINDS.indexOf(kind); return pool[k] > 0 && payable([], pool.map((n, i) => (i === k ? n - 1 : n)), parts.slice(1)); });
    };
    let yes = 0, no = 0;
    for (let i = 0; i < 60; i++) {
      const table = Array.from({ length: int(5) }, () => Object.keys(lands)[int(9)]), pool = KINDS.map(() => Math.max(0, int(4) - 2));
      const s = startPosition(g, { you: { table, hand: costs.map((_, c) => `Card ${c}`), ...Object.fromEntries(KINDS.map((kind, k) => [kind, pool[k]])) } });
      const legal = g.legalMoves(s).map((m) => g.moveToString(s, m));
      costs.forEach((cost, c) => {
        const can = payable(table, pool, Object.entries(cost).flatMap(([w, n]) => Array<string[]>(n).fill(words[w])));
        expect(legal.includes(`play Card ${c}`), `${JSON.stringify(cost)} from ${table} and ${pool}`).toBe(can);
        if (can) yes++;
        else { no++; return; }
        const after = playTexts(g, [`play Card ${c}`], 1, s).state as BState, { resources } = after.sides[0];
        const used = after.sides[0].table.filter((ref) => !after.cards[ref]!.ready).map((ref) => g.battle.cards[after.cards[ref]!.def].name);
        const sum = (list: Iterable<number>) => [...list].reduce((a, b) => a + b, 0), before = sum(pool), spent = sum(Object.values(cost)), left = sum(Object.values(resources));
        expect(Object.values(resources).every((n) => n >= 0)).toBe(true);
        const most = used.reduce((n, name) => n + Math.max(...lands[name].map((gain) => sum(Object.values(gain)))), 0);
        expect(left).toBeLessThanOrEqual(before + most - spent);
        if (!used.some((name) => name === "Odd")) expect(left).toBe(before + most - spent);
      });
    }
    expect(Math.min(yes, no)).toBeGreaterThan(200);
  });

  it("answers soon, whatever a game asks for", () => {
    const kinds = Array.from({ length: 12 }, (_, i) => `k${i}`), pairs = kinds.flatMap((a, i) => kinds.slice(i + 1).map((b) => `${a}/${b}`));
    const all = Object.fromEntries(kinds.map((k, i) => [`Land ${i}`, land(...kinds.slice(i, i + 6).map((one) => ({ [one]: 1 + (i % 3) })))]));
    const cards = { ...all, Huge: charm({ cost: Object.fromEntries(pairs.map((p) => [p, 1])) }), Much: charm({ cost: { any: 1000 } }), Most: charm({ cost: { k11: 30, "k0/k1": 9 } }) };
    const g = createBattle(having({ resources: { kinds: [...kinds, "sun", "moon"] }, cards })), before = performance.now();
    const s = startPosition(g, { you: { hand: ["Huge", "Much", "Most"], table: [...Object.keys(all), ...Object.keys(all)], k0: 1000 } });
    const { log } = playTexts(g, ["play Much"], 1, s);
    expect(log).toContain("play Much");
    expect(performance.now() - before).toBeLessThan(2000);
  });
});

describe("cards of a type with a limit, or that nobody can answer", () => {
  it("count again in the next turn", () => plays({}, {
    "one a turn": { start: { turn: 2, opponent: { hand: ["Sunlit Field", "Moonlit Pool", "Moonlit Pool"] } }, moves: ["play Sunlit Field", "go to combat", "go to combat", "play Moonlit Pool"], notLegal: ["play Moonlit Pool"] },
  }));
  it("take as many as the rules say", () => plays({}, {
    "two of three": { start: { you: { hand: ["Sunlit Field", "Moonlit Pool", "Moonlit Pool"] } }, moves: ["play Moonlit Pool", "play Moonlit Pool"], notLegal: ["play Sunlit Field"], legal: ["go to combat"] },
  }, { types: { land: { perTurn: 2 } } }));
  it("come into play at once, but what they set off can be answered", () => plays({
    Shrine: { type: "land", abilities: [{ when: "enters", do: [{ gainLife: 1 }] }] },
  }, {
    "the ability waits": { start: { you: { hand: ["Shrine"] }, opponent: { table: ["Moonlit Pool"], hand: ["Ebb"] } }, moves: ["play Shrine"], legal: ["go to combat"], expect: { you: { life: 21, table: ["Shrine"] } } },
    "and can be answered": { start: { you: { hand: ["Shrine"], table: ["Night Moth"] }, opponent: { table: ["Moonlit Pool"], hand: ["Ebb"] } }, moves: ["play Shrine"], legal: ["play Ebb > P1 Night Moth", "pass"], expect: { you: { life: 21, table: ["Shrine", "Night Moth"] } } },
  }));
  it("happen before what waits, if they are an answer themselves", () => plays({
    Flash: { type: "quick", do: [{ gainLife: 1 }] },
  }, {
    "at once": {
      start: { you: { table: ["Moonlit Pool"], hand: ["Night Moth"] }, opponent: { hand: ["Flash"], table: ["Moonlit Pool", "Moonlit Pool"] } }, moves: ["play Night Moth", "play Flash"],
      expect: { opponent: { life: 21, discard: ["Flash"] }, you: { table: ["Moonlit Pool", "Night Moth"] } },
    },
  }, { types: { quick: { play: "anytime", respond: false, goesTo: "discard" } }, cards: { Flash: { cost: {} } } }));
});

/** The texts of the moves that lead from here to where `stop` says, with `pass` wherever somebody can. */
const passing = (g: BattleGame, s: BState, stop: (s: BState) => boolean): { s: BState; asked: number[] } => {
  const asked: number[] = [];
  while (!stop(s)) {
    asked.push(g.actor(s) as number);
    s = playTexts(g, ["pass"], 1, s).state;
  }
  return { s, asked };
};

describe("phases in which players can answer", () => {
  const EBB = { table: ["Moonlit Pool"], hand: ["Ebb"] }, moth = { table: [{ card: "Night Moth", ready: false }] };                  // it can't attack

  it("ask the other player as the active one leaves, who can act again if they did something", () => plays({}, {
    "asked": { start: { you: moth, opponent: EBB }, moves: ["go to combat"], legal: ["pass", "play Ebb > P1 Night Moth"], notLegal: ["go to combat"] },
    "back in the same phase": { start: { you: { ...moth, hand: ["Sunlit Field"] }, opponent: EBB }, moves: ["go to combat", "play Ebb > P1 Night Moth"], legal: ["play Sunlit Field", "go to combat"] },
    "nobody has an answer": { start: { you: moth, opponent: { hand: ["Ebb"] } }, moves: ["go to combat"], legal: ["go to combat"], expect: { you: { hand: 0 } } },
  }));

  it("ask the active player first where nobody acts, then the other, and again after an answer", () => {
    const g = createBattle(withCards({})), start = { phase: "end", you: { table: ["Moonlit Pool", "Night Moth"], hand: ["Ebb"] }, opponent: { table: ["Moonlit Pool", "Grey Owl"], hand: ["Ebb"] } };
    const s = startPosition(g, start), over = (x: BState) => x.turn > 1;
    expect(playTexts(g, [], 1, s).legal.sort()).toEqual(["pass", "play Ebb > Night Moth", "play Ebb > P2 Grey Owl"]);
    expect(passing(g, s, over).asked).toEqual([0, 1]);
    // P1 passes and P2 does something: P1's own Ebb can answer it, and once it has happened P1 is asked again.
    const { state } = playTexts(g, ["pass", "play Ebb > P1 Night Moth"], 1, s);
    expect(g.actor(state)).toBe(0);
    expect(passing(g, state, over).asked).toEqual([0, 0]);
  });

  it("have no such moment without \"respond\"", () => plays({}, {
    "the turn goes on": { start: { you: moth, opponent: EBB }, moves: ["go to combat"], legal: ["go to combat"], expect: { opponent: { hand: 2 } } },
  }, { turn: [{ phase: "start", do: [{ draw: 1 }] }, { phase: "main", act: true }, { phase: "combat", combat: true }, { phase: "end" }] }));

  it("skip a second phase for playing cards if nothing happened since the first", () => {
    const g = createBattle(withCards({})), phase = (s: BState) => `${s.turn} ${g.battle.phases[s.phase].name}`;
    const after = (start: object, ...moves: string[]) => phase(playTexts(g, moves, 1, startPosition(g, start)).state);
    expect(after({ you: moth }, "go to combat")).toBe("2 main");
    expect(after({ you: moth, opponent: EBB }, "go to combat", "pass", "pass")).toBe("1 end");                   // combat, then no second main phase
    expect(after({ you: moth, opponent: EBB }, "go to combat", "pass", "play Ebb > P1 Night Moth")).toBe("1 second main");
    expect(after({ phase: "second main", you: moth }, "end turn")).toBe("2 main");
  });

  it.each([0, 1] as const)("tell P%i nothing about who was asked", (viewer) => {
    const g = createBattle(withCards({})), other = ["Tide Giant", "Grey Owl", "Night Moth", "Sunlit Field"];
    /** What the viewer has read and sees once P1's turn is over, if the other player holds this card. */
    const seen = (hand: string, deck: string) => {
      const mine = { ...moth, deck: ["Village Guard", "Village Guard"] }, theirs = { table: ["Moonlit Pool"], hand: [hand], deck: [deck, ...other] };
      let s = startPosition(g, viewer === 0 ? { you: mine, opponent: theirs } : { you: theirs, opponent: mine }), asked = 0;
      const log: string[] = [];
      for (let text = "go to combat"; s.turn === 1; text = "pass", asked++) {
        const m = g.legalMoves(s).find((one) => g.moveToString(s, one) === text)!;
        log.push(g.logText!(s, m, viewer));
        s = g.applyMove(s, m);
      }
      return { asked, tells: [log.filter((line) => line), plain(g.observe!(s, viewer)), viewOf(g, s, null, viewer)] };
    };
    const could = seen("Ebb", "Tide Giant"), couldnt = seen("Tide Giant", "Ebb");
    expect([could.asked, couldnt.asked]).toEqual([viewer === 0 ? 4 : 3, 1]);
    expect(could.tells).toEqual(couldnt.tells);
  });
});

describe("a phase of attacks in which players can answer", () => {
  const turn = [{ phase: "main", act: true, respond: true }, { phase: "battle", combat: true, respond: true }, { phase: "second main", act: true, respond: true }];
  const rules = withRules({ turn, resources: { income: { energy: { first: 5 } } } }), start = (you: object, opponent: object = {}) => ({ phase: "battle", you, opponent });
  const dart = { energy: 2, hand: ["Fire Dart"] };
  it("lets its player attack and answer, and the other answer as they leave", () => expectScenarios(rules, [
    { name: "both", start: start({ table: ["Ash Guard"], energy: 2, hand: ["Fire Dart", "Cinder Pup"] }), moves: [], legal: ["attack with Ash Guard", "play Fire Dart > P2", "go to second main"], notLegal: ["play Cinder Pup", "pass"] },
    { name: "the other, once they leave", start: start({ table: ["Ash Guard"] }, dart), moves: ["go to second main"], legal: ["pass", "play Fire Dart > P1"], notLegal: ["go to second main"] },
    { name: "then they can still attack", start: start({ table: ["Ash Guard"] }, dart), moves: ["go to second main", "play Fire Dart > P1"], legal: ["attack with Ash Guard"], expect: { you: { life: 17 } } },
    { name: "an attack is over before they go on", start: start({ table: ["Ash Guard"] }, dart), moves: ["attack with Ash Guard"], notLegal: ["go to second main"], expect: { opponent: { life: 17 } } },
  ]));
  it("says so in the text about the phase", () => {
    const g = createBattle(rules), { phase } = g.view!(startPosition(g, start({ table: ["Ash Guard"] }))) as ZonesView;
    expect(phase!.text).toBe('P1 can attack P2 or P2\'s fighters with ready fighters that didn\'t come into play this turn. P2 can defend with tricks from their hand. Both players can play tricks and use abilities, P1 first. When P1 is done: "go to second main"; P2 can answer that, too.');
  });
});

describe("resources that vanish as a phase ends", () => {
  it("are gone for both players, and not before", () => plays({ Rain: charm({ do: [{ gain: { sun: 1, moon: 2 } }] }) }, {
    "still there": { start: { you: { hand: ["Rain"], sun: 1 }, opponent: { moon: 1 } }, moves: ["play Rain"], expect: { you: { sun: 2, moon: 2 }, opponent: { moon: 1 } } },
    "gone": { start: { you: { hand: ["Rain"], sun: 1 }, opponent: { moon: 1 } }, moves: ["play Rain", "go to combat"], legal: ["go to combat"], expect: { you: { sun: 0, moon: 0 }, opponent: { moon: 0 } } },
  }));
});

describe("putting cards back for each redraw", () => {
  const g = createBattle(rules);

  it("goes from left to right, and each card goes under the last", () => {
    for (let seed = 1; seed <= 5; seed++) {
      const { state, legal } = playTexts(g, ["redraw", "redraw", "keep"], seed), hand = cardsIn(g, state, 0, "hand");
      expect(legal).toEqual([...new Set(hand.slice(0, 6))].map((name) => `put back ${name}`));
      const at = hand.indexOf(hand[5]), left = hand.filter((_, i) => i !== at), { state: next, legal: then } = playTexts(g, [`put back ${hand[5]}`], 1, state);
      expect(then).toEqual([...new Set(left.slice(at))].map((name) => `put back ${name}`));
      const done = playTexts(g, [`put back ${left[6 - 1]}`], 1, next).state as BState;
      expect(done.sides[0].bottom.map((ref) => g.battle.cards[done.cards[ref]!.def].name)).toEqual([hand[5], left[5]]);
      expect([cardsIn(g, done, 0, "hand").length, g.actor(done)]).toEqual([5, 1]);
    }
  });

  it("ends when a player would have to put all of them back", () => {
    const all = Array<string>(7).fill("redraw"), { legal, state } = playTexts(g, all);
    expect(legal.every((t) => t.startsWith("put back "))).toBe(true);
    const after = playTexts(g, Array<RegExp>(7).fill(/^put back/), 1, state).state as BState;
    expect([after.sides[0].hand.length, after.sides[0].bottom.length, g.actor(after)]).toEqual([0, 7, 1]);
  });

  it("tells the other player how many, but not which", () => {
    for (let seed = 1; seed <= 5; seed++) {
      let s = playTexts(g, ["redraw", "redraw", "keep"], seed).state as BState;
      for (const at of [0, 99]) {
        const pick = (x: BState) => { const moves = g.legalMoves(x); return moves[Math.min(at, moves.length - 1)]; };
        const imagined = [1, 2, 3].map((k) => g.determinize!(g.observe!(s, 1), 1, makeRng(k)));
        expect(g.logText!(s, pick(s), 1)).toBe("put back a card");
        expect(g.logText!(s, pick(s), 0)).toMatch(/^put back [A-Z]/);
        const next = g.applyMove(s, pick(s)), seen = plain(g.observe!(next, 1));
        for (const x of imagined) expect(plain(g.observe!(g.applyMove(x, pick(x)), 1))).toBe(seen);
        s = next;
      }
      expect(s.sides[0].bottom.map((ref) => s.cards[ref]!.known)).toEqual([1, 1]);
    }
  });

  it("asks once in a game that allows one redraw", () => {
    const once = createBattle(having({ setup: { mulligan: "redraw once" } }));
    expect(playTexts(once, ["redraw"]).legal).toEqual(["keep", "redraw"]);
    expect(once.actor(playTexts(once, ["redraw"]).state)).toBe(1);
  });
});

describe("the first player's first turn", () => {
  const hands = (patch: object, texts: string[]) => { const g = createBattle(having(patch)), s = playTexts(g, texts).state; return [0, 1].map((p) => cardsIn(g, s, p as 0 | 1, "hand").length); };
  it("draws no card, not in any phase, and not through a verb of the game", () => {
    expect(hands({}, ["keep", "keep"])).toEqual([7, 7]);
    expect(hands({ setup: { firstPlayerSkipsDraw: false } }, ["keep", "keep"])).toEqual([8, 7]);
    const verbs = { study: { do: [{ draw: 2 }, { gainLife: 1 }] } }, turn = [{ phase: "start", do: [{ study: true }] }, { phase: "main", act: true }];
    expect(hands({ verbs, turn }, ["keep", "keep"])).toEqual([7, 7]);
    expect(hands({ verbs, turn }, ["keep", "keep", "end turn", "end turn"])).toEqual([9, 9]);
  });
  const starting = (...list: object[]) => ({ responses: false, turn: [{ phase: "start", do: list }, { phase: "main", act: true }] });
  const alive = { you: { life: { atLeast: 1 } } }, dead = { not: alive };
  it.each<[string, object[]]>([
    ["then", [{ if: alive, then: [{ draw: 1 }] }]],
    ["else", [{ if: dead, then: [], else: [{ draw: 1 }] }]],
    ["if within if", [{ if: alive, then: [{ if: alive, then: [{ draw: 1 }] }] }]],
    ["the else of an offer that can't be done", [{ may: [{ pay: { sun: 1 } }], else: [{ draw: 1 }] }]],
    ["a may within an if, which isn't offered", [{ if: alive, then: [{ may: [{ draw: 1 }] }] }]],
    ["a verb within an if", [{ if: alive, then: [{ study: true }] }]],
    ["effects that a verb is given", [{ calmly: [{ draw: 1 }] }]],
    ["beside a draw of its own", [{ draw: 1 }, { if: alive, then: [{ draw: 1 }] }]],
  ])("draws no card inside other effects: %s", (_, list) => {
    const patch = { ...starting(...list), verbs: { study: { do: [{ draw: 1 }] }, calmly: { takes: "effects", do: [{ if: alive, then: "$effects" }] } } };
    const g = createBattle(having(patch)), { state, legal } = playTexts(g, ["keep", "keep"]);
    expect(legal).toContain("end turn");
    expect(cardsIn(g, state as BState, 0, "hand").length).toBe(7);
  });
  it("draws no card for an offer that is accepted, and none for one that isn't made", () => {
    expect(hands(starting({ may: [{ gainLife: 1 }, { draw: 1 }], then: [{ draw: 2 }] }), ["keep", "keep", "yes"])).toEqual([7, 7]);
    const g = createBattle(having(starting({ may: [{ draw: 1 }], else: [{ gainLife: 5 }] }))), { state, legal } = playTexts(g, ["keep", "keep"]);
    expect([legal.includes("end turn"), (state as BState).sides[0].life]).toEqual([true, 25]);
    expect(playTexts(g, ["keep", "keep", "end turn"]).legal).toEqual(["yes", "no"]);                                // P2 in turn 2
  });
  it("keeps the draws of the other player", () => {
    const list = [{ may: [{ draw: 1 }], who: { controllerOf: "opponent" }, then: [{ draw: 1 }], else: [{ draw: 1 }] }];
    expect(hands(starting(...list), ["keep", "keep", "yes"])).toEqual([7, 9]);
    expect(hands(starting(...list), ["keep", "keep", "no"])).toEqual([7, 7]);
  });
  it("keeps what cards and the rules of the game draw", () => {
    const start = { you: { hand: ["Mine"] } }, Mine = creature({ abilities: [{ when: "enters", do: [{ draw: 1 }] }] });
    expectScenarios(withCards({ Mine }), [{ name: "a card in turn 1", start, moves: ["play Mine"], expect: { you: { hand: 1 } } }]);
    // The phase itself sets them off.
    const Tok = creature({ token: true, cost: undefined, abilities: [{ when: "enters", do: [{ draw: 1 }] }] });
    expect(hands({ ...starting({ create: "Tok" }, { draw: 1 }), cards: { Tok } }, ["keep", "keep"])).toEqual([8, 7]);
    const plainTok = creature({ token: true, cost: undefined });
    const gameRules = [{ asSoonAs: { each: { name: "Tok", damage: { atLeast: 1 } } }, do: [{ destroy: "it" }, { draw: 1 }] }];
    expect(hands({ ...starting({ create: "Tok" }, { damage: 1, to: { each: { name: "Tok" } } }, { draw: 1 }), cards: { Tok: plainTok }, gameRules }, ["keep", "keep"])).toEqual([8, 7]);
  });
});

describe("a scenario", () => {
  it("doesn't pass through whole turns at its end", () => plays({}, {
    "the opponent could still answer": { start: { you: { table: ["Night Moth"] }, opponent: { table: ["Moonlit Pool"], hand: ["Ebb"], sun: 1 } }, moves: ["go to combat"], legal: ["pass"], expect: { opponent: { sun: 1 } } },
  }));
  it("says what was legal where a move is wrong, not only after others have passed", () => {
    const start = { you: { table: ["Moonlit Pool", { card: "Night Moth", ready: false }], hand: ["Ebb"] }, opponent: { deck: ["Ebb", "Ebb", "Ebb"] } }, run = (...moves: string[]) => runScenario(createBattle(rules), { name: "x", start, moves } as Scenario);
    expect(run("go to combat", "play Ebb > P2 Night Moth")).toEqual(['move 2: "play Ebb > P2 Night Moth" isn\'t legal; legal: play Ebb > Night Moth, pass; after passing, legal: go to combat']);
    expect(run("go to second")).toEqual(['move 1: "go to second" isn\'t legal; legal: play Ebb > Night Moth, go to combat']);
  });
  it("can start where players only answer", () => plays({}, {
    "the end of the turn": { start: { phase: "end", you: { table: ["Moonlit Pool", "Night Moth"], hand: ["Ebb"] } }, legal: ["play Ebb > Night Moth", "pass"] },
  }));
});

describe("random games", () => {
  const g = createBattle(withCards({ Mill: { type: "land", abilities: [...gives({ sun: 1 }), { pay: { any: 1, tap: "this" }, do: [{ gainLife: 1 }] }] } }, {
    decks: { "Dawn Riders": { cards: { "Dusk Shore": 4, Mill: 3, "Old Quarry": 2 } }, "Night Court": { cards: { "Dusk Shore": 4, Ebb: 4 } } },
  }));
  const states = statesOf(g, 6, 250);
  it("have move texts of their own, tell nothing, and can be clicked", () => {
    checkTexts(g, states);
    checkNoLeak(g, states);
    checkClicks(g, states);
  });
  it("go through turns", () => expect(Math.max(...states.map((s) => s.turn))).toBeGreaterThan(6));
});
