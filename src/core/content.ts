/**
 * What content (cards) each player saw and used in one game. A family derives it from a
 * recorded game's move texts (`Family.content`), so it applies to every saved run; card
 * impact (src/analysis/cards.ts) is computed from it. Every list is per player, in order.
 */
export interface ContentLog {
  /**
   * Cards dealt to the player before their first decision: the random opening deal, before
   * any mulligan. Whether a card is in it is decided by chance alone, which is what makes
   * its effect on the result a randomised (causal) comparison.
   */
  opening: string[][];
  /** Cards drawn after that (mulligan redraws included). */
  drawn: string[][];
  /** Cards played (cast). */
  played: string[][];
  /** Cards used up another way, e.g. played face down as a resource. */
  other: string[][];
}
