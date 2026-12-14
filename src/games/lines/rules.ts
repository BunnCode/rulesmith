import { z } from "zod";

/**
 * `lines`: two players place stones on a rectangular board; the first to make an unbroken
 * line of `k` (orthogonal or diagonal) wins. Covers the whole k-in-a-row family with
 * generic knobs: board size, k, gravity (stones drop to the lowest empty cell of a
 * column), stones per turn (a bigger later turn offsets the first player's head start),
 * the pie rule (the second player may take over the first player's opening instead of
 * replying), overlines and misère. Every field is a design knob (see chesslike/rules.ts).
 */
export const LinesRulesSchema = z.object({
  name: z.string().min(1).describe("Ruleset name"),
  width: z.number().int().min(2).max(19).describe("Board width in cells"),
  height: z.number().int().min(2).max(19).describe("Board height in cells"),
  k: z.number().int().min(2).max(9).describe("Stones in a row needed to win"),
  gravity: z.boolean().default(false)
    .describe("true: a stone drops to the lowest empty cell of its column, so a move is a column choice"),
  firstTurnStones: z.number().int().min(1).max(4).default(1)
    .describe("Stones the first player places on the very first turn"),
  stonesPerTurn: z.number().int().min(1).max(4).default(1)
    .describe("Stones placed on every later turn (one ply each; the turn passes after the last)"),
  pie: z.boolean().default(false)
    .describe("Pie rule: on the second turn the second player may 'swap', taking over the opening stones as their own instead of placing"),
  overline: z.enum(["wins", "doesNotWin"]).default("wins")
    .describe("Whether a line longer than k counts (doesNotWin = exactly k, as some traditional rules require)"),
  misere: z.boolean().default(false)
    .describe("Misère: completing a line loses instead of winning"),
  fullBoard: z.enum(["draw", "firstLoses", "secondLoses"]).default("draw")
    .describe("Result when the board fills up with no line"),
}).superRefine((r, ctx) => {
  if (r.k > Math.max(r.width, r.height)) {
    ctx.addIssue({ code: "custom", message: `k = ${r.k} does not fit on a ${r.width}x${r.height} board`, path: ["k"] });
  }
  if (r.width * r.height > 361) ctx.addIssue({ code: "custom", message: "at most 361 cells", path: ["width"] });
});

export type LinesRules = z.output<typeof LinesRulesSchema>;
export type LinesRulesInput = z.input<typeof LinesRulesSchema>;

const base = { gravity: false, firstTurnStones: 1, stonesPerTurn: 1, pie: false, overline: "wins", misere: false, fullBoard: "draw" } as const;

/** Small boards are exactly solvable (src/analysis/solver.ts): ground truth for seat bias. */
export const PRESETS: Record<string, LinesRules> = {
  /** 3x3, three in a row: a known draw. */
  line3: { ...base, name: "line-3x3-k3", width: 3, height: 3, k: 3 },
  /** 4x3, three in a row: small enough to solve exactly, and not a draw. */
  line43: { ...base, name: "line-4x3-k3", width: 4, height: 3, k: 3 },
  /** 4x4, three in a row. */
  line4: { ...base, name: "line-4x4-k3", width: 4, height: 4, k: 3 },
  /** 5x4 with gravity, four in a row: a small drop game, still solvable. */
  drop54: { ...base, name: "drop-5x4-k4", width: 5, height: 4, k: 4, gravity: true },
  /** 6x5 with gravity, four in a row: a mid-size drop game for sweeps. */
  drop65: { ...base, name: "drop-6x5-k4", width: 6, height: 5, k: 4, gravity: true },
  /** 9x9, five in a row: the open-board placement game. */
  five9: { ...base, name: "five-9x9-k5", width: 9, height: 9, k: 5 },
};
