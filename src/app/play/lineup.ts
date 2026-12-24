import type { Seating } from "../../games/family.js";

/**
 * Which deck (or other pre-game choice) each seat plays on the Play page. The ruleset names a
 * lineup; a person may pick another for their games, which never changes the ruleset. Free of
 * React and of the browser's storage, so it can be tested.
 */

/** A lineup picked earlier, and the ruleset's own at that time. */
export interface Remembered { own: string[]; picked: string[] }

const same = (a: unknown, b: string[]) => Array.isArray(a) && a.length === b.length && b.every((x, i) => a[i] === x);

export const remember = (seating: Seating, rules: unknown, picked: string[]): Remembered => ({ own: seating.lineup(rules), picked });

/**
 * The lineup to begin with: the remembered one, unless the ruleset has named other decks since
 * (then that is the newer choice) or no longer has one of them.
 */
export function firstLineup(seating: Seating, rules: unknown, saved: unknown): string[] {
  const own = seating.lineup(rules), known = seating.entries(rules);
  const { own: then, picked } = (saved ?? {}) as Partial<Remembered>;
  return same(then, own) && Array.isArray(picked) && picked.length === own.length && picked.every((x) => known.includes(x)) ? [...picked] : own;
}
