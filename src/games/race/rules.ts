import { z } from "zod";

/**
 * `race`: two players race their tokens along one shared track, moving by dice. A generic
 * dice-race family (no specific commercial game): track length, token count, dice,
 * hitting (landing on opponents sends them back), safe cells, blockades, exact finish,
 * bonus turns and an entry roll are all knobs. Dice rolls are explicit chance nodes.
 */
export const RaceRulesSchema = z.object({
  name: z.string().min(1).describe("Ruleset name"),
  trackLength: z.number().int().min(4).max(100).describe("Cells on the track; tokens enter at cell 1 and finish past the last cell"),
  tokens: z.number().int().min(1).max(6).describe("Tokens per player; all must finish to win"),
  dice: z.number().int().min(1).max(3).describe("Dice rolled per turn"),
  faces: z.number().int().min(2).max(12).describe("Faces per die (1..faces)"),
  splitDice: z.boolean().default(true)
    .describe("true: each die moves a token separately (one decision per die); false: move one token by the sum"),
  hitting: z.boolean().default(true)
    .describe("Landing on opponent tokens (off a safe cell) sends them back to the start"),
  safeCells: z.array(z.number().int().min(1).max(100)).default([])
    .describe("Cells where tokens cannot be hit"),
  blockades: z.boolean().default(false)
    .describe("Two or more tokens of one player on a cell block it: the opponent can neither land on it nor pass it"),
  exactFinish: z.boolean().default(false)
    .describe("Finishing needs the exact count (overshooting is not allowed)"),
  enterOn: z.enum(["any", "highest"]).default("any")
    .describe("Which die value lets a token enter the track: any, or only the highest face"),
  bonusTurn: z.enum(["none", "doubles", "highest"]).default("none")
    .describe("Roll again after: never, any doubles (2+ dice all equal), or any die showing the highest face"),
  maxTurns: z.number().int().min(10).max(2000).default(400)
    .describe("Draw after this many turns in total (a safety limit)"),
}).superRefine((r, ctx) => {
  for (const c of r.safeCells) {
    if (c > r.trackLength) ctx.addIssue({ code: "custom", message: `safe cell ${c} is past the track end (${r.trackLength})`, path: ["safeCells"] });
  }
  if (r.bonusTurn === "doubles" && r.dice < 2) ctx.addIssue({ code: "custom", message: "doubles need at least 2 dice", path: ["bonusTurn"] });
});

export type RaceRules = z.output<typeof RaceRulesSchema>;

const base = {
  splitDice: true, hitting: true, safeCells: [] as number[], blockades: false, exactFinish: false,
  enterOn: "any", bonusTurn: "none", maxTurns: 400,
} as const;

export const PRESETS: Record<string, RaceRules> = {
  /** Small and fast: 2 tokens, one six-sided die, 16 cells. */
  dash16: { ...base, safeCells: [], name: "dash-16", trackLength: 16, tokens: 2, dice: 1, faces: 6 },
  /** The sweep base: 3 tokens, two dice used separately, 24 cells with three safe cells. */
  race24: { ...base, name: "race-24", trackLength: 24, tokens: 3, dice: 2, faces: 6, safeCells: [6, 12, 18] },
  /** Long and tactical: 4 tokens, blockades, an entry roll and bonus turns on doubles. */
  long40: {
    ...base, name: "long-40", trackLength: 40, tokens: 4, dice: 2, faces: 6, safeCells: [8, 16, 24, 32],
    blockades: true, enterOn: "highest", bonusTurn: "doubles",
  },
};
