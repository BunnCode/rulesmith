import type { AskDef, Battle } from "./compile.js";
import { deckSize, EVERYONE, settleAt, show, type BState, type Frame, type Player, type Ref, type Step } from "./state.js";
import { amountOf, distinct, lookedAt, optionsOf } from "./values.js";

/**
 * Choices that are made while an effect happens or a cost is paid, and cards that chance finds on top
 * of a deck for them. Each is a step before the effect or the cost, which gets the cards in `Frame.got`.
 */

type StepOf<T extends Step["t"]> = Extract<Step, { t: T }>;

/** Every card that could be chosen for an ask, from left to right: none that was chosen for the one before. A card isn't discarded to pay for itself. */
const optionsFor = (b: Battle, s: BState, { how, pick }: AskDef, f: Frame): Ref[] =>
  optionsOf(pick, f, s, b).filter((ref) => (how !== "discard" || ref !== f.self) && !f.got.some((refs) => refs.includes(ref)));

/** Whether there are as many cards as a cost asks for. */
export const canAnswer = (b: Battle, s: BState, ask: number, f: Frame): boolean =>
  optionsFor(b, s, b.asks[ask], f).length >= amountOf(b.asks[ask].count.n, f, s, b);

/** Whether there are cards for all of what a player may do. */
export function enoughFor(b: Battle, s: BState, ask: number, f: Frame): boolean {
  const { how, count } = b.asks[ask];
  if (how === "find") return deckSize(s.sides[f.you]) > 0;
  const there = optionsFor(b, s, b.asks[ask], f).length, wanted = amountOf(count.n, f, s, b);
  return there > 0 && (count.how === "exactly" ? wanted > 0 && there >= wanted : count.how === "downTo" ? there > wanted : count.how === "all" || wanted > 0);
}

/** Puts what has to be settled before the queue's head, for its frame number `to`. */
export function ask(b: Battle, s: BState, place: number, f: Frame, to: number): void {
  const def = b.asks[place], { how, n } = def.count, wanted = amountOf(n, f, s, b);
  if (def.how === "find") {
    const all = Math.min(wanted, deckSize(s.sides[f.you]));
    if (all) s.queue.unshift({ t: "find", p: f.you, n: all, at: 0, known: def.open ? EVERYONE : 1 << f.you, to });
    else answer(s, to, []);
    return;
  }
  const there = optionsFor(b, s, def, f).length;
  const most = how === "all" ? there : how === "downTo" ? Math.max(0, there - wanted) : Math.min(wanted, there);
  if (most) s.queue.unshift({ t: "choose", ask: place, f, to, least: how === "upTo" ? 0 : most, most, chosen: [] });
  else answer(s, to, []);
}

/** Gives the queue's head the cards that were settled for it. */
function answer(s: BState, to: number, refs: Ref[]): void {
  const head = s.queue[0], having = (f: Frame): Frame => ({ ...f, got: [...f.got, refs] });
  if (head.t === "do") s.queue[0] = { ...head, frames: head.frames.map((f, i) => (i === to ? having(f) : f)) };
  else if (head.t === "pay") s.queue[0] = { ...head, item: { ...head.item, f: having(head.item.f) } };
}

/** What the player can choose next: nothing left of the last card, and so that enough are left for the rest. */
export function choosable(b: Battle, s: BState, { ask, f, least, most, chosen }: StepOf<"choose">): Ref[] {
  if (chosen.length >= most) return [];
  const all = optionsFor(b, s, b.asks[ask], f);
  const left = chosen.length ? all.slice(all.indexOf(chosen.at(-1)!) + 1).filter((ref) => !chosen.includes(ref)) : all;    // ids, and so places, change in a hand
  return distinct(b, s, left.slice(0, left.length - Math.max(0, least - chosen.length - 1)), chosen);
}

/** The queue's head takes this card. What is chosen from a hand is shown: it goes where everybody sees it. */
export function choose(s: BState, ref: Ref): void {
  const head = s.queue[0];
  if (head.t === "look") putDown(s, head, ref);
  else if (head.t === "choose") {
    const shown = show(s, [ref]);                                                // first, because it may change the queue
    s.queue[0] = { ...head, chosen: [...head.chosen, ...shown] };
  }
}

/** The player is done choosing, or nothing is left to choose. */
export function chooseNoMore(s: BState): void {
  const head = s.queue[0];
  if (head.t === "choose") {
    s.queue.shift();
    answer(s, head.to, head.chosen);
  } else if (head.t === "look" && head.placed === undefined) {
    forget(s, head);
    s.queue[0] = { ...head, placed: 0 };
  } else s.queue.shift();
}

/** Chance has found this card. */
export function find(s: BState, def: number): void {
  const head = s.queue[0] as StepOf<"find">, { p, n, at, known, to } = head;
  settleAt(s, p, at, def, known);
  if (at + 1 < n) s.queue[0] = { ...head, at: at + 1 };
  else {
    s.queue.shift();
    if (to !== undefined) answer(s, to, s.sides[p].top.slice(0, n));
  }
}

/** What a player who looks at their deck can choose next: a card for the bottom, then the next on top. */
export function lookable(b: Battle, s: BState): Ref[] {
  const cards = lookedAt(s), head = s.queue[0] as StepOf<"look">;
  return head.placed !== undefined && cards.length < 2 ? [] : distinct(b, s, cards, []);     // the last one's place is settled
}

/** A card that is looked at goes to the bottom, or it is the next on top. */
function putDown(s: BState, head: StepOf<"look">, ref: Ref): void {
  const { p, n, down, placed } = head, side = s.sides[p], at = side.top.indexOf(ref);
  const top = side.top.filter((r) => r !== ref);
  forget(s, head);
  if (placed === undefined) {
    side.top = top;
    side.bottom = [...side.bottom, ref];
    s.queue[0] = { ...head, n: n - 1, from: at, down: down + 1 };
  } else {
    side.top = [...top.slice(0, placed), ref, ...top.slice(placed)];
    s.queue[0] = { ...head, placed: placed + 1 };
  }
  renumber(s, s.queue[0] as StepOf<"look">);
}

/** The other player doesn't see which card went where, so they no longer know any that could have moved. One card on its own they can follow. */
function forget(s: BState, { p, n, down }: StepOf<"look">): void {
  const { top, bottom } = s.sides[p], cards = [...top.slice(0, n), ...bottom.slice(bottom.length - down)];
  if (cards.length > 1) for (const ref of cards) s.cards[ref] = { ...s.cards[ref]!, known: s.cards[ref]!.known & (1 << p) };
}

/** Gives the cards that are looked at their ids anew, by where they lie: otherwise the ids would tell which one was moved. */
function renumber(s: BState, { p, n, down }: StepOf<"look">): void {
  const side = s.sides[p], low = side.bottom.length - down, refs = [...side.top.slice(0, n), ...side.bottom.slice(low)];
  const cards = refs.map((ref) => s.cards[ref]), ids = [...refs].sort((x, y) => x - y);
  ids.forEach((id, i) => { s.cards[id] = cards[i]; });
  side.top = [...ids.slice(0, n), ...side.top.slice(n)];
  side.bottom = [...side.bottom.slice(0, low), ...ids.slice(n)];
}

/** Whether somebody has to choose, or chance to find, before the queue goes on. */
export const isOpenChoice = (b: Battle, s: BState, head: Step): boolean =>
  head.t === "find" || (head.t === "choose" && choosable(b, s, head).length > 0) || (head.t === "look" && lookable(b, s).length > 0);

/** Whether the player may stop here. */
export const mayStop = (head: Step): boolean => (head.t === "choose" ? head.chosen.length >= head.least && !(head.offered && !head.chosen.length) : head.t === "look" && head.placed === undefined);

/** p looks at the top cards of their deck. */
export function queueLook(s: BState, p: Player, n: number): number {
  const all = Math.min(n, deckSize(s.sides[p]));
  if (all) s.queue.unshift({ t: "find", p, n: all, at: 0, known: 1 << p }, { t: "look", p, n: all, from: 0, down: 0 });
  return all;
}
