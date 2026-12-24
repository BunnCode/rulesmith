import type { z } from "zod";
import type { ContentLog } from "../core/content.js";
import type { AnyGame } from "../core/game.js";
import type { ProfileOptions, RuleProfile } from "../core/profile.js";

/**
 * A game family = one engine + the schema of its JSON rulesets ("knobs").
 * Everything generic (workers, sweeps, the UI) builds games from `{ family, rules }` data.
 */
export interface Family<R = any> {
  id: string;
  description: string;
  /** Validates a ruleset and fills in defaults. Source of truth for types, ranges and docs. */
  schema: z.ZodType<R>;
  /**
   * JSON Schemas for editors and forms, one per kind of file ("rules", …), for a family that
   * keeps a ruleset in several files or whose `schema` `z.toJSONSchema` can't describe. With a
   * ruleset, its own words are the choices.
   */
  jsonSchemas?(rules?: unknown): Record<string, object>;
  presets: Record<string, R>;
  /** Build a game from a ruleset that has already passed `schema`. */
  create(rules: R): AnyGame;
  /** What this ruleset simplifies compared with the game it stands for; every report lists it. */
  notes?(rules: R): string[];
  /** Named, parameterised rule edits usable from declarative experiments. */
  transforms: Record<string, Transform<R>>;
  /**
   * Sensible bots for a first look at a ruleset of this family (the app's "Quick check"
   * and new experiments): self-play strengths (two or more, since metrics depend on
   * strength), games per strength, and a strong-vs-weak skill test.
   */
  quickCheck: QuickCheck;
  /**
   * What the rules imply without play (docs/measurement-strategy.md P1): exact rule
   * properties, models with stated assumptions, and predictions for sweep metrics. Pure and
   * browser-safe; the ruleset editor runs it after every edit, so keep it under ~1 s.
   */
  profile?(rules: R, opts?: ProfileOptions): RuleProfile;
  /** Pre-game choices per seat (decks, factions…): people pick them on the Play page. */
  seating?: Seating<R>;
  /**
   * The same choices for meta experiments: matchups between every pair of entries, the Nash
   * meta and card impact (src/analysis/meta.ts, cards.ts). Without it the family has none.
   */
  meta?: Seating<R>;
  /**
   * What each player was dealt, drew and played in a recorded game, parsed from its move
   * texts (card impact). Pure: old runs get it on re-analysis.
   */
  content?(moves: string[], actors: number[]): ContentLog | null;
}

/** How a family seats pre-game choices ("entries", e.g. decks). */
export interface Seating<R = any> {
  /** What one entry is called, e.g. "deck". */
  noun: string;
  /** The entries a ruleset offers (a meta stage uses all of them unless it lists some). */
  entries(rules: R): string[];
  /** The entry each seat plays in this ruleset. */
  lineup(rules: R): string[];
  /** The ruleset with seat p playing lineup[p]. */
  seat(rules: R, lineup: string[]): R;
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
