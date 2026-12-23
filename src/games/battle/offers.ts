import type { Run } from "./blocks/block.js";
import { ask, enoughFor } from "./choices.js";
import type { Battle } from "./compile.js";
import { doNext, type BState, type Frame, type Offered, type Step } from "./state.js";
import { ownerOf, refsOf } from "./values.js";
import { isAnywhere, isInPlay, zoneOf } from "./zones.js";

/**
 * What a player may do or refuse. If the first effect lets them choose a card, that is the question: a
 * card, or `no`. Otherwise it is `yes` or `no`. Who can't do it isn't asked, and that counts as `no`.
 */

/** Asks for the effects of `r.node`, a `may`: its `offer`, and the picks after `who`, whose player is asked if there are any. */
export function mayDo(r: Run): void {
  const { b, s, node } = r, offered: Offered = { offer: node.offer, by: r.f.you }, { may } = offered.offer, [first] = may;
  let { f } = r, asked = true;
  if (node.who) {
    const it = r.at("who");
    asked = it.length > 0;
    f = { ...f, it, you: asked ? ownerOf(s, it[0]) : f.you };
  }
  if (!asked || first === undefined || !canBegin(b, s, first, f)) instead(s, offered, f);
  else {
    const [place] = b.effects[first].asks;
    if (place === undefined || b.asks[place].how === "find") s.queue.unshift({ t: "offer", ...offered, f });
    else {
      doNext(s, may, f);
      ask(b, s, place, { ...f, got: [] }, 0);
      s.queue[0] = { ...s.queue[0] as Extract<Step, { t: "choose" }>, offered };
    }
  }
  r.done(r.f.it, false);
}

export function accept(s: BState): void {
  const { offer: { may }, f } = s.queue.shift() as Extract<Step, { t: "offer" }>;
  doNext(s, may, f);
}

export function refuse(b: Battle, s: BState): void {
  const head = s.queue.shift()!;
  if (head.t === "offer") instead(s, head, head.f);
  else if (head.t === "choose") {
    s.queue.shift();                                                             // the effect that the card was for
    if (b.asks[head.ask].secret) s.steps--;                                      // as for "pass": they might have had nothing to choose
    instead(s, head.offered!, head.f);
  }
}

/** Whether the player can refuse now: before the first card, if they are asked for one. */
export const mayRefuse = (head: Step): boolean => head.t === "offer" || (head.t === "choose" && !!head.offered && !head.chosen.length);

/** They don't do it. "You" is the player whose effect it is again. */
const instead = (s: BState, { offer: { else: effects }, by }: Offered, f: Frame): void => doNext(s, effects, { ...f, you: by });

/** Whether the player of this frame can do an effect at all: pay for it, find the cards for it, or do anything to those that it means. */
function canBegin(b: Battle, s: BState, place: number, f: Frame): boolean {
  const { block, node, asks } = b.effects[place], { deals } = block, asking = { ...f, got: [] };
  if (block.can && !block.can(node, asking, s, b)) return false;
  if (asks.length) return enoughFor(b, s, asks[0], asking);
  return typeof deals !== "object" || refsOf(node[deals.field], f, s, b).some((ref) =>
    (ref < 0 ? deals.players : deals.on ? zoneOf(s, ref) === deals.on : deals.anywhere ? isAnywhere(s, ref) : isInPlay(s, ref)));
}
