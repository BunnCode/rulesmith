import { z } from "zod";
import type { Family } from "../family.js";
import { raceProfile } from "./profile.js";
import { Race } from "./race.js";
import { PRESETS, RaceRulesSchema, type RaceRules } from "./rules.js";

export const raceFamily: Family<RaceRules> = {
  id: "race",
  description: "Two-player dice races on a shared track: tokens, dice, hitting, safe cells, blockades, bonus turns.",
  schema: RaceRulesSchema,
  presets: PRESETS,
  create: (rules) => new Race(rules),
  profile: raceProfile,
  quickCheck: { selfPlay: ["ab1", "ab2"], games: 200, skill: { strong: "ab2", weak: "random", games: 100 } },
  transforms: {
    evenSafeCells: {
      description: "Put a safe cell every `every` cells along the track (0 = none).",
      args: z.strictObject({ every: z.number().int().min(0).max(50) }),
      apply: (r, a) => ({
        ...r,
        safeCells: a.every > 0 ? Array.from({ length: Math.floor((r.trackLength - 1) / a.every) }, (_, i) => (i + 1) * a.every) : [],
      }),
    },
  },
};
