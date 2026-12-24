import type { Rng } from "../../core/rng.js";
import { inFileOrder, UNKNOWN, type BState, type Frame, type Player, type Step } from "./state.js";

/**
 * What a player knows. An observation is a state in which the other player's unknown cards have
 * no name and are counted in their deck, so hand and deck are one pool. It must be the same
 * whichever of these cards is where: unknown cards in a hand therefore stand by id, not in file order;
 * those in a known place of the deck have ids that go by the place (`choices.ts`).
 */

export function observe(s: BState, p: Player): BState {
  const other = s.sides[1 - p], cards = s.cards.slice(), deck = other.deck.slice(), { top, bottom } = other;
  const known = other.hand.filter((ref) => cards[ref]!.known & (1 << p));
  const unknown = other.hand.filter((ref) => !known.includes(ref)).sort((x, y) => x - y);
  for (const ref of [...unknown, ...top, ...bottom]) {
    if (cards[ref]!.known & (1 << p)) continue;
    deck[cards[ref]!.def]++;
    cards[ref] = { ...cards[ref]!, def: UNKNOWN };
  }
  const sides: BState["sides"] = [...s.sides];
  sides[1 - p] = { ...other, deck, hand: [...unknown, ...known] };
  const queue = s.queue.length ? s.queue.map((step) => seenStep(step, p)) : [];
  return { ...s, sides, cards, queue, later: s.later.map((one) => ({ ...one, f: seenFrame(one.f, p) })), _legal: undefined, _attacks: undefined, _now: undefined };
}

const seenFrame = (f: Frame, p: Player): Frame => (f.hidden & (1 << p) ? { ...f, it: [] } : f);

/** What a step tells p. */
function seenStep(step: Step, p: Player): Step {
  // How far the other player has got with their cards would tell which ones they moved.
  if (step.t === "putBack" && step.p !== p) return { ...step, from: 0 };
  const seen = (f: Frame): Frame => seenFrame(f, p);
  if (step.t === "do") return { ...step, frames: step.frames.map(seen) };
  return step.t === "choose" || step.t === "offer" || step.t === "search" || step.t === "random" || step.t === "option" ? { ...step, f: seen(step.f) } : step;
}

/** Deals the unknown cards out of the pool at random: a state in which p would see `obs`. */
export function determinize(obs: BState, p: Player, rng: Rng): BState {
  const other = obs.sides[1 - p], cards = obs.cards.slice(), deck = other.deck.slice();
  let left = deck.reduce((sum, n) => sum + n, 0);
  for (const ref of [...other.hand, ...other.top, ...other.bottom]) {
    if (cards[ref]!.def !== UNKNOWN) continue;
    let def = 0;
    for (let at = Math.floor(rng() * left); at >= deck[def]; def++) at -= deck[def];
    deck[def]--;
    left--;
    cards[ref] = { ...cards[ref]!, def };
  }
  const s: BState = { ...obs, cards, sides: [...obs.sides], _legal: undefined, _attacks: undefined, _now: undefined };
  s.sides[1 - p] = { ...other, deck, hand: inFileOrder(s, other.hand.slice()) };
  return s;
}
