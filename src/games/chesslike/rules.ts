import { z } from "zod";
import { parseBetza } from "./betza.js";

/**
 * A chess-like ruleset is pure data. Every field is a design knob that sweeps, the
 * editor (M2), samplers and LLM-proposed variants (M4) can vary. This schema is the
 * single source of truth: TypeScript types, validation, defaults, ranges and
 * descriptions (and JSON Schema via `z.toJSONSchema`) all come from it.
 * Keep the engine (chesslike.ts) free of chess-specific assumptions: anything a
 * designer might want to change belongs here.
 */

const PieceSymbol = z.string().regex(/^[A-Z]$/, "piece symbols are single uppercase letters");

export const PieceSpecSchema = z.object({
  name: z.string().min(1).describe("Display name"),
  betza: z.string().min(1).describe("Movement in Betza notation (see betza.ts), e.g. N, R, mfWcfF"),
  value: z.number().min(0).max(100).optional()
    .describe("Material value in pawn-ish units for the AI's evaluation. Omit to auto-estimate from mobility"),
  royal: z.boolean().optional().describe("Losing all of your royal pieces loses the game"),
  promotesTo: z.array(PieceSymbol).optional()
    .describe("Piece symbols this piece may promote to on reaching the promotion zone"),
});

export const ChesslikeRulesSchema = z.object({
  name: z.string().min(1).describe("Ruleset name"),
  width: z.number().int().min(3).max(16).describe("Board width in squares"),
  height: z.number().int().min(3).max(16).describe("Board height in squares"),
  pieces: z.record(PieceSymbol, PieceSpecSchema)
    .describe("Piece types, keyed by the letter used in setup and move notation"),
  setup: z.array(z.string()).min(1).max(7)
    .describe("Player 0's starting rows from their back rank; '.' = empty. Player 1 gets the mirror image"),
  mirror: z.enum(["flip", "rotate"]).default("flip")
    .describe("flip = chess-style (same files); rotate = 180° turn (point symmetric)"),
  checkRule: z.boolean().default(true)
    .describe("true: royals may not be left attacked, no moves while attacked = checkmate. false: capture the royal to win"),
  stalemate: z.enum(["draw", "win", "loss"]).default("draw")
    .describe("Result for the side to move when it has no legal moves and is not in check"),
  promotionZone: z.number().int().min(0).max(8).default(1)
    .describe("How many ranks deep the promotion zone is at the far end"),
  goalPieces: z.array(PieceSymbol).optional()
    .describe("Pieces that win the game by reaching the far rank"),
  eliminationLoses: z.boolean().default(true)
    .describe("A player left with no pieces at all loses (the main win if no piece is royal)"),
  maxPlies: z.number().int().min(10).max(2000).default(200)
    .describe("Draw after this many plies in total"),
  noProgressPlies: z.number().int().min(0).max(1000).default(60)
    .describe("Draw after this many consecutive plies without a capture or promotion (0 = off)"),
}).superRefine((r, ctx) => {
  const issue = (message: string, path: (string | number)[]) => ctx.addIssue({ code: "custom", message, path });
  const symbols = Object.keys(r.pieces);
  if (symbols.length > 26) issue("at most 26 piece types", ["pieces"]);
  for (const [sym, p] of Object.entries(r.pieces)) {
    try { parseBetza(p.betza); } catch (e) { issue((e as Error).message, ["pieces", sym, "betza"]); }
    for (const t of p.promotesTo ?? []) {
      if (!(t in r.pieces)) issue(`${sym} promotes to unknown piece ${t}`, ["pieces", sym, "promotesTo"]);
    }
  }
  if (r.setup.length > Math.floor(r.height / 2)) {
    issue(`setup has ${r.setup.length} rows; a ${r.height}-high board allows ${Math.floor(r.height / 2)}`, ["setup"]);
  }
  r.setup.forEach((row, y) => {
    if (row.length !== r.width) issue(`row "${row}" is not ${r.width} wide`, ["setup", y]);
    for (const c of row) if (c !== "." && !(c in r.pieces)) issue(`unknown piece "${c}"`, ["setup", y]);
  });
  for (const g of r.goalPieces ?? []) if (!(g in r.pieces)) issue(`unknown goal piece ${g}`, ["goalPieces"]);
});

export type PieceSpec = z.output<typeof PieceSpecSchema>;
/** A complete, validated ruleset (all defaults filled in). */
export type ChesslikeRules = z.output<typeof ChesslikeRulesSchema>;
/** What a ruleset author must write: fields with defaults may be omitted. */
export type ChesslikeRulesInput = z.input<typeof ChesslikeRulesSchema>;
export type MirrorMode = ChesslikeRules["mirror"];
export type NoMovesResult = ChesslikeRules["stalemate"];

export const CHESS_PIECES: Record<string, PieceSpec> = {
  K: { name: "King", betza: "K", royal: true },
  Q: { name: "Queen", betza: "Q", value: 9 },
  R: { name: "Rook", betza: "R", value: 5 },
  B: { name: "Bishop", betza: "B", value: 3.25 },
  N: { name: "Knight", betza: "N", value: 3 },
  P: { name: "Pawn", betza: "mfWcfFifmW2", value: 1, promotesTo: ["Q", "R", "B", "N"] },
};

/** Orthodox chess minus castling, en passant and repetition. Baseline for comparison. */
export const CHESS: ChesslikeRules = {
  name: "chess-8x8",
  width: 8,
  height: 8,
  pieces: CHESS_PIECES,
  setup: ["RNBQKBNR", "PPPPPPPP"],
  mirror: "flip",
  checkRule: true,
  stalemate: "draw",
  promotionZone: 1,
  eliminationLoses: true,
  maxPlies: 300,
  noProgressPlies: 100,
};

/**
 * A small, fast 6x6 starting point for experiments: sweeps run ~10x faster
 * than on 8x8, which matters when exploring many variants.
 */
export const MINI6: ChesslikeRules = {
  name: "mini-6x6",
  width: 6,
  height: 6,
  pieces: {
    ...CHESS_PIECES,
    P: { name: "Pawn", betza: "mfWcfF", value: 1, promotesTo: ["Q", "R", "B", "N"] },
  },
  setup: ["RNBKQR", "PPPPPP"],
  mirror: "flip",
  checkRule: true,
  stalemate: "draw",
  promotionZone: 1,
  eliminationLoses: true,
  maxPlies: 200,
  noProgressPlies: 60,
};

export const PRESETS: Record<string, ChesslikeRules> = {
  chess: CHESS,
  mini6: MINI6,
};

/** Shallow-ish structural copy + patch; pieces are merged by key. Not validated: see parseRules. */
export function withRules(base: ChesslikeRules, patch: Partial<ChesslikeRules>): ChesslikeRules {
  return {
    ...base,
    ...patch,
    pieces: patch.pieces ? { ...base.pieces, ...patch.pieces } : base.pieces,
  };
}
