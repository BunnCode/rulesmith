import type { Rng } from "../../core/rng.js";
import { inFileOrder, UNKNOWN, type BState, type Player } from "./state.js";

/**
 * What a player knows. An observation is a state in which the other player's unknown cards have
 * no name and are counted in their deck, so hand and deck are one pool. It must be the same
 * whichever of these cards is where: unknown cards therefore stand by id, not in file order.
 */

export function observe(s: BState, p: Player): BState {
  const other = s.sides[1 - p], cards = s.cards.slice(), deck = other.deck.slice();
  const known = other.hand.filter((ref) => cards[ref]!.known & (1 << p));
  const unknown = other.hand.filter((ref) => !known.includes(ref)).sort((x, y) => x - y);
  for (const ref of unknown) {
    deck[cards[ref]!.def]++;
    cards[ref] = { ...cards[ref]!, def: UNKNOWN };
  }
  const sides: BState["sides"] = [...s.sides];
  sides[1 - p] = { ...other, deck, hand: [...unknown, ...known] };
  return { ...s, sides, cards, _legal: undefined, _now: undefined };
}

/** Deals the unknown cards out of the pool at random: a state in which p would see `obs`. */
export function determinize(obs: BState, p: Player, rng: Rng): BState {
  const other = obs.sides[1 - p], cards = obs.cards.slice(), deck = other.deck.slice();
  let left = deck.reduce((sum, n) => sum + n, 0);
  for (const ref of other.hand) {
    if (cards[ref]!.def !== UNKNOWN) continue;
    let def = 0;
    for (let at = Math.floor(rng() * left); at >= deck[def]; def++) at -= deck[def];
    deck[def]--;
    left--;
    cards[ref] = { ...cards[ref]!, def };
  }
  const s: BState = { ...obs, cards, sides: [...obs.sides], _legal: undefined, _now: undefined };
  s.sides[1 - p] = { ...other, deck, hand: inFileOrder(s, other.hand.slice()) };
  return s;
}
