import type { AskDef, Battle, Cost } from "./compile.js";
import { change, counted, deckSize, EVERYONE, newCard, settleAt, show, shuffle, type BState, type Frame, type Player, type Ref, type Step } from "./state.js";
import { amountOf, distinct, lookedAt, matches, optionsOf } from "./values.js";

/**
 * Choices that are made while an effect happens or a cost is paid, and cards that chance finds on top
 * of a deck for them. Each is a step before the effect or the cost, which gets the cards in `Frame.got`.
 */

type StepOf<T extends Step["t"]> = Extract<Step, { t: T }>;

/** Every card that could be chosen for an ask, from left to right: none that was chosen for the one before. */
const optionsFor = (b: Battle, s: BState, { pick, notThis }: AskDef, f: Frame): Ref[] =>
  optionsOf(pick, f, s, b).filter((ref) => !(notThis && ref === f.self) && !f.got.some((refs) => refs.includes(ref)));

/** One part of a cost: `n` of these cards. */
export interface Part { options: Ref[]; n: number }

/** Whether there are as many cards as all of these asks of a cost take together, a different one for each. */
export function enoughForAll(b: Battle, s: BState, asks: number[], f: Frame): boolean {
  return !asks.length || canServe(partsOf(b, s, asks, f));
}

const partsOf = (b: Battle, s: BState, asks: number[], f: Frame): Part[] =>
  asks.map((ask) => ({ options: optionsFor(b, s, b.asks[ask], f), n: amountOf(b.asks[ask].count.n, f, s, b) }));

/** Whether every part can get its cards at the same time, though no card serves two of them. */
export function canServe(parts: Part[]): boolean {
  if (parts.some(({ options, n }) => options.length < n)) return false;
  if (parts.length < 2) return true;
  const serves = new Map<Ref, Part>();
  /** Finds this part one more card, if need be one that serves another part which can do with a different one. */
  const serve = (part: Part, tried: Set<Ref>): boolean => part.options.some((ref) => {
    if (tried.has(ref)) return false;
    tried.add(ref);
    const other = serves.get(ref);
    if (other && (other === part || !serve(other, tried))) return false;
    serves.set(ref, part);
    return true;
  });
  return parts.every((part) => {
    for (let i = 0; i < part.n; i++) if (!serve(part, new Set())) return false;
    return true;
  });
}

/** Whether there are cards for all of what a player may do. */
export function enoughFor(b: Battle, s: BState, ask: number, f: Frame): boolean {
  const { how, count } = b.asks[ask];
  if (how === "find" || how === "search") return deckSize(s.sides[f.you]) > 0;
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
  if (def.how === "search") {
    const left = how === "all" ? deckSize(s.sides[f.you]) : wanted;
    shuffle(s, f.you);                                                           // nobody can use where the cards lay before
    if (left) s.queue.unshift({ t: "search", ask: place, f, to, left });
    else answer(s, to, []);
    return;
  }
  const there = optionsFor(b, s, def, f).length;
  if (def.how === "random") {
    const left = how === "all" ? there : Math.min(wanted, there);
    if (left) s.queue.unshift({ t: "random", p: f.you, ask: place, f, to, left, chosen: [] });
    else answer(s, to, []);
    return;
  }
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

/** What the player can choose next: nothing left of the last card, and so that enough are left for the rest and for all other parts of a cost. */
export function choosable(b: Battle, s: BState, { ask, f, least, most, chosen }: StepOf<"choose">): Ref[] {
  if (chosen.length >= most) return [];
  const all = optionsFor(b, s, b.asks[ask], f), rest = Math.max(0, least - chosen.length - 1), later = laterParts(b, s, f);
  let left = chosen.length ? all.slice(all.indexOf(chosen.at(-1)!) + 1).filter((ref) => !chosen.includes(ref)) : all;    // ids, and so places, change in a hand
  left = left.slice(0, left.length - rest);
  if (later.length) {
    left = left.filter((ref) => {
      const taken = [...chosen, ref], open = (options: Ref[]) => options.filter((one) => !taken.includes(one));
      return canServe([{ options: open(all.slice(all.indexOf(ref) + 1)), n: rest }, ...later.map(({ options, n }) => ({ options: open(options), n }))]);
    });
  }
  return distinct(b, s, left, chosen);
}

/** What the cost that the queue's head is for asks for afterwards. Other effects do without what isn't there. */
function laterParts(b: Battle, s: BState, f: Frame): Part[] {
  const next = s.queue[1], cost: Cost | undefined = next?.t === "pay" ? next.cost : next?.t === "do" ? b.effects[next.effects[next.at]].node.pay : undefined;
  return cost && cost.asks.length > f.got.length + 1 ? partsOf(b, s, cost.asks.slice(f.got.length + 1), f) : [];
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
  if (head.t === "search") {
    s.queue.shift();
    answer(s, head.to, s.sides[head.f.you].top);                                 // nothing else lies there since the deck was shuffled
  } else if (head.t === "choose") {
    s.queue.shift();
    answer(s, head.to, head.chosen);
  } else if (head.t === "look" && head.placed === undefined) {
    forget(s, head);
    s.queue[0] = { ...head, placed: 0 };
  } else s.queue.shift();
}

/** What a player who looks through their deck can take next, each name once. That there is nothing is for them to know: they are asked all the same. */
export function takeable(b: Battle, s: BState, { ask, f }: StepOf<"search">): number[] {
  const { filter } = b.asks[ask].pick.node, { deck } = s.sides[f.you], all = { ...s, cards: s.cards.slice() };
  return deck.flatMap((n, def) => (n > 0 && matches(b, all, newCard(all, f.you, def, 0), filter, f) ? [def] : []));
}

/** The queue's head takes this card out of the deck, and everybody sees it. */
export function take(s: BState, def: number): void {
  const head = s.queue[0] as StepOf<"search">, side = s.sides[head.f.you];
  side.deck = counted(side.deck, def, -1);
  side.top = [...side.top, newCard(s, head.f.you, def, EVERYONE)];
  s.queue[0] = { ...head, left: head.left - 1 };
  if (head.left === 1) chooseNoMore(s);
}

/** The cards that chance can choose next. */
export const hittable = (b: Battle, s: BState, { ask, f, chosen }: StepOf<"random">): Ref[] => optionsFor(b, s, b.asks[ask], f).filter((ref) => !chosen.includes(ref));

/** Chance has chosen this card. */
export function hit(s: BState, ref: Ref): void {
  const head = s.queue[0] as StepOf<"random">, chosen = [...head.chosen, ref];
  if (head.left > 1) s.queue[0] = { ...head, left: head.left - 1, chosen };
  else {
    s.queue.shift();
    answer(s, head.to, chosen);
  }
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

/** A card that is looked at goes to the bottom or the discard pile, or it is the next on top. */
function putDown(s: BState, head: StepOf<"look">, ref: Ref): void {
  const { p, n, down, placed } = head, side = s.sides[p];
  const top = side.top.filter((r) => r !== ref);
  forget(s, head);
  if (placed === undefined && head.discards) {
    // Its id would tell where it lay: so the highest one goes.
    const id = Math.max(...side.top.slice(0, n)), card = s.cards[ref]!;
    s.cards[ref] = s.cards[id];
    s.cards[id] = card;
    side.top = side.top.filter((r) => r !== id);
    side.discard = [...side.discard, id];
    change(s, id, { known: EVERYONE });
    s.queue[0] = { ...head, n: n - 1 };
    return;
  }
  if (placed === undefined) {
    side.top = top;
    side.bottom = [...side.bottom, ref];
    s.queue[0] = { ...head, n: n - 1, down: down + 1 };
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

/** Whether the player may stop here. */
export const mayStop = (head: Step): boolean => (head.t === "choose" ? head.chosen.length >= head.least && !(head.offered && !head.chosen.length) : head.t === "look" && head.placed === undefined);

/** p looks at the top cards of their deck. */
export function queueLook(s: BState, p: Player, n: number, discards: boolean): number {
  const all = Math.min(n, deckSize(s.sides[p]));
  if (all) s.queue.unshift({ t: "find", p, n: all, at: 0, known: 1 << p }, { t: "look", p, n: all, down: 0, ...(discards && { discards }) });
  return all;
}

/** Whether the other player mustn't notice this question, or whether it is for a card or for yes or no: that depends on cards that they can't see. */
export const isSecret = (b: Battle, head: Step): boolean =>
  (head.t === "choose" ? b.asks[head.ask].secret : head.t === "offer" && b.effects[head.offer.may[0]].asks.some((ask) => b.asks[ask].secret));
