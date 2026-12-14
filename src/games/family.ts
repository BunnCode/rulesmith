import type { z } from "zod";
import type { AnyGame } from "../core/game.js";

/**
 * A game family = one engine + the schema of its JSON rulesets ("knobs").
 * Everything generic (workers, sweeps, the UI) builds games from `{ family, rules }` data.
 */
export interface Family<R = any> {
  id: string;
  description: string;
  /** Validates a ruleset and fills in defaults. Source of truth for types, ranges and docs. */
  schema: z.ZodType<R>;
  presets: Record<string, R>;
  /** Build a game from a ruleset that has already passed `schema`. */
  create(rules: R): AnyGame;
  /** Named, parameterised rule edits usable from declarative experiments. */
  transforms: Record<string, Transform<R>>;
  /**
   * Sensible bots for a first look at a ruleset of this family (the app's "Quick check"
   * and new experiments): self-play strengths (two or more, since metrics depend on
   * strength), games per strength, and a strong-vs-weak skill test.
   */
  quickCheck: QuickCheck;
}

export interface QuickCheck {
  selfPlay: string[];
  games: number;
  skill?: { strong: string; weak: string; games: number };
}

export interface Transform<R, A = any> {
  description: string;
  args: z.ZodType<A>;
  apply(rules: R, args: A): R;
}
