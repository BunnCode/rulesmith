import { z } from "zod";

/**
 * A game played by people in the app (M2 "human telemetry"): the same record format as
 * sweep games, plus who sat where and a quick rating. Saved as one JSON line per game in
 * playtests/<family>.jsonl. Over time this shows which metrics track what players enjoy.
 */

export const RatingSchema = z.strictObject({
  fun: z.number().int().min(1).max(5).describe("How much fun the game was (1–5)"),
  tension: z.number().int().min(1).max(5).describe("How tense / uncertain the outcome felt (1–5)"),
  agency: z.number().int().min(1).max(5).describe("How much your decisions mattered (1–5)"),
});
export type Rating = z.infer<typeof RatingSchema>;

/** The seat label stored for a person (agents are stored by their spec, e.g. "ab2"). */
export const HUMAN = "human";

export const PlaytestSchema = z.strictObject({
  format: z.literal(1),
  family: z.string(),
  /** The ruleset's library name (or preset), for grouping; `rules` is what was actually played. */
  ruleset: z.string(),
  rules: z.record(z.string(), z.unknown()),
  /** Per seat: "human" or an agent spec. */
  seats: z.array(z.string()).min(1),
  /** Seeds the chance outcomes and the bots. */
  seed: z.number().int(),
  playedAt: z.string(),
  durationSec: z.number().min(0),
  /** Undo was used (the moves are the final line of play only). */
  undos: z.number().int().min(0),
  record: z.object({
    moves: z.array(z.string()),
    actors: z.array(z.number().int()),
    plies: z.number().int().min(0),
    scores: z.array(z.number()).nullable(),
    results: z.array(z.number()),
    winner: z.number().int().nullable(),
    reason: z.string(),
  }).passthrough(),
  /** Null when the player skipped the rating, or the game was abandoned. */
  rating: RatingSchema.nullable(),
  note: z.string().max(2000).optional(),
});
export type Playtest = z.infer<typeof PlaytestSchema>;
