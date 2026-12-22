import type { z } from "zod";
import type { CardSchema, DuelRules } from "./rules.js";

/**
 * The generic sample pool: original cards built from plain mechanics, in three archetypes
 * (aggro, midrange, control). It exists to exercise the engine and the meta tools; replace
 * or extend it in the ruleset editor. Cards written as schema input (defaults omitted).
 */

type CardIn = z.input<typeof CardSchema>;

const unit = (cost: number, attack: number, health: number, more: Partial<CardIn> = {}): CardIn =>
  ({ type: "unit", cost, attack, health, ...more });
const spell = (cost: number, effects: CardIn["effects"]): CardIn => ({ type: "spell", cost, effects });

export const POOL: Record<string, CardIn> = {
  // Units
  Recruit: unit(1, 1, 2),
  Skirmisher: unit(1, 2, 1),
  Hound: unit(2, 3, 2),
  Spearman: unit(2, 2, 3),
  Palisade: unit(2, 0, 5, { keywords: ["guard", "defender"] }),
  Archer: unit(2, 2, 2, { keywords: ["ranged"] }),
  Hawk: unit(2, 2, 1, { keywords: ["evasive"] }),
  Viper: unit(2, 1, 2, { keywords: ["lethal"] }),
  Martyr: unit(2, 2, 1, { effects: [{ on: "death", do: "damage", amount: 2, target: "randomEnemy" }] }),
  Sentry: unit(2, 1, 4, { effects: [{ on: "turnEnd", do: "damage", amount: 1, target: "acrossUnit" }] }),
  Raider: unit(3, 3, 2, { keywords: ["haste"] }),
  "Shield Knight": unit(3, 2, 3, { keywords: ["shield"] }),
  "Field Medic": unit(3, 2, 3, { effects: [{ do: "heal", amount: 3, target: "self" }] }),
  Scholar: unit(3, 1, 3, { effects: [{ do: "draw", amount: 1 }] }),
  Leech: unit(3, 2, 3, { keywords: ["lifesteal"] }),
  Herald: unit(4, 3, 3, { effects: [{ do: "summon", card: "Recruit" }] }),
  "Banner Captain": unit(4, 3, 4, { effects: [{ do: "buff", attack: 1, health: 0, target: "otherFriendlyUnits" }] }),
  Warden: unit(4, 3, 5, { keywords: ["guard"] }),
  Ogre: unit(4, 5, 4),
  Berserker: unit(4, 4, 3, { keywords: ["overflow"] }),
  Drake: unit(5, 4, 4, { keywords: ["evasive"] }),
  "Brood Mother": unit(5, 3, 3, { effects: [{ on: "death", do: "summon", amount: 2, card: "Spawn" }] }),
  Giant: unit(6, 6, 7),
  Colossus: unit(8, 8, 8, { keywords: ["guard"] }),
  /** A token: only summoned. */
  Spawn: unit(1, 1, 1),
  // Spells
  Spark: spell(1, [{ do: "damage", amount: 2, target: "chosenEnemy" }]),
  Empower: spell(1, [{ do: "buff", attack: 2, health: 2, target: "chosenFriendlyUnit" }]),
  Mend: spell(1, [{ do: "heal", amount: 4, target: "self" }]),
  Rally: spell(2, [{ do: "buff", attack: 2, health: 0, target: "allFriendlyUnits", temporary: true }]),
  Recall: spell(2, [{ do: "bounce", target: "chosenEnemyUnit" }]),
  Prospect: spell(2, [{ do: "gainResource", amount: 1 }]),
  Blast: spell(3, [{ do: "damage", amount: 4, target: "chosenEnemy" }]),
  Volley: spell(3, [1, 2, 3].map(() => ({ do: "damage" as const, amount: 1, target: "randomEnemy" as const }))),
  Insight: spell(3, [{ do: "draw", amount: 2 }]),
  Drain: spell(3, [{ do: "damage", amount: 2, target: "chosenEnemy" }, { do: "heal", amount: 2, target: "self" }]),
  Muster: spell(3, [{ do: "summon", amount: 2, card: "Recruit" }]),
  Shockwave: spell(4, [{ do: "damage", amount: 2, target: "allEnemyUnits" }]),
  Banish: spell(5, [{ do: "destroy", target: "chosenEnemyUnit" }]),
};

/**
 * 24-card decks without resource cards. The first three are the M3a archetypes; swarm (many
 * small units and buffs), burn (direct damage and evasion) and ramp (big units, extra
 * resources) were added in M3b so the sample meta has 15 matchups instead of 3.
 */
export const DECKS: Record<string, Record<string, number>> = {
  aggro: { Skirmisher: 3, Hound: 3, Hawk: 2, Martyr: 2, Raider: 3, Berserker: 2, Spark: 3, Rally: 2, Blast: 2, Empower: 2 },
  midrange: {
    Recruit: 2, Spearman: 3, Archer: 2, "Shield Knight": 2, Herald: 2, Ogre: 3, Leech: 2, Drake: 2, "Banner Captain": 2,
    Spark: 2, Blast: 2,
  },
  control: {
    Palisade: 3, Viper: 2, Scholar: 2, Sentry: 2, Warden: 2, "Field Medic": 2, Shockwave: 2, Banish: 2, Insight: 2,
    Drain: 1, Giant: 2, Colossus: 1, "Brood Mother": 1,
  },
  swarm: { Recruit: 3, Skirmisher: 3, Martyr: 2, Herald: 2, "Banner Captain": 3, Muster: 3, Rally: 3, "Brood Mother": 2, Spark: 3 },
  burn: { Hawk: 3, Raider: 3, Martyr: 2, Archer: 2, Drake: 2, Spark: 3, Blast: 3, Volley: 2, Drain: 2, Insight: 2 },
  ramp: {
    Spearman: 2, Palisade: 2, Prospect: 3, Insight: 2, Warden: 2, Ogre: 2, Drake: 2, Giant: 3, Colossus: 2, Banish: 2,
    Shockwave: 2,
  },
};

/** Resource cards per deck when resources come from the deck. */
export const RESOURCE_CARDS = 14;

/** Colours for the coloured preset: aggro is red, control blue, midrange both. */
const COLOUR: Record<string, "red" | "blue"> = {
  Skirmisher: "red", Hound: "red", Hawk: "red", Martyr: "red", Raider: "red", Berserker: "red", Ogre: "red", Drake: "red",
  Spark: "red", Rally: "red", Blast: "red", Empower: "red", Volley: "red",
  Palisade: "blue", Viper: "blue", Scholar: "blue", Sentry: "blue", Warden: "blue", "Field Medic": "blue", Leech: "blue",
  Archer: "blue", "Shield Knight": "blue", "Brood Mother": "blue", Giant: "blue", Colossus: "blue", Shockwave: "blue",
  Banish: "blue", Insight: "blue", Drain: "blue", Mend: "blue", Recall: "blue", Prospect: "blue",
};

const withResources = (deck: Record<string, number>, sources: Record<string, number>) => ({ ...deck, ...sources });

const base = {
  life: 20, startingHand: 4, firstPlayerSkipsDraw: true, secondPlayerExtraCards: 1, secondPlayerFirstTurnResource: 0,
  mulligan: "free", maxHand: 10, emptyDeck: "fatigue", maxTurns: 50,
} as const;

const resources = (over: Partial<DuelRules["resources"]> = {}): DuelRules["resources"] =>
  ({ colours: [], start: 0, gainPerTurn: 0, anyCardAsResource: false, playsPerTurn: 1, max: 10, ...over });
const combat = (over: Partial<DuelRules["combat"]> = {}): DuelRules["combat"] => ({
  model: "targets", boardSize: 6, lanes: 4, laneAttack: "chosen", laneMoves: false, summoningSickness: true,
  unitsHealEachTurn: false, ...over,
});

const crystalDecks = () => Object.fromEntries(Object.entries(DECKS).map(([n, d]) => [n, withResources(d, { Crystal: RESOURCE_CARDS })]));

function colouredPool(): Record<string, CardIn> {
  const out: Record<string, CardIn> = {};
  for (const [name, c] of Object.entries(POOL)) {
    const col = COLOUR[name];
    out[name] = col && (c.cost ?? 0) > 0 ? { ...c, needs: { [col]: (c.cost ?? 0) >= 4 ? 2 : 1 } } : c;
  }
  out["Red Source"] = { type: "resource", colour: "red" };
  out["Blue Source"] = { type: "resource", colour: "blue" };
  return out;
}

/** Presets are schema input: `parseRules` fills each card's defaults. */
export const PRESETS: Record<string, unknown> = {
  /** The base: attacker picks targets, any card can be played as a resource, midrange mirror. */
  skirmish: {
    ...base, name: "duel-skirmish", resources: resources({ anyCardAsResource: true }), combat: combat(),
    cards: POOL, decks: DECKS, seats: ["midrange", "midrange"],
  },
  /** Defender blocks; resources are cards in the deck (14 of 38). */
  blockade: {
    ...base, name: "duel-blockade", resources: resources(), combat: combat({ model: "blocks" }),
    cards: { ...POOL, Crystal: { type: "resource" } }, decks: crystalDecks(), seats: ["midrange", "midrange"],
  },
  /** Four lanes; units fight the unit across; any card as a resource. */
  lanes: {
    ...base, name: "duel-lanes", resources: resources({ anyCardAsResource: true }), combat: combat({ model: "lanes", lanes: 4 }),
    cards: POOL, decks: DECKS, seats: ["midrange", "midrange"],
  },
  /** Two colours from coloured resource cards: red aggro against blue control. */
  colours: {
    ...base, name: "duel-colours", resources: resources({ colours: ["red", "blue"] }), combat: combat(),
    cards: colouredPool(),
    decks: {
      aggro: withResources(DECKS.aggro, { "Red Source": RESOURCE_CARDS }),
      midrange: withResources(DECKS.midrange, { "Red Source": 7, "Blue Source": 7 }),
      control: withResources(DECKS.control, { "Blue Source": RESOURCE_CARDS }),
    },
    seats: ["aggro", "control"],
  },
  /** Baseline: +1 resource every turn automatically, no resource plays (no resource variance). */
  steady: {
    ...base, name: "duel-steady", resources: resources({ gainPerTurn: 1, playsPerTurn: 0 }), combat: combat(),
    cards: POOL, decks: DECKS, seats: ["midrange", "midrange"],
  },
};
