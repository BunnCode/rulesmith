import type { Run } from "./blocks/block.js";
import { ask, enoughFor, isSecret } from "./choices.js";
import type { Battle, PickDef } from "./compile.js";
import { doNext, hiddenFrom, type BState, type Frame, type Offered, type Step } from "./state.js";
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
    // Only "it" itself is made from what was hidden; of anything else, who is asked may know what it is.
    f = { ...f, it, hidden: it === f.it ? f.hidden : hiddenFrom(s, it, 0), you: asked ? ownerOf(s, it[0]) : f.you };
  }
  if (!asked || first === undefined || !canBegin(b, s, first, f)) instead(s, offered, f);
  else {
    const [place] = b.effects[first].asks;
    if (place === undefined || ["find", "search", "random"].includes(b.asks[place].how) || !enoughFor(b, s, place, { ...f, got: [] })) s.queue.unshift({ t: "offer", ...offered, f });
    else {
      doNext(s, may, f);
      ask(b, s, place, { ...f, got: [] }, 0);
      s.queue[0] = { ...s.queue[0] as Extract<Step, { t: "choose" }>, offered };
    }
  }
  r.done(r.f.it, false);
}

/** The player takes one of the options that the queue's head offers. */
export function takeOption(s: BState, at: number): void {
  const { f, options } = s.queue.shift() as Extract<Step, { t: "option" }>;
  doNext(s, options[at].effects, f);
}

export function accept(s: BState): void {
  const { offer: { may }, f } = s.queue.shift() as Extract<Step, { t: "offer" }>;
  doNext(s, may, f);
}

export function refuse(b: Battle, s: BState): void {
  const head = s.queue.shift()!;
  if (head.t !== "offer" && head.t !== "choose") return;
  if (head.t === "choose") s.queue.shift();                                      // the effect that the card was for
  if (isSecret(b, head)) s.steps--;                                              // as for "pass": they might have had nothing to choose
  instead(s, head.t === "offer" ? head : head.offered!, head.f);
}

/** Whether the player can refuse now: before the first card, if they are asked for one. */
export const mayRefuse = (head: Step): boolean => head.t === "offer" || (head.t === "choose" && !!head.offered && !head.chosen.length);

/** They don't do it. "You" is the player whose effect it is again. */
const instead = (s: BState, { offer: { else: effects }, by }: Offered, f: Frame): void => doNext(s, effects, { ...f, you: by });

/** Whether the player of this frame can do an effect at all: pay for it, find enough cards for one of its choices, or do anything to those that it means besides. */
function canBegin(b: Battle, s: BState, place: number, f: Frame): boolean {
  const { block, node, asks } = b.effects[place], { deals } = block, asking = { ...f, got: [] };
  if (block.can) return block.can(node, asking, s, b);
  if (asks.some((ask) => enoughFor(b, s, ask, asking))) return true;
  if (typeof deals !== "object") return !asks.length;
  const meant = refsOf((node[deals.field] as PickDef[]).filter((pick) => pick.got === undefined), f, s, b);
  return meant.some((ref) => {
    if (ref < 0) return !!deals.players;
    if (block.reaches) return block.reaches(node, ref, f, s, b);
    return deals.on ? zoneOf(s, ref) === deals.on : deals.anywhere ? isAnywhere(s, ref) : isInPlay(s, ref);
  });
}
