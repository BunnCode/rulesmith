import type { Battle } from "./compile.js";
import type { BState, Player, Ref } from "./state.js";

/**
 * Where cards can be. This file is the only list of the built-in zones; a game adds its own in
 * `zones`, and the cards there are in `BSide.piles`. Cards in a deck have no place of their own
 * except those that somebody knows, so nothing can look for a card there.
 */

export interface ZoneDef {
  /** What players call it, unless the rules rename it. */
  label: string;
  /** What sentences call it, if that isn't the label. */
  said?: string;
  /** Not everybody sees the cards there. */
  hidden?: true;
  /** Scenarios don't list it: the moves lead there. */
  passing?: true;
}

export const BUILT_IN: Record<string, ZoneDef> = {
  deck: { label: "Deck", hidden: true },
  hand: { label: "Hand", hidden: true },
  table: { label: "Table" },
  discard: { label: "Discard", said: "discard pile" },
  stack: { label: "Stack", passing: true },
  /** The cards that defend from the hand. */
  combat: { label: "Attack", passing: true },
};

/** Cards in these zones are in play. */
export const IN_PLAY = ["table", "combat"];

/** The zones of a game with these zones of its own that a filter can look in. */
export const searched = (own: string[]): string[] => ["table", "combat", "stack", "hand", "discard", ...own];

/** Those of them whose cards everybody sees. */
export const seenByAll = (own: string[]): string[] => searched(own).filter((zone) => !BUILT_IN[zone]?.hidden);

/** The zones that scenarios can fill and count. */
export const listed = (own: string[]): string[] => [...Object.keys(BUILT_IN).filter((zone) => !BUILT_IN[zone].passing), ...own];

/** A player's cards in a zone, in order. Of a deck, only those that lie in a known place. */
export function refsIn(s: BState, p: Player, zone: string): Ref[] {
  const side = s.sides[p];
  switch (zone) {
    case "hand": case "table": case "discard": return side[zone];
    case "deck": return [...side.top, ...side.bottom];
    case "stack": return s.stack.flatMap(({ card, f }) => (card && f.you === p ? [f.self] : []));
    case "combat": return p !== s.active && s.combat ? s.combat.cards : [];
    default: return side.piles[zone];
  }
}

/** The zone that a card outside the decks is in; undefined while it is being paid for, or gone. */
export function zoneOf(s: BState, ref: Ref): string | undefined {
  const { owner } = s.cards[ref]!;
  return searched(Object.keys(s.sides[owner].piles)).find((zone) => refsIn(s, owner, zone).includes(ref));
}

/** The names of the cards in a zone, in order. */
export function namesIn(b: Battle, s: BState, p: Player, zone: string): string[] {
  const loose = zone === "deck" ? s.sides[p].deck.flatMap((n, def) => new Array<number>(n).fill(def)) : [];
  return [...loose, ...refsIn(s, p, zone).map((ref) => s.cards[ref]!.def)].map((def) => b.cards[def].name);
}

/** A player's cards in play: on the table in order of arrival, then those that defend. */
export function inPlayOf(s: BState, p: Player): Ref[] {
  const { table } = s.sides[p];
  return p !== s.active && s.combat?.cards.length ? [...table, ...s.combat.cards] : table;
}

/** The cards in play, the active player's first. */
export const inPlay = (s: BState): Ref[] => [...s.sides[s.active].table, ...inPlayOf(s, 1 - s.active as Player)];

export const isInPlay = (s: BState, ref: Ref): boolean => inPlayOf(s, s.cards[ref]!.owner).includes(ref);

/** Whether a card is still anywhere: a token isn't once it has left play. */
export const isAnywhere = (s: BState, ref: Ref): boolean => zoneOf(s, ref) !== undefined || s.sides[s.cards[ref]!.owner].top.includes(ref);
