import { z } from "zod";
import type { Family } from "../family.js";
import { Tricks } from "./tricks.js";
import { PRESETS, TricksRulesSchema, type TricksRules } from "./rules.js";

export const tricksFamily: Family<TricksRules> = {
  id: "tricks",
  description: "Trick-taking card games for 2-6 players: deck shape, partnerships, trump, follow-suit, scoring. Hidden hands.",
  schema: TricksRulesSchema,
  presets: PRESETS,
  create: (rules) => new Tricks(rules),
  quickCheck: { selfPlay: ["ismcts100", "ismcts300"], games: 120, skill: { strong: "ismcts300", weak: "random", games: 60 } },
  transforms: {
    fullDeal: {
      description: "Deal the whole deck (hand size = cards / players, rounded down).",
      args: z.strictObject({}),
      apply: (r) => ({ ...r, handSize: Math.floor((r.suits * r.ranks) / r.players) }),
    },
  },
};
