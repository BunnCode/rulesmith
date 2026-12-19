import { z } from "zod";
import type { Family } from "../family.js";
import { Lines } from "./lines.js";
import { linesProfile } from "./profile.js";
import { LinesRulesSchema, PRESETS, type LinesRules } from "./rules.js";

export const linesFamily: Family<LinesRules> = {
  id: "lines",
  description: "Two-player k-in-a-row placement games: board size, k, gravity, stones per turn, pie rule, misère.",
  schema: LinesRulesSchema,
  presets: PRESETS,
  create: (rules) => new Lines(rules),
  profile: linesProfile,
  // Two adjacent depths: even and odd depths can disagree about seat bias (plan.md warning 13).
  quickCheck: { selfPlay: ["ab2", "ab3"], games: 120, skill: { strong: "ab3", weak: "ab1", games: 40 } },
  transforms: {
    resize: {
      description: "Change the board size (and optionally k) in one step.",
      args: z.strictObject({
        width: z.number().int().min(2).max(19),
        height: z.number().int().min(2).max(19),
        k: z.number().int().min(2).max(9).optional(),
      }),
      apply: (r, a) => ({ ...r, width: a.width, height: a.height, k: a.k ?? r.k }),
    },
  },
};
