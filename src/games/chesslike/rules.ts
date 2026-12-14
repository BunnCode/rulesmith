/**
 * A chess-like ruleset is pure data. Every field here is a design knob that the
 * sweep tool can vary. Keep the engine (chesslike.ts) free of chess-specific
 * assumptions: anything a designer might want to change belongs here.
 */

export interface PieceSpec {
  name: string;
  /** Movement in Betza notation, see betza.ts. */
  betza: string;
  /** Material value in pawn-ish units. Omit to auto-estimate from mobility. */
  value?: number;
  /** Losing (all of) your royal pieces loses the game. */
  royal?: boolean;
  /** Piece symbols this piece may promote to on reaching the promotion zone. */
  promotesTo?: string[];
}

export type MirrorMode = "flip" | "rotate";
export type NoMovesResult = "draw" | "win" | "loss";

export interface ChesslikeRules {
  name: string;
  width: number;
  height: number;
  /** Key = single uppercase letter used in `setup` and in move notation. */
  pieces: Record<string, PieceSpec>;
  /**
   * Player 0's starting rows, starting from their back rank; "." = empty.
   * Player 1 gets the mirror image on the far side.
   */
  setup: string[];
  /** flip = chess-style (same files); rotate = 180° turn (point symmetric). */
  mirror: MirrorMode;
  /**
   * true: royal pieces may not be left attacked; no legal moves while attacked = checkmate.
   * false: "capture the king" — capturing the royal wins, no check concept at all.
   */
  checkRule: boolean;
  /** Result for the side to move when it has no legal moves and is not in check. */
  stalemate: NoMovesResult;
  /** How many ranks deep the promotion zone is at the far end. */
  promotionZone: number;
  /** Pieces that win the game by reaching the far rank (e.g. a "racing" goal). */
  goalPieces?: string[];
  /** A player left with no pieces at all loses. Also the main win if no piece is royal. */
  eliminationLoses: boolean;
  /** Draw after this many plies in total. */
  maxPlies: number;
  /** Draw after this many consecutive plies without a capture or promotion (0 = off). */
  noProgressPlies: number;
}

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

/** Shallow-ish structural copy + patch; pieces are merged by key. */
export function withRules(base: ChesslikeRules, patch: Partial<ChesslikeRules>): ChesslikeRules {
  return {
    ...base,
    ...patch,
    pieces: patch.pieces ? { ...base.pieces, ...patch.pieces } : base.pieces,
  };
}
