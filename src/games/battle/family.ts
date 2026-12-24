import type { Family } from "../family.js";
import { cardsCanPay } from "./defined.js";
import { createBattle } from "./engine.js";
import { battleJsonSchemas, BattleSchema, type BattleRules } from "./format.js";
import { TEMPLATES } from "./templates.js";

/** What the engine does differently from a real card battle, whatever the game. */
const SIMPLIFIED = [
  "Abilities that trigger together happen in a fixed order; real players may choose it.",
  "Bots know both decklists, but not which cards are hidden.",
  "Each deck is one fixed list: no sideboard, and no swapping of cards for an opponent.",
];

export const battleFamily: Family<BattleRules> = {
  id: "battle",
  description: "Two-player card battles whose rules, cards and decks are files of data: resources, a turn of phases, attacks and defence, keywords and answers. Hidden hands.",
  schema: BattleSchema,
  jsonSchemas: battleJsonSchemas,
  presets: TEMPLATES,
  create: createBattle,
  notes: (rules) => [
    ...SIMPLIFIED,
    ...(rules.resources.paying === "automatic" && cardsCanPay(rules) ? ["The tool picks which cards pay; a player could choose."] : []),
    ...(rules.combat?.defence.style === "block" ? ["An attacker's damage goes to its blockers in order, enough to destroy the first, then the next; a player could split it."] : []),
    ...Object.entries(rules.cards).flatMap(([name, card]) => (card.simplified ? [`${name}: ${card.simplified}`] : [])),
  ],
  quickCheck: { selfPlay: ["ismcts100", "ismcts400"], games: 100, skill: { strong: "ismcts400", weak: "greedy", games: 60 } },
  seating: {
    noun: "deck",
    entries: (r) => Object.keys(r.decks),
    lineup: (r) => [...r.seats],
    seat: (r, lineup) => ({ ...r, seats: [lineup[0], lineup[1]] }),
  },
  transforms: {},
};
