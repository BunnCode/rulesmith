import type { Outcome } from "../../core/game.js";
import type { Battle, Cost, Filter, Offer } from "./compile.js";
import { inPlay, isInPlay } from "./zones.js";

/**
 * A battle under way, as plain data.
 *
 * States never change in place. A move works on a `copy`, in which only the state itself, its two
 * sides, the list of cards and the queue are new: everything else (a card, a hand, a deck, the stack, a
 * queue entry) is shared with the state before, so it is replaced, never written to. Fields that
 * start with "_" are caches: `copy` and observations drop them.
 */

export type Player = 0 | 1;
/** A card's id from 0; players are -1 (P1) and -2 (P2). */
export type Ref = number;

export const playerRef = (p: Player): Ref => -1 - p;
export const playerOf = (ref: Ref): Player => (-1 - ref) as Player;

/** What the words of effects and conditions point at while they happen. */
export interface Frame {
  you: Player;
  /** The card with the ability; the player for the rules of the game and the turn. */
  self: Ref;
  /** What set the ability off. */
  that: Ref | null;
  /** What the last effect or choice dealt with, and the number if it was one. */
  it: Ref[];
  n: number;
  /** Who mustn't know what `it` is, because it held a card that they don't know: 1 for P1, 2 for P2. It stays so for the rest of the frame: wherever that card goes, and whatever "it" is made from it, they would see that it is this one. */
  hidden: number;
  /** The targets chosen, for each of `Script.targets`; those that are gone are taken out as it happens. */
  targets: Ref[][];
  /** The cards settled so far for each of the `asks` of the effect that comes next, or of the cost being paid. */
  got: Ref[][];
  /** The extra costs that were paid for its card: it may have left the stack or play since. */
  paid: string[];
  /** What the card attacked that was returned to pay for it. */
  attacked: Ref | null;
  /** Whether the last effect happened. */
  did: boolean;
}

export const frame = (you: Player, self: Ref): Frame => ({ you, self, that: null, it: [], n: 0, hidden: 0, targets: [], got: [], paid: [], attacked: null, did: false });

/** Who mustn't know what "it" is if it becomes this, besides those from whom it was `hidden` before. */
export function hiddenFrom(s: BState, it: Ref[], hidden: number): number {
  for (const ref of it) if (ref >= 0) hidden |= EVERYONE & ~s.cards[ref]!.known;
  return hidden;
}

/**
 * A card outside the decks, or in a known place in one. It gets its id when it leaves the deck or is
 * found there, so ids say when a card came, never which card it is. In a hand it gets a new one if it
 * comes from where everybody sees it: whatever still points at the old one doesn't mean the card any more.
 */
export interface BCard {
  /** Its place in `Battle.cards`; `UNKNOWN` in an observation whose player doesn't know it. */
  def: number;
  owner: Player;
  /** Which of its owner's cards with this name it is: the lowest number free when it arrived in play or on the stack; 0 elsewhere. */
  nr: number;
  /** Who knows it: 1 for P1, 2 for P2, 3 for both. */
  known: number;
  ready: boolean;
  damage: number;
  /** The turn in which it came into play. */
  arrived: number;
  /** When it last came into play: higher than for all cards that came before. */
  order: number;
  /** What effects have changed about it, until it goes to another zone. */
  given: Given[];
  /** The extra costs that were paid as it was played, by their keywords. */
  paid: string[];
  /** It is a copy on the stack. There is no such card, so it never goes to another zone. */
  copy: boolean;
}

/** A change that an effect gave to a card: its place in `Battle.changes`, and the turn with whose end it ends if not with the card. */
export interface Given { change: number; until?: number }

export const UNKNOWN = -1;
export const EVERYONE = 3;

export interface BSide {
  life: number;
  resources: Record<string, number>;
  /** How many cards they have played this turn of each type that has a limit (`CardDef.perTurn`). */
  played: Record<string, number>;
  /**
   * How many of each card (by its place in `Battle.cards`) the deck holds, besides those in `top` and
   * `bottom`: they have no order. In an observation, the other player's unknown cards are counted here too.
   */
  deck: number[];
  /** The cards on top of the deck that somebody has seen there, the next one first, and those put at the bottom, the last one last. */
  top: Ref[];
  bottom: Ref[];
  /** In file order (`inFileOrder`); in an observation the unknown cards come first. */
  hand: Ref[];
  /** In order of arrival, like the discard pile. */
  table: Ref[];
  discard: Ref[];
  /** The cards in each zone that the game adds. */
  piles: Record<string, Ref[]>;
}

/** What waits to be done. The queue's head decides who acts, if anybody has to. */
export type Step =
  /** Chance draws `n` cards for p, one at a time. */
  | { t: "draw"; p: Player; n: number }
  /** p may redraw their opening hand, which they have done `n` times. */
  | { t: "mulligan"; p: Player; n: number }
  /** p puts `n` more cards of their hand at the bottom of their deck: none before number `from`. */
  | { t: "putBack"; p: Player; n: number; from: number }
  /** The player of this trigger chooses its next target; with the last one it goes on the stack. */
  | { t: "target"; item: StackItem }
  /** p chooses the next card that attacks with the others. */
  | { t: "attack"; p: Player }
  /** p chooses the next card that defends. */
  | { t: "defend"; p: Player }
  /** This card, whose effects have just happened, leaves the stack. */
  | { t: "putAway"; ref: Ref }
  /**
   * The player of `f` chooses cards for an ask (its place in `Battle.asks`), from left to right: `most` at
   * most, and `least` at least. They go to the effect or the cost behind this step, to its frame number `to`.
   * If that is `offered`, they can refuse before the first card.
   */
  | { t: "choose"; ask: number; f: Frame; to: number; least: number; most: number; chosen: Ref[]; offered?: Offered }
  /** Chance shows the `n` cards on top of p's deck to those in `known`, one at a time; `at` of them are found. If `to` is there, they are for that frame, as above. */
  | { t: "find"; p: Player; n: number; at: number; known: number; to?: number }
  /**
   * p has looked at cards on top of their deck, of which `n` are still there, and chooses those that go to
   * the bottom, each under the last; `down` went there. If it `discards`, they go to the discard pile instead. Then `placed` counts the cards whose order on top is settled.
   */
  | { t: "look"; p: Player; n: number; down: number; placed?: number; discards?: true }
  /** The player of `f` looks through their deck and takes cards out that fit an ask, `left` more at the most. They lie on top until the frame number `to` of the step behind this gets them. */
  | { t: "search"; ask: number; f: Frame; to: number; left: number }
  /** Chance chooses `left` more cards for an ask of p's frame `f`, for the frame number `to` of the step behind this. */
  | { t: "random"; p: Player; ask: number; f: Frame; to: number; left: number; chosen: Ref[] }
  /** The player of `f` chooses one of these, and its effects (places in `Battle.effects`) happen. */
  | { t: "option"; f: Frame; options: Option[] }
  /** What was played or used goes on the stack once its cost is paid; `payment`: the resources of it, settled when nothing had changed yet. */
  | { t: "pay"; item: StackItem; cost: Cost; payment: Payment }
  /** The player of `f` may do this. */
  | { t: "offer"; f: Frame } & Offered
  /**
   * Effects (their places in `Battle.effects`) in order, from number `at` on. What a standing rule does
   * for several cards has a frame for each: every effect happens for all of them, from number `turn` on,
   * before the next effect does.
   */
  | { t: "do"; effects: number[]; at: number; frames: Frame[]; turn: number };

/** One of several things that an effect lets a player choose from. */
export interface Option { name: string; effects: number[] }

/** What a player may do or refuse, and whose effect says so. */
export interface Offered { offer: Offer; by: Player }

/** A card that was played, or an ability that was used or set off, before it happens. */
export interface StackItem {
  /** Its place in `Battle.scripts`. */
  script: number;
  f: Frame;
  /** It is the card `f.self` itself (or a copy, which has a `BCard` of its own as long as it is here), not one of its abilities. */
  card: boolean;
  /** An ability that was used where its card isn't in play: nothing of it happens once the card has left that zone. */
  from?: UsedFrom;
  /** An ability that nobody can answer: it never waits on the stack. */
  atOnce?: true;
  /** It comes from `BState.later`: "it" goes on meaning only cards that haven't left their zone. */
  follows?: true;
}

/** What an effect has put off until a phase starts next. "It" are the cards that haven't left their zone since; everybody sees them. */
export interface Later { phase: number; script: number; f: Frame }

/** The zones out of play in which abilities can be used. */
export type UsedFrom = "hand" | "discard";

/** An ability that was set off and isn't on the stack yet. */
export interface Trigger { script: number; f: Frame; order: number; follows?: true }

/** A card that attacks. */
export interface Attack {
  attacker: Ref;
  /** The player or the card that it attacks. */
  target: Ref;
  /** The cards that defend against it, in the order they were chosen. */
  defenders: Ref[];
  /** Something was chosen to defend against it: it stays so if that leaves. */
  defended: boolean;
}

/** The attacks that are under way. It is over once there is none left, and nothing that could still join them. */
export interface Combat {
  /** What was done last. The players can answer that, then the next step comes. While attackers or defenders are being chosen, it is what was done before. */
  step: "declared" | "defended" | "dealt";
  /** In the order they were chosen. One is over when its attacker leaves play, or when what it attacks does before the damage. */
  attacks: Attack[];
  /** The cards in the zone `combat`: those that defend from the hand. They are in play until the damage is done. */
  cards: Ref[];
}

/** What changes make of the cards in play at the moment, timed and ongoing ones together (`current` in `values.ts`). */
export interface Now {
  /** By card: what is added to its numbers, by their names. */
  added: (Record<string, number> | undefined)[];
  /** By card: the keywords that it was given, besides those it has itself (places in `Battle.keywords`). */
  keywords: (number[] | undefined)[];
  /** By card: cards like these can't defend against it. Undefined if there is no such card. */
  notBy: (Filter[] | undefined)[] | undefined;
  /** What anybody has asked for so far. */
  like: Like[];
  /** Each player's ready cards that can pay for something, once somebody has asked. */
  payers: [Payer[]?, Payer[]?];
}

/** A card that can be tapped to pay, and what it gives then, one or the other: how much of each kind. `single`: counting is enough to know what it can pay for (`isPayable`). */
export interface Payer { ref: Ref; gives: number[][]; single: boolean }

/** How resources are paid: what is left of each kind, and the cards that are tapped for it. */
export interface Payment { left: Record<string, number>; tapped: Ref[] }

/** The cards that a filter fits for a player as "you", in order, and by card whether it is one of them. */
export interface Like { filter: Filter; you: Player; refs: Ref[]; has: boolean[] }

/** Something that happened this turn, and to whom. */
export interface Happening { event: string; who: Ref }

export interface BState {
  /** Both players' turns count; 0 while the game is set up. */
  turn: number;
  active: Player;
  /** The place of the current phase in `Battle.phases`; -1 while the game is set up, and one past the last as the turn ends. */
  phase: number;
  sides: [BSide, BSide];
  /** By id. A card that went back into its deck leaves null behind. */
  cards: (BCard | null)[];
  /**
   * If it is empty and the game isn't over, somebody can answer what is on the stack or the attacks; if
   * there is neither, the active player acts in their phase, or somebody answers there (`Battle.phases`).
   */
  queue: Step[];
  /** What waits to happen, the latest last. Without `responses` the first happens first. */
  stack: StackItem[];
  triggers: Trigger[];
  /** What waits for a phase, in the order in which it was put off. */
  later: Later[];
  combat: Combat | null;
  /** The active player has attacked in this phase. Where cards attack together, that was their one chance. */
  attacked: boolean;
  /** How many players have passed, or had no answer, since the stack, the attacks or the phase last changed: the active player is asked first. */
  passes: number;
  happened: Happening[];
  /** Nothing has happened since the last phase in which the player could act. */
  quiet: boolean;
  /** Moves and queue entries of this turn. */
  steps: number;
  outcome: Outcome | null;
  _legal?: BMove[];
  /** What the active player can attack with, if that was worked out to see whether they are asked. */
  _attacks?: BMove[];
  /** Dropped by whatever changes a card, and by the engine after each step that changed anything, such as life or resources. */
  _now?: Now;
}

export type BMove =
  | { k: "keep" }
  | { k: "redraw" }
  /** Leave the phase, or end the turn. */
  | { k: "leave" }
  /** Play this card, with these extra costs (their keywords). */
  | { k: "play"; ref: Ref; targets: Ref[]; paid?: string[] }
  /** Use this card's ability number `at` (its place in `CardDef.uses`). */
  | { k: "use"; ref: Ref; at: number; targets: Ref[] }
  /** Attack this player or card. */
  | { k: "attack"; ref: Ref; target: Ref }
  /** Defend with this card: from the hand, or on the table against this attacker. */
  | { k: "defend"; ref: Ref; target?: Ref }
  /** Choose no more cards. */
  | { k: "done" }
  /** Don't answer. */
  | { k: "pass" }
  /** Do what an effect offers, or don't. */
  | { k: "yes" }
  | { k: "no" }
  /** The next target of a trigger, or the next card that the queue's head asks for. */
  | { k: "choose"; ref: Ref }
  /** The option number `at` that the queue's head offers. */
  | { k: "option"; at: number }
  /** Chance: this card is the next one chosen at random. */
  | { k: "hit"; ref: Ref }
  /** Take this card (its place in `Battle.cards`) out of the deck. */
  | { k: "take"; def: number }
  /** Chance: this card (its place in `Battle.cards`) is drawn. */
  | { k: "draw"; def: number }
  /** Chance: this card is the next that is found on top of a deck. */
  | { k: "find"; def: number };

/** Shared by all sides that have played nothing. */
export const NONE_PLAYED: Record<string, number> = {};

/** Before anything has been dealt. */
export function emptyState(b: Battle): BState {
  const side = (p: Player): BSide => ({
    life: b.life, resources: { ...b.noResources }, played: NONE_PLAYED, deck: b.decks[p], top: [], bottom: [], hand: [], table: [], discard: [],
    piles: Object.fromEntries(b.zones.map((zone) => [zone, []])),
  });
  return {
    turn: 0, active: 0, phase: -1, sides: [side(0), side(1)], cards: [], queue: [], stack: [], triggers: [], later: [], combat: null, attacked: false, passes: 0,
    happened: [], quiet: false, steps: 0, outcome: null,
  };
}

export function copy(s: BState): BState {
  const [a, b] = s.sides;
  return { ...s, sides: [{ ...a }, { ...b }], cards: s.cards.slice(), queue: s.queue.slice(), _legal: undefined, _attacks: undefined, _now: undefined };
}

export function change(s: BState, ref: Ref, to: Partial<BCard>): void {
  s.cards[ref] = { ...s.cards[ref]!, ...to };
  s._now = undefined;
}

/** Damage to a player or a card. Life can stay in `_now` as it was: `settle` drops that before anybody asks again. */
export function hurt(s: BState, ref: Ref, n: number): void {
  if (ref >= 0) change(s, ref, { damage: s.cards[ref]!.damage + n });
  else s.sides[playerOf(ref)].life -= n;
}

/** A deck with `by` more (or less) of one card. */
export function counted(deck: number[], def: number, by: number): number[] {
  const out = deck.slice();
  out[def] += by;
  return out;
}

/** Shared by all cards that have none. */
const NONE: never[] = [];

/** A card that wasn't there before; it still has to be put somewhere. */
export function newCard(s: BState, owner: Player, def: number, known: number): Ref {
  return s.cards.push({ def, owner, nr: 0, known, ready: true, damage: 0, arrived: 0, order: 0, given: NONE, paid: NONE, copy: false }) - 1;
}

export function putInHand(s: BState, p: Player, ref: Ref): void {
  const { hand } = s.sides[p], next = hand.findIndex((r) => inOrder(s, ref, r) < 0), at = next < 0 ? hand.length : next;
  s.sides[p].hand = [...hand.slice(0, at), ref, ...hand.slice(at)];
}

/**
 * The order of the cards in a hand. Of cards with one name, those that the other player knows come
 * first: a move offers the first of them, and if that weren't the one they know, they would see that
 * there is another.
 */
const inOrder = (s: BState, x: Ref, y: Ref): number => {
  const one = s.cards[x]!, two = s.cards[y]!;
  return one.def - two.def || two.known - one.known || x - y;                     // their owner knows them all
};

export const inFileOrder = (s: BState, refs: Ref[]): Ref[] => refs.sort((x, y) => inOrder(s, x, y));

/**
 * Everybody sees this card in a hand from now on; gives its id from now on. Ids say when a card was
 * drawn, and the other player mustn't learn which draw this one was: so it takes the lowest id among the
 * cards of this hand that they don't know. The hand still has to be put in order.
 */
function uncover(s: BState, ref: Ref): Ref {
  const card = s.cards[ref]!, other = 2 - card.owner;                             // the other player's bit in `known`
  if (card.known & other) return ref;
  const id = Math.min(...s.sides[card.owner].hand.filter((r) => !(s.cards[r]!.known & other)));
  s.cards[ref] = s.cards[id];
  s.cards[id] = { ...card, known: EVERYONE };
  if (id !== ref) s.queue = s.queue.map((step) => (step.t === "do" ? { ...step, frames: step.frames.map((f) => ({ ...f, it: swapped(f.it, ref, id) })) } : step));
  return id;
}

const swapped = (refs: Ref[], a: Ref, b: Ref): Ref[] => refs.map((r) => (r === a ? b : r === b ? a : r));

/** Shows those of these cards that are in a hand to everybody, and gives the ids of all from now on. */
export function show(s: BState, refs: Ref[]): Ref[] {
  let out = refs;
  for (let i = 0; i < refs.length; i++) {
    const ref = out[i], side = s.sides[s.cards[ref]!.owner];
    if (!side.hand.includes(ref)) continue;
    const id = uncover(s, ref);
    if (id !== ref) out = swapped(out, ref, id);
    side.hand = inFileOrder(s, side.hand.slice());
  }
  return out;
}

/** Takes a card that everybody sees from now on out of its owner's hand, and gives its id. */
export function takeFromHand(s: BState, ref: Ref): Ref {
  const id = uncover(s, ref), side = s.sides[s.cards[id]!.owner];
  side.hand = side.hand.filter((r) => r !== id);
  if (id !== ref) inFileOrder(s, side.hand);
  return id;
}

/** The lowest number that none of these cards has: "#2" for a second one of its name and side. */
function freeNumber(s: BState, ref: Ref, among: Ref[]): number {
  const { def, owner } = s.cards[ref]!, taken: number[] = [];
  for (const r of among) if (r !== ref && s.cards[r]!.def === def && s.cards[r]!.owner === owner) taken.push(s.cards[r]!.nr);
  let nr = 1;
  while (taken.includes(nr)) nr++;
  return nr;
}

/** A card comes into play, and everybody sees it. It still has to be put somewhere. */
export function arrive(s: BState, ref: Ref): void {
  let order = 1;
  for (const c of s.cards) if (c && c.order >= order) order = c.order + 1;
  change(s, ref, { nr: freeNumber(s, ref, inPlay(s)), order, known: EVERYONE, arrived: s.turn });
}

export function putOnTable(s: BState, ref: Ref): void {
  arrive(s, ref);
  const side = s.sides[s.cards[ref]!.owner];
  side.table = [...side.table, ref];
}

/** A card comes onto the table as it says itself: tapped or not. */
export function enter(b: Battle, s: BState, ref: Ref): void {
  putOnTable(s, ref);
  if (b.cards[s.cards[ref]!.def].entersTapped) change(s, ref, { ready: false });
}

/** Whether something that waits for a phase means this card. */
export const isAwaited = (s: BState, ref: Ref): boolean => s.later.some(({ f }) => f.it.includes(ref));

/** A card leaves its zone, so what was put off doesn't mean it any more. */
function stopFollowing(s: BState, ref: Ref): void {
  const lost = <T extends { f: Frame }>(one: T): T =>
    (one.f.it.includes(ref) || one.f.that === ref ? { ...one, f: { ...one.f, it: without(one.f.it, ref), that: one.f.that === ref ? null : one.f.that } } : one);
  if (s.later.length) s.later = s.later.map(lost);
  if (s.triggers.some((one) => one.follows)) s.triggers = s.triggers.map((one) => (one.follows ? lost(one) : one));
  if (s.stack.some((one) => one.follows)) s.stack = s.stack.map((one) => (one.follows ? lost(one) : one));
}

export function putOnStack(s: BState, item: StackItem): void {
  const { self } = item.f;
  if (item.card) change(s, self, { nr: freeNumber(s, self, s.stack.flatMap(({ card, f }) => (card ? [f.self] : []))) });
  s.stack = [...s.stack, item];
  s.passes = 0;
}

const without = (refs: Ref[], ref: Ref): Ref[] => refs.filter((r) => r !== ref);

/** A card that leaves play neither attacks nor defends any more, and nothing attacks it. */
function leaveCombat(s: BState, { step, attacks, cards }: Combat, ref: Ref): void {
  const left = attacks.filter(({ attacker, target }) => attacker !== ref && (target !== ref || step === "dealt"));
  s.combat = {
    step, cards: without(cards, ref),
    attacks: left.map((attack) => (attack.defenders.includes(ref) ? { ...attack, defenders: without(attack.defenders, ref) } : attack)),
  };
}

/** Takes a card out of whatever zone it is in, except a hand. */
export function takeOut(s: BState, ref: Ref): void {
  const side = s.sides[s.cards[ref]!.owner];
  stopFollowing(s, ref);
  if (s.combat && isInPlay(s, ref)) leaveCombat(s, s.combat, ref);
  if (side.table.includes(ref)) side.table = without(side.table, ref);
  else if (s.stack.some(({ card, f }) => card && f.self === ref)) s.stack = s.stack.filter(({ card, f }) => !card || f.self !== ref);
  else if (side.discard.includes(ref)) side.discard = without(side.discard, ref);
  else if (side.top.includes(ref)) side.top = without(side.top, ref);
  else for (const zone in side.piles) if (side.piles[zone].includes(ref)) side.piles = { ...side.piles, [zone]: without(side.piles[zone], ref) };
}

/**
 * Moves a card to its owner's hand, the table, their discard pile or a zone of the game, and gives its id from now
 * on; null for a token or a copy, which is gone. Nothing that happened to it in play stays on it.
 */
export function moveTo(b: Battle, s: BState, ref: Ref, to: string): Ref | null {
  const { def, owner, known, copy: isCopy } = s.cards[ref]!, side = s.sides[owner], toHand = to === "hand";
  const fromHand = side.hand.includes(ref), fromDeck = side.top.includes(ref);
  if (fromHand && toHand) return ref;
  if (fromHand) ref = takeFromHand(s, ref);
  else takeOut(s, ref);
  change(s, ref, { nr: 0, ready: true, damage: 0, arrived: 0, given: NONE, paid: NONE, known: toHand ? known : EVERYONE });
  if (b.cards[def].token || isCopy) return null;
  if (toHand) {
    if (!fromDeck) ref = newCard(s, owner, def, known);
    putInHand(s, owner, ref);
  } else if (to === "table") enter(b, s, ref);
  else if (to === "discard") side.discard = [...side.discard, ref];
  else side.piles = { ...side.piles, [to]: [...side.piles[to], ref] };
  return ref;
}

// ---------------------------------------------------------------------------------------------
// Decks

export const holdsCards = ({ deck, top, bottom }: BSide): boolean => top.length > 0 || bottom.length > 0 || deck.some((n) => n > 0);

export const deckSize = ({ deck, top, bottom }: BSide): number => deck.reduce((sum, n) => sum + n, top.length + bottom.length);

/** The card that is number `at` from the top, if that is settled: chance decides about all others. */
export function settledAt({ deck, top, bottom }: BSide, at: number): Ref | undefined {
  return top[at] ?? (deck.some((n) => n > 0) ? undefined : bottom[at - top.length]);
}

/** From now on this card is number `at` from the top of p's deck, and those in `known` know it. All above it are settled. */
export function settleAt(s: BState, p: Player, at: number, def: number, known: number): Ref {
  const side = s.sides[p], settled = settledAt(side, at);
  if (settled === undefined) side.deck = counted(side.deck, def, -1);
  const ref = settled ?? newCard(s, p, def, 0);
  if (side.top[at] === undefined) {
    side.top = [...side.top, ref];
    side.bottom = side.bottom.filter((r) => r !== ref);
  }
  change(s, ref, { known: s.cards[ref]!.known | known });
  return ref;
}

/** Nobody knows any more where a card lies in p's deck. */
export function shuffle(s: BState, p: Player): void {
  const side = s.sides[p], lying = [...side.top, ...side.bottom];
  if (!lying.length) return;
  side.deck = side.deck.slice();
  for (const ref of lying) {
    side.deck[s.cards[ref]!.def]++;
    s.cards[ref] = null;
  }
  side.top = [];
  side.bottom = [];
}

/** p takes this card, the next one, off their deck, and knows it. */
export function takeTop(s: BState, p: Player, def: number): Ref {
  const side = s.sides[p], ref = settledAt(side, 0), knows = 1 << p;
  if (ref === undefined) {
    side.deck = counted(side.deck, def, -1);
    return newCard(s, p, def, knows);
  }
  if (side.top.length) side.top = side.top.slice(1);
  else side.bottom = side.bottom.slice(1);
  if (!(s.cards[ref]!.known & knows)) change(s, ref, { known: s.cards[ref]!.known | knows });
  return ref;
}

/**
 * The queue's head puts this card of the hand at the bottom of the deck, under those before. The next one is none further
 * left. Ids say when a card was drawn, and the other player mustn't learn which draw went there: so the highest one goes.
 */
export function putBack(s: BState, ref: Ref): void {
  const head = s.queue.shift() as Extract<Step, { t: "putBack" }>, { p, n } = head, side = s.sides[p], from = side.hand.indexOf(ref), id = Math.max(...side.hand);
  const card = s.cards[ref]!;
  s.cards[ref] = s.cards[id];
  s.cards[id] = card;
  side.hand = inFileOrder(s, side.hand.filter((r) => r !== id));
  side.bottom = [...side.bottom, id];
  if (n > 1) s.queue.unshift({ ...head, n: n - 1, from });
}

/** Does these effects (places in `Battle.effects`) next, before all that waits. */
export function doNext(s: BState, effects: number[], f: Frame): void {
  if (effects.length) s.queue.unshift({ t: "do", effects, at: 0, frames: [{ ...f, got: [] }], turn: 0 });
}

/** p draws n cards after everything else that waits, or `first`. */
export function queueDraws(s: BState, p: Player, n: number, first = false): void {
  if (n > 0) s.queue[first ? "unshift" : "push"]({ t: "draw", p, n });
}
