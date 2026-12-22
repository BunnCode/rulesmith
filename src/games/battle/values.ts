import { notBuilt, type Battle, type Compiled, type Filter, type Test } from "./compile.js";
import { playerRef, type BState, type Frame, type Player, type Ref } from "./state.js";

/** What holds in a state: current numbers, filters, conditions, and what picks point at. */

export type Zone = "deck" | "hand" | "table" | "discard";

/** The names of the cards in a zone, in order. */
export function namesIn(b: Battle, s: BState, p: Player, zone: Zone): string[] {
  const side = s.sides[p];
  if (zone === "deck") return side.deck.flatMap((n, def) => new Array<string>(n).fill(b.cards[def].name));
  return side[zone].map((ref) => b.cards[s.cards[ref]!.def].name);
}

/** The cards in play: the active player's first, each side in order of arrival. */
export const inPlay = (s: BState): Ref[] => [...s.sides[s.active].table, ...s.sides[1 - s.active].table];

const ownerOf = (s: BState, ref: Ref): Player => (ref < 0 ? (-1 - ref) as Player : s.cards[ref]!.owner);

/** A card's number or the damage on it; undefined if it has no such number. */
function numberOf(b: Battle, s: BState, ref: Ref, name: string): number | undefined {
  if (ref < 0) return undefined;
  const card = s.cards[ref]!;
  return name === "damage" ? card.damage : b.cards[card.def].numbers.get(name);
}

/** A card's number; one that it doesn't have counts as 0. */
export const num = (b: Battle, s: BState, ref: Ref, name: string): number => numberOf(b, s, ref, name) ?? 0;

/** A number that `ref` doesn't have passes no test, on either side. */
function passes(b: Battle, s: BState, ref: Ref, value: number | undefined, { how, than }: Test): boolean {
  const bound = typeof than === "string" ? numberOf(b, s, ref, than) : than;
  if (value === undefined || bound === undefined) return false;
  return how === "atLeast" ? value >= bound : how === "atMost" ? value <= bound : value === bound;
}

/** Whether a card in play is like this. */
export function matches(b: Battle, s: BState, ref: Ref, filter: Filter, f: Frame): boolean {
  const card = s.cards[ref]!;
  if (filter.attacking !== undefined) throw notBuilt("attacking");
  if (filter.of && (card.owner === f.you) !== (filter.of === "you")) return false;
  if (filter.type && b.cards[card.def].type !== filter.type) return false;
  if (filter.other && ref === f.self) return false;
  if (filter.ready !== undefined && card.ready !== filter.ready) return false;
  // Its owner's latest turn is this one or the one before.
  if (filter.here && card.arrived >= (card.owner === s.active ? s.turn : s.turn - 1)) return false;
  return filter.tests.every((test) => passes(b, s, ref, numberOf(b, s, ref, test.what), test));
}

export function holds({ word, node }: Compiled, f: Frame, s: BState, b: Battle): boolean {
  if (word === "you") {
    const { life, resources } = s.sides[f.you];
    return node.you.every((test: Test) => passes(b, s, f.self, test.what === "life" ? life : resources[test.what], test));
  }
  if (word === "happened") {
    // Without `who`, a card event means this card, and a player's event means you.
    return s.happened.some(({ event, who }) => event === node.happened
      && (node.who ? (ownerOf(s, who) === f.you) === (node.who === "you") : who === f.self || who === playerRef(f.you)));
  }
  throw notBuilt(word);
}

/** Every card or player that a pick means. */
export function refsOf({ word, node }: Compiled, f: Frame, s: BState, b: Battle): Ref[] {
  if (word === "each") return inPlay(s).filter((ref) => matches(b, s, ref, node.each, f));
  throw notBuilt(word);
}
