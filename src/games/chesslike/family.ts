import { z } from "zod";
import type { Family } from "../family.js";
import { parseBetza } from "./betza.js";
import { Chesslike, estimateValue } from "./chesslike.js";
import { ChesslikeRulesSchema, PRESETS, withRules, type ChesslikeRules } from "./rules.js";

/**
 * Swap a piece's movement. The new piece's value is scaled relative to the old one
 * (by estimated mobility), so the AI's evaluation stays on the same scale as the
 * hand-set values of the other pieces. Otherwise the AI would mis-value the new
 * piece and we'd be measuring evaluation error, not the rule change.
 */
export function replacePiece(r: ChesslikeRules, symbol: string, name: string, betza: string): ChesslikeRules {
  const old = r.pieces[symbol];
  if (!old) throw new Error(`replacePiece: no piece ${symbol}`);
  const est = (b: string) => estimateValue(parseBetza(b), r.width, r.height);
  const value = old.value !== undefined
    ? Math.round((old.value * est(betza)) / est(old.betza) * 100) / 100
    : undefined;
  return withRules(r, { pieces: { [symbol]: { ...old, name, betza, value } } });
}

export const chesslikeFamily: Family<ChesslikeRules> = {
  id: "chesslike",
  description: "Two-player chess-like games on a rectangular board; pieces defined in Betza notation.",
  schema: ChesslikeRulesSchema,
  presets: PRESETS,
  create: (rules) => new Chesslike(rules),
  // ab2 and ab3: several mini6 effects reverse between depth 2 and 3 (plan.md, M1b).
  quickCheck: { selfPlay: ["ab2", "ab3"], games: 120, skill: { strong: "ab3", weak: "ab1", games: 40 } },
  transforms: {
    replacePiece: {
      description: "Give a piece new movement, rescaling its value by estimated mobility.",
      args: z.strictObject({
        symbol: z.string().describe("Piece to replace"),
        name: z.string().describe("New display name"),
        betza: z.string().describe("New movement"),
      }),
      apply: (r, a) => replacePiece(r, a.symbol, a.name, a.betza),
    },
  },
};
