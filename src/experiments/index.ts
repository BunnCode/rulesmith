import { MINI6, withRules, type ChesslikeRules } from "../games/chesslike/rules.js";
import type { Experiment } from "../sim/experiment.js";
import { parseBetza } from "../games/chesslike/betza.js";
import { estimateValue } from "../games/chesslike/chesslike.js";

/**
 * Experiments are where design questions get written down. Add a new one by
 * defining axes of variation over a base ruleset. Each axis value is a patch.
 */

/**
 * Swap a piece's movement. The new piece's value is scaled relative to the old one
 * (by estimated mobility), so the AI's evaluation stays on the same scale as the
 * hand-set values of the other pieces. Otherwise the AI would mis-value the new
 * piece and we'd be measuring evaluation error, not the rule change.
 */
const replacePiece = (r: ChesslikeRules, symbol: string, name: string, betza: string): ChesslikeRules => {
  const old = r.pieces[symbol];
  const est = (b: string) => estimateValue(parseBetza(b), r.width, r.height);
  const value = old.value !== undefined
    ? Math.round((old.value * est(betza)) / est(old.betza) * 100) / 100
    : undefined;
  return withRules(r, { pieces: { [symbol]: { ...old, name, betza, value } } });
};

export const EXPERIMENTS: Record<string, Experiment> = {
  "mini6-rules": {
    name: "mini6-rules",
    description: "How do the check rule, stalemate outcome and pawn double-step change a 6x6 chess-like game?",
    base: MINI6,
    axes: [
      {
        name: "king",
        values: [
          { label: "checkmate", patch: (r) => withRules(r, { checkRule: true }) },
          { label: "capture", patch: (r) => withRules(r, { checkRule: false }) },
        ],
      },
      {
        name: "stalemate",
        values: [
          { label: "draw", patch: (r) => withRules(r, { stalemate: "draw" }) },
          { label: "loses", patch: (r) => withRules(r, { stalemate: "loss" }) },
        ],
      },
      {
        name: "pawn",
        values: [
          { label: "single", patch: (r) => r },
          {
            label: "double",
            patch: (r) => withRules(r, { pieces: { P: { ...r.pieces.P, betza: "mfWcfFifmW2" } } }),
          },
        ],
      },
    ],
    selfPlayAgent: "ab2",
    selfPlayGames: 200,
    skill: { strong: "ab3", weak: "ab2", games: 60 },
  },

  "mini6-knight-swap": {
    name: "mini6-knight-swap",
    description: "Replace the knight with fairy pieces of similar mobility and see what changes.",
    base: MINI6,
    axes: [
      {
        name: "N",
        values: [
          { label: "knight N", patch: (r) => r },
          { label: "wazir+dabbaba WD", patch: (r) => replacePiece(r, "N", "Woody Rook", "WD") },
          { label: "ferz+alfil FA", patch: (r) => replacePiece(r, "N", "Modern Elephant", "FA") },
          { label: "ferz+dabbaba FD", patch: (r) => replacePiece(r, "N", "Fad", "FD") },
          { label: "camel C", patch: (r) => replacePiece(r, "N", "Camel", "C") },
          { label: "nightrider NN", patch: (r) => replacePiece(r, "N", "Nightrider", "NN") },
          { label: "mann K", patch: (r) => replacePiece(r, "N", "Mann", "K") },
          { label: "knight+wazir NW", patch: (r) => replacePiece(r, "N", "Knight-Wazir", "NW") },
        ],
      },
    ],
    selfPlayAgent: "ab2",
    selfPlayGames: 200,
    skill: { strong: "ab3", weak: "ab2", games: 60 },
  },
};
