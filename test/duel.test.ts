import { describe, expect, it } from "vitest";
import { agentFromSpec } from "../src/agents/agents.js";
import { getMetric } from "../src/analysis/metrics.js";
import { sampleChance } from "../src/core/game.js";
import { makeRng } from "../src/core/rng.js";
import { Duel, type DState, type Unit } from "../src/games/duel/duel.js";
import { FAMILIES, makeGame, parseRules, resolveRules } from "../src/games/registry.js";
import { playGame } from "../src/sim/runner.js";

/** A duel game over a small pool; every card 6 times in one deck both seats play. */
function mk(cards: Record<string, object>, over: Record<string, unknown> = {}): Duel {
  const deck = Object.fromEntries(Object.keys(cards).map((n) => [n, 6]));
  return makeGame({ family: "duel", rules: { name: "t", mulligan: "none", cards, decks: { d: deck }, seats: ["d", "d"], ...over } }) as Duel;
}
const preset = (name: string, patch: Record<string, unknown> = {}) =>
  makeGame({ family: "duel", rules: { ...resolveRules("duel", name), ...patch } }) as Duel;

/** Play chance (seeded) and keep every hand until the first player decision of turn 1. */
function firstTurn(g: Duel, seed = 1): DState {
  const rng = makeRng(seed);
  let s = g.initialState();
  while (g.actor(s) === "chance" || s.queue.length) {
    s = g.applyMove(s, g.actor(s) === "chance" ? sampleChance(g, s, rng) : g.legalMoves(s).find((m) => m.k === "keep")!);
  }
  return s;
}

const texts = (g: Duel, s: DState) => g.legalMoves(s).map((m) => g.moveToString(s, m));
function act(g: Duel, s: DState, text: string): DState {
  const m = g.legalMoves(s).find((x) => g.moveToString(s, x) === text);
  if (!m) throw new Error(`illegal "${text}"; have ${texts(g, s).join(" | ")}`);
  return g.applyMove(s, m);
}

interface Setup {
  hands?: string[][];
  units?: (string | { card: string; lane?: number; sick?: boolean })[][];
  avail?: number[][];
  life?: number[];
  deck?: number[];
}
/** Replace hands, boards, unspent resources and life in a state (units ready unless `sick`). */
function put(g: Duel, s0: DState, x: Setup): DState {
  const s: DState = structuredClone({ ...s0, _legal: undefined });
  let uid = 100;
  for (const p of [0, 1]) {
    const side = s.sides[p];
    if (x.hands?.[p]) {
      side.hand = x.hands[p].map((n) => g.cardIndex.get(n)!).sort((a, b) => a - b);
      side.handCount = side.hand.length;
    }
    if (x.units?.[p]) {
      side.board = x.units[p].map((u, i): Unit => {
        const spec = typeof u === "string" ? { card: u } : u;
        const unit = g.createUnit(spec.card, uid++, spec.lane ?? (g.rules.combat.model === "lanes" ? i : -1));
        unit.sick = spec.sick ?? false;
        return unit;
      }).sort((a, b) => a.lane - b.lane);
    }
    if (x.avail?.[p]) side.avail = x.avail[p].slice();
    if (x.life) side.life = x.life[p];
  }
  s.nextUid = uid;
  return s;
}
const life = (s: DState) => s.sides.map((x) => x.life);
const hp = (s: DState, p: number) => s.sides[p].board.map((u) => u.hp);

const vanilla = { type: "unit", cost: 1, attack: 2, health: 2 };

describe("duel setup and turns", () => {
  it("deals opening hands by chance (weighted by copies), extra card for the second player, no first draw", () => {
    const g = preset("skirmish");
    const s0 = g.initialState();
    expect(g.actor(s0)).toBe("chance");
    const w = g.chanceWeights(s0);
    expect(w.reduce((a, b) => a + b, 0)).toBe(24);
    const s = firstTurn(g);
    expect(s.turn).toBe(1);
    expect(s.sides.map((x) => x.handCount)).toEqual([4, 5]);
    expect(s.sides.map((x) => x.deckCount)).toEqual([20, 19]);
    // P1 ends turn: P2 starts and draws.
    const t = firstTurn(g, 2);
    const after = act(g, t, "end turn");
    expect(g.actor(after)).toBe("chance");
    expect(after.active).toBe(1);
  });

  it("a mulligan shuffles the hand back and redraws (free: same size; minusOne: one fewer)", () => {
    for (const [rule, size] of [["free", 4], ["minusOne", 3]] as const) {
      const g = preset("skirmish", { mulligan: rule });
      const rng = makeRng(3);
      let s = g.initialState();
      while (g.actor(s) === "chance") s = g.applyMove(s, sampleChance(g, s, rng));
      expect(texts(g, s)).toEqual(["keep", "mulligan"]);
      s = act(g, s, "mulligan");
      expect(s.sides[0].handCount).toBe(0);
      expect(s.sides[0].deckCount).toBe(24);
      while (g.actor(s) === "chance") s = g.applyMove(s, sampleChance(g, s, rng));
      expect(s.sides[0].handCount).toBe(size);
      expect(g.actor(s)).toBe(1); // P2's mulligan decision
    }
  });

  it("deck-out: lose, or take growing fatigue damage", () => {
    const lose = mk({ A: vanilla }, { emptyDeck: "lose", startingHand: 0, secondPlayerExtraCards: 0 });
    let s = put(lose, firstTurn(lose), {});
    s.sides[1].deck = [0];
    s.sides[1].deckCount = 0;
    s = act(lose, s, "end turn");
    expect(lose.outcome(s)).toEqual({ scores: [1, 0], reason: "deck-out" });
    const tired = mk({ A: vanilla }, { emptyDeck: "fatigue", startingHand: 0, secondPlayerExtraCards: 0 });
    let t = put(tired, firstTurn(tired), {});
    t.sides[1].deck = [0];
    t.sides[1].deckCount = 0;
    t = act(tired, t, "end turn");
    expect(t.sides[1].life).toBe(19);
    t = act(tired, t, "end turn");
    const rng = makeRng(1);
    while (tired.actor(t) === "chance") t = tired.applyMove(t, sampleChance(tired, t, rng)); // P1 draws
    t = act(tired, t, "end turn");
    expect(t.sides[1].life).toBe(17);
  });

  it("the game is a draw after maxTurns", () => {
    const g = mk({ A: vanilla }, { maxTurns: 4 });
    const rng = makeRng(1);
    let s = firstTurn(g);
    while (g.actor(s) !== null) s = g.applyMove(s, g.actor(s) === "chance" ? sampleChance(g, s, rng) : g.legalMoves(s).find((m) => m.k === "end")!);
    expect(g.outcome(s)).toEqual({ scores: [0.5, 0.5], reason: "turn-limit" });
    expect(s.turn).toBe(5);
  });
});

describe("duel resources", () => {
  it("any card can be played as a resource, once per turn; it pays for cards", () => {
    const g = mk({ A: vanilla, B: { ...vanilla, cost: 2 } }, { resources: { anyCardAsResource: true } });
    let s = put(g, firstTurn(g), { hands: [["A", "B"], []] });
    expect(texts(g, s)).toEqual(["resource A", "resource B", "end turn"]);
    s = act(g, s, "resource B");
    expect(s.sides[0].res).toEqual([1]);
    expect(texts(g, s)).toEqual(["play A", "end turn"]); // one resource play per turn
    s = act(g, s, "play A");
    expect(s.sides[0].avail).toEqual([0]);
    expect(s.sides[0].board.length).toBe(1);
  });

  it("resource cards produce their colour; coloured costs need that colour", () => {
    const g = preset("colours");
    const s = put(g, firstTurn(g), { hands: [["Spark", "Red Source", "Blue Source", "Viper"], []], avail: [[0, 0, 1], []] });
    // Only blue available: Viper (1+B... needs blue 1, cost 2) is too dear, Spark needs red.
    expect(texts(g, s)).toEqual(["play Red Source", "play Blue Source", "end turn"]);
    const t = act(g, s, "play Red Source");
    expect(t.sides[0].res).toEqual([0, 1, 0]);
    expect(texts(g, t)).toContain("play Spark > P2");
    expect(g.costText(g.cards[g.cardIndex.get("Viper")!])).toBe("1+1B");
  });

  it("steady: +1 resource each turn automatically; no resource plays", () => {
    const g = preset("steady");
    const s = firstTurn(g);
    expect(s.sides[0].res).toEqual([1]);
    expect(texts(g, s).some((t) => t.startsWith("resource"))).toBe(false);
  });

  it("the second player can get extra resources on their first turn", () => {
    const g = preset("steady", { secondPlayerFirstTurnResource: 1 });
    const rng = makeRng(1);
    let s = act(g, firstTurn(g), "end turn");
    while (g.actor(s) === "chance") s = g.applyMove(s, sampleChance(g, s, rng));
    expect(s.sides[1].avail).toEqual([2]);
  });
});

describe("duel combat: targets", () => {
  const g = mk({
    Brute: { type: "unit", cost: 1, attack: 3, health: 3 },
    Wall: { type: "unit", cost: 1, attack: 1, health: 4, keywords: ["guard"] },
    Bird: { type: "unit", cost: 1, attack: 2, health: 1, keywords: ["evasive"] },
    Bow: { type: "unit", cost: 1, attack: 2, health: 1, keywords: ["ranged"] },
    Fang: { type: "unit", cost: 1, attack: 1, health: 1, keywords: ["lethal"] },
    Knight: { type: "unit", cost: 1, attack: 1, health: 2, keywords: ["shield"] },
    Tusk: { type: "unit", cost: 1, attack: 5, health: 5, keywords: ["overflow", "lifesteal"] },
  });
  const s0 = firstTurn(g);

  it("guards must be attacked first, except by evasive units", () => {
    const s = put(g, s0, { units: [["Brute", "Bird"], ["Wall", "Brute"]] });
    expect(texts(g, s).filter((t) => t.startsWith("attack"))).toEqual([
      "attack Brute#1 > P2 Wall#1", "attack Bird#2 > P2 Wall#1", "attack Bird#2 > P2 Brute#2", "attack Bird#2 > P2",
    ]);
    const t = act(g, s, "attack Bird#2 > P2");
    expect(life(t)).toEqual([20, 18]);
    expect(texts(g, t).filter((x) => x.startsWith("attack Bird"))).toEqual([]); // once per turn
  });

  it("damage is exchanged; ranged takes none back; lethal kills; shield stops the first hit", () => {
    let s = put(g, s0, { units: [["Brute", "Bow", "Fang"], ["Knight", "Brute", { card: "Wall" }]] });
    s.sides[1].board = s.sides[1].board.filter((u) => g.cards[u.card].name !== "Wall");
    s = act(g, s, "attack Brute#1 > P2 Knight#1");
    expect(hp(s, 0)[0]).toBe(2); // took 1 back
    expect(s.sides[1].board[0].shield).toBe(false);
    expect(hp(s, 1)).toEqual([2, 3]); // shield absorbed the 3
    s = act(g, s, "attack Bow#2 > P2 Brute#2");
    expect(hp(s, 0)[1]).toBe(1);
    expect(hp(s, 1)).toEqual([2, 1]);
    s = act(g, s, "attack Fang#3 > P2 Brute#2");
    expect(s.sides[1].board.map((u) => g.cards[u.card].name)).toEqual(["Knight"]); // lethal; Fang died too
    expect(s.sides[0].board.length).toBe(2);
    expect(s.sides[0].grave + s.sides[1].grave).toBe(2);
  });

  it("overflow hits the player with the excess; lifesteal heals by the damage dealt", () => {
    let s = put(g, s0, { units: [["Tusk"], ["Bird"]], life: [10, 20] });
    s = act(g, s, "attack Tusk#1 > P2 Bird#1");
    expect(life(s)).toEqual([15, 16]); // 1 to Bird + 4 overflow, all healed
  });

  it("units cannot attack the turn they arrive unless they have haste", () => {
    const h = mk({ A: vanilla, H: { ...vanilla, keywords: ["haste"] } });
    let s = put(h, firstTurn(h), { hands: [["A", "H"], []], avail: [[2], []] });
    s = act(h, act(h, s, "play A"), "play H");
    expect(texts(h, s).filter((t) => t.startsWith("attack"))).toEqual(["attack H#2 > P2"]);
  });
});

describe("duel combat: blocks", () => {
  const g = mk({
    Brute: { type: "unit", cost: 1, attack: 3, health: 3 },
    Bird: { type: "unit", cost: 1, attack: 2, health: 1, keywords: ["evasive"] },
    Wall: { type: "unit", cost: 1, attack: 1, health: 5 },
  }, { combat: { model: "blocks" } });

  it("declare attackers in board order, go, the defender blocks, then combat; one combat per turn", () => {
    let s = put(g, firstTurn(g), { units: [["Brute", "Bird"], ["Wall"]] });
    expect(texts(g, s)).toEqual(["attack Brute#1", "attack Bird#2", "end turn"]);
    s = act(g, s, "attack Brute#1");
    expect(texts(g, s)).toEqual(["attack Bird#2", "go"]);
    s = act(g, act(g, s, "attack Bird#2"), "go");
    expect(g.actor(s)).toBe(1);
    // Evasive Bird can only be blocked by evasive units.
    expect(texts(g, s)).toEqual(["block Wall#1 > Brute#1", "done blocking"]);
    s = act(g, s, "block Wall#1 > Brute#1");
    expect(g.actor(s)).toBe(0); // no other block is possible: combat resolves at once
    expect(life(s)).toEqual([20, 18]);
    expect(hp(s, 1)).toEqual([2]);
    expect(hp(s, 0)).toEqual([2, 1]);
    expect(texts(g, s)).toEqual(["end turn"]);
  });

  it("skips the block step when nothing can block", () => {
    let s = put(g, firstTurn(g), { units: [["Bird"], ["Wall"]] });
    s = act(g, act(g, s, "attack Bird#1"), "go");
    expect(g.actor(s)).toBe(0);
    expect(life(s)).toEqual([20, 18]);
  });
});

describe("duel combat: lanes", () => {
  const cards = {
    Brute: { type: "unit", cost: 1, attack: 3, health: 3 },
    Bird: { type: "unit", cost: 1, attack: 2, health: 1, keywords: ["evasive"] },
    Wall: { type: "unit", cost: 1, attack: 1, health: 5 },
  };

  it("units go into a lane; an attack hits the unit across, or the player if the lane is empty", () => {
    const g = mk(cards, { combat: { model: "lanes", lanes: 3 } });
    let s = put(g, firstTurn(g), { hands: [["Brute"], []], avail: [[1], []], units: [[{ card: "Bird", lane: 1 }, { card: "Brute", lane: 2 }], [{ card: "Wall", lane: 1 }, { card: "Wall", lane: 2 }]] });
    expect(texts(g, s)).toEqual(["play Brute @L1", "attack Bird@L2", "attack Brute@L3", "end turn"]);
    s = act(g, s, "attack Bird@L2"); // evasive: straight to the player
    expect(life(s)).toEqual([20, 18]);
    s = act(g, s, "attack Brute@L3");
    expect(hp(s, 1)).toEqual([5, 2]);
    const anchors = g.moveAnchors(s, g.legalMoves(s).find((m) => m.k === "play")!);
    expect(anchors).toEqual({ card: { zone: Duel.handZone(0), index: 0 }, targets: [{ zone: Duel.boardZone(0), index: 0 }] });
  });

  it("automatic lane combat: every ready unit attacks at the end of the turn", () => {
    const g = mk(cards, { combat: { model: "lanes", lanes: 3, laneAttack: "automatic" } });
    let s = put(g, firstTurn(g), { units: [[{ card: "Brute", lane: 0 }, { card: "Bird", lane: 1 }, { card: "Brute", lane: 2, sick: true }], [{ card: "Wall", lane: 0 }]] });
    expect(texts(g, s)).toEqual(["end turn"]);
    s = act(g, s, "end turn");
    expect(life(s)).toEqual([20, 18]);
    expect(hp(s, 1)).toEqual([2]);
  });
});

describe("duel effects", () => {
  it("spells with a chosen target need one; units with one may be played without", () => {
    const g = mk({
      Zap: { type: "spell", cost: 1, effects: [{ do: "damage", amount: 2, target: "chosenEnemyUnit" }] },
      Medic: { type: "unit", cost: 1, attack: 1, health: 1, effects: [{ do: "heal", amount: 2, target: "chosenFriendlyUnit" }] },
      Brute: { type: "unit", cost: 1, attack: 3, health: 3 },
    });
    const s = put(g, firstTurn(g), { hands: [["Zap", "Medic"], []], avail: [[2], []] });
    expect(texts(g, s)).toEqual(["play Medic", "end turn"]);
    const t = put(g, s, { units: [["Brute"], ["Brute"]] });
    t.sides[0].board[0].hp = 1;
    expect(texts(g, t)).toContain("play Zap > P2 Brute#1");
    const u = act(g, t, "play Medic > P1 Brute#1");
    expect(hp(u, 0)).toEqual([3, 1]);
  });

  it("random targets are chance nodes over the possible targets", () => {
    const g = mk({
      Volley: { type: "spell", cost: 1, effects: [{ do: "damage", amount: 1, target: "randomEnemy" }] },
      Brute: { type: "unit", cost: 1, attack: 3, health: 3 },
    });
    let s = put(g, firstTurn(g), { hands: [["Volley"], []], avail: [[1], []], units: [[], ["Brute", "Brute"]] });
    s = act(g, s, "play Volley");
    expect(g.actor(s)).toBe("chance");
    expect(texts(g, s)).toEqual(["random > P2 Brute#1", "random > P2 Brute#2", "random > P2"]);
    s = act(g, s, "random > P2 Brute#2");
    expect(hp(s, 1)).toEqual([3, 2]);
  });

  it("death triggers, temporary buffs that wear off, conditions and scaling", () => {
    const g = mk({
      Egg: { type: "unit", cost: 1, attack: 1, health: 1, effects: [{ on: "death", do: "summon", amount: 2, card: "Chick" }] },
      Chick: { type: "unit", cost: 1, attack: 1, health: 1 },
      Rage: { type: "spell", cost: 1, effects: [{ do: "buff", attack: 3, health: 0, target: "allFriendlyUnits", temporary: true }] },
      Rush: { type: "spell", cost: 1, effects: [{ do: "damage", amount: 1, target: "opponent", per: "friendlyUnits", if: { count: "friendlyUnits", atLeast: 2 } }] },
      Brute: { type: "unit", cost: 1, attack: 3, health: 3 },
    });
    let s = put(g, firstTurn(g), { hands: [["Rage", "Rush"], []], avail: [[2], []], units: [["Egg"], ["Brute"]] });
    s = act(g, s, "play Rush"); // one friendly unit: the condition fails
    expect(life(s)).toEqual([20, 20]);
    s = act(g, s, "play Rage");
    expect(g.attackOf(s.sides[0].board[0])).toBe(4);
    s = act(g, s, "attack Egg#1 > P2 Brute#1");
    expect(s.sides[0].board.map((u) => g.cards[u.card].name)).toEqual(["Chick", "Chick"]);
    expect(s.sides[1].board).toEqual([]); // Brute took 4
    const t = act(g, s, "end turn");
    expect(t.sides[0].board.every((u) => u.tAtk === 0)).toBe(true);
  });

  it("describes cards from their data", () => {
    const g = preset("skirmish");
    const text = (n: string) => g.cards[g.cardIndex.get(n)!].text;
    expect(text("Martyr")).toBe("Death: deal 2 to a random enemy");
    expect(text("Palisade")).toBe("guard, defender");
    expect(text("Rally")).toBe("all friendly units +2/+0 this turn");
  });
});

describe("duel hidden information", () => {
  it("observations merge the opponent's hand into their deck; determinize deals it back", () => {
    const g = preset("skirmish");
    const s = firstTurn(g, 4);
    const obs = g.observe(s, 0);
    expect(obs.sides[1].hand).toEqual([]);
    expect(obs.sides[1].handCount).toBe(5);
    expect(obs.sides[1].deck.reduce((a, b) => a + b, 0)).toBe(24);
    expect(obs.sides[0]).toEqual(s.sides[0]);
    const d = g.determinize(obs, 0, makeRng(9));
    expect(d.sides[1].hand.length).toBe(5);
    expect(d.sides[1].deck.reduce((a, b) => a + b, 0)).toBe(19);
    const union = d.sides[1].deck.slice();
    for (const c of d.sides[1].hand) union[c]++;
    expect(union).toEqual(obs.sides[1].deck);
  });
});

describe("duel rulesets", () => {
  it("rejects broken card data with paths", () => {
    const base = resolveRules("duel", "skirmish");
    const bad = (patch: Record<string, unknown>) => () => parseRules("duel", { ...base, ...patch });
    expect(bad({ seats: ["midrange", "nope"] })).toThrow(/seats.1: unknown deck "nope"/);
    expect(bad({ decks: { ...base.decks, x: { Nothing: 9 } } })).toThrow(/decks.x.Nothing: unknown card/);
    expect(bad({ cards: { ...base.cards, Bad: { type: "unit", effects: [{ on: "death", do: "damage", target: "chosenEnemy" }] } } }))
      .toThrow(/chosen targets are only possible for play effects/);
    expect(bad({ cards: { ...base.cards, Bad: { type: "spell", needs: { green: 1 }, cost: 1 } } })).toThrow(/colour "green"/);
    expect(bad({ cards: { ...base.cards, Bad: { type: "spell", effects: [{ do: "draw", target: "allUnits" }] } } })).toThrow(/draw cannot target allUnits/);
  });

  it("resourceSystem switches between resource cards, any card and a steady gain", () => {
    const t = FAMILIES.duel.transforms.resourceSystem;
    const sk = resolveRules("duel", "skirmish");
    const cards = parseRules("duel", t.apply(sk, { system: "cards", count: 14 }));
    expect(cards.decks.aggro.Crystal).toBe(14);
    expect(cards.resources.anyCardAsResource).toBe(false);
    const steady = parseRules("duel", t.apply(cards, { system: "steady", count: 14 }));
    expect(steady.decks.aggro.Crystal).toBeUndefined();
    expect(steady.resources.gainPerTurn).toBe(1);
    const col = resolveRules("duel", "colours");
    const re = parseRules("duel", t.apply(col, { system: "cards", count: 10 }));
    expect(re.decks.aggro).toMatchObject({ "Red Source": 10 });
    expect(re.decks.midrange["Red Source"] + re.decks.midrange["Blue Source"]).toBe(10);
  });

  it("draws carry luck (the evaluation tells cards apart); games with tied luck are skipped by luckyWinRate", () => {
    const g = preset("blockade");
    const rec = playGame(g, [agentFromSpec("greedy"), agentFromSpec("greedy")], 5);
    expect(rec.winner).not.toBeNull();
    expect(rec.luck!.some((l) => Math.abs(l[0]) > 1e-6)).toBe(true);
    expect(getMetric("luckyWinRate").values([rec], {})).toHaveLength(1);
    const tied = { ...rec, luck: rec.luck!.map(() => [0, 0]) };
    expect(getMetric("luckyWinRate").values([tied], {})).toEqual([]);
  });

  it("ISMCTS beats random", () => {
    const g = preset("skirmish");
    let score = 0;
    for (let i = 0; i < 4; i++) {
      const seats = i % 2 ? [agentFromSpec("random"), agentFromSpec("ismcts60")] : [agentFromSpec("ismcts60"), agentFromSpec("random")];
      const rec = playGame(g, seats, 100 + i);
      score += rec.results![i % 2 ? 1 : 0];
    }
    expect(score).toBeGreaterThanOrEqual(3.5);
  });
});
