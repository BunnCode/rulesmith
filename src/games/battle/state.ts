import type { Outcome } from "../../core/game.js";
import type { Battle, Filter } from "./compile.js";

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
  /** The targets chosen, for each of `Script.targets`; those that are gone are taken out as it happens. */
  targets: Ref[][];
  /** The extra costs that were paid. */
  paid: string[];
  /** Whether the last effect happened. */
  did: boolean;
}

export const frame = (you: Player, self: Ref): Frame => ({ you, self, that: null, it: [], n: 0, targets: [], paid: [], did: false });

/**
 * A card outside the decks. It gets its id when it leaves the deck, so ids say when a card came,
 * never which card it is.
 */
export interface BCard {
  /** Its place in `Battle.cards`; `UNKNOWN` in an observation whose player doesn't know it. */
  def: number;
  owner: Player;
  /** Which of its owner's cards with this name it is: the lowest number free when it arrived in play; 0 elsewhere. */
  nr: number;
  /** Who knows it: 1 for P1, 2 for P2, 3 for both. */
  known: number;
  ready: boolean;
  damage: number;
  /** The turn in which it came into play. */
  arrived: number;
  /** When it last came into play: higher than for all cards that came before. */
  order: number;
  /** What effects have changed about it, until it leaves play. */
  given: Given[];
}

/** A change that an effect gave to a card: its place in `Battle.changes`, and when it ends if not with the card. */
export interface Given { change: number; until?: "endOfTurn" }

export const UNKNOWN = -1;
export const EVERYONE = 3;

export interface BSide {
  life: number;
  resources: Record<string, number>;
  /**
   * How many of each card (by its place in `Battle.cards`) the deck holds: it has no order. In an
   * observation, the other player's unknown cards are counted here too.
   */
  deck: number[];
  /** In the order of the files; in an observation the unknown cards come first. */
  hand: Ref[];
  /** In order of arrival, like the discard pile. */
  table: Ref[];
  discard: Ref[];
}

/** What waits to be done. The queue's head decides who acts, if anybody has to. */
export type Step =
  /** Chance draws `n` cards for p, one at a time. */
  | { t: "draw"; p: Player; n: number }
  /** p may redraw their opening hand. */
  | { t: "mulligan"; p: Player }
  /** The player of this trigger chooses its next target; with the last one it goes on the stack. */
  | { t: "target"; item: StackItem }
  /** p chooses the next card that defends. */
  | { t: "defend"; p: Player }
  /** The card whose effects have just happened leaves the stack. */
  | { t: "putAway" }
  /**
   * Effects (their places in `Battle.effects`) in order, from number `at` on. What a standing rule does
   * for several cards has a frame for each: every effect happens for all of them, from number `turn` on,
   * before the next effect does.
   */
  | { t: "do"; effects: number[]; at: number; frames: Frame[]; turn: number };

/** A card that was played, or an ability that was used or set off, before it happens. */
export interface StackItem {
  /** Its place in `Battle.scripts`. */
  script: number;
  f: Frame;
  /** It is the card `f.self` itself, not one of its abilities. */
  card: boolean;
}

/** An ability that was set off and isn't on the stack yet. */
export interface Trigger { script: number; f: Frame; order: number }

/** An attack that is under way. */
export interface Attack {
  attacker: Ref;
  /** The player or the card that it attacks. */
  target: Ref;
  /** The cards that defend, in the order they were chosen. They are in play until the damage is done. */
  defenders: Ref[];
  /** What was done last. The players can answer that, then the next step comes. */
  step: "declared" | "defended" | "dealt";
}

/** What changes make of the cards in play at the moment, timed and ongoing ones together (`current` in `values.ts`). */
export interface Now {
  /** By card: what is added to its numbers, by their names. */
  added: (Record<string, number> | undefined)[];
  /** By card: the keywords that it was given, besides those it has itself (places in `Battle.keywords`). */
  keywords: (number[] | undefined)[];
  /** What anybody has asked for so far. */
  like: Like[];
}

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
   * If it is empty and the game isn't over, somebody can answer what is on the stack or the attack; if
   * there is neither, the active player acts in their phase.
   */
  queue: Step[];
  /** What waits to happen, the latest last. Without `responses` the first happens first. */
  stack: StackItem[];
  triggers: Trigger[];
  attack: Attack | null;
  /** How many players have passed, or had no answer, since the stack or the attack last changed: the active player is asked first. */
  passes: number;
  happened: Happening[];
  /** Nothing has happened since the last phase in which the player could act. */
  quiet: boolean;
  /** Moves and queue entries of this turn. */
  steps: number;
  outcome: Outcome | null;
  _legal?: BMove[];
  /** Dropped by whatever changes a card, and by the engine after each step that changed anything, such as life or resources. */
  _now?: Now;
}

export type BMove =
  | { k: "keep" }
  | { k: "redraw" }
  /** Leave the phase, or end the turn. */
  | { k: "leave" }
  /** Play this card from the hand. */
  | { k: "play"; ref: Ref; targets: Ref[] }
  /** Use this card's ability number `at` (its place in `CardDef.uses`). */
  | { k: "use"; ref: Ref; at: number; targets: Ref[] }
  /** Attack this player or card. */
  | { k: "attack"; ref: Ref; target: Ref }
  /** Defend with this card from the hand. */
  | { k: "defend"; ref: Ref }
  /** Choose no more cards. */
  | { k: "done" }
  /** Don't answer. */
  | { k: "pass" }
  /** The next target of a trigger. */
  | { k: "choose"; ref: Ref }
  /** Chance: this card (its place in `Battle.cards`) is drawn. */
  | { k: "draw"; def: number };

/** Before anything has been dealt. */
export function emptyState(b: Battle): BState {
  const side = (p: Player): BSide => ({
    life: b.life, resources: { ...b.noResources }, deck: b.decks[p], hand: [], table: [], discard: [],
  });
  return {
    turn: 0, active: 0, phase: -1, sides: [side(0), side(1)], cards: [], queue: [], stack: [], triggers: [], attack: null, passes: 0,
    happened: [], quiet: false, steps: 0, outcome: null,
  };
}

export function copy(s: BState): BState {
  const [a, b] = s.sides;
  return { ...s, sides: [{ ...a }, { ...b }], cards: s.cards.slice(), queue: s.queue.slice(), _legal: undefined, _now: undefined };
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

/** A card that wasn't there before; it still has to be put somewhere. */
export function newCard(s: BState, owner: Player, def: number, known: number): Ref {
  return s.cards.push({ def, owner, nr: 0, known, ready: true, damage: 0, arrived: 0, order: 0, given: [] }) - 1;
}

export function putInHand(s: BState, p: Player, ref: Ref): void {
  s.sides[p].hand = inFileOrder(s, [...s.sides[p].hand, ref]);
}

export function inFileOrder(s: BState, refs: Ref[]): Ref[] {
  return refs.sort((x, y) => s.cards[x]!.def - s.cards[y]!.def || x - y);
}

/**
 * Takes a card that is about to be shown out of its owner's hand, and gives its id from now on.
 * Ids say when a card was drawn, and the other player mustn't learn which draw this one was: so it
 * takes the lowest id among the cards of this hand that they don't know.
 */
export function takeFromHand(s: BState, ref: Ref): Ref {
  const card = s.cards[ref]!, side = s.sides[card.owner], other = 2 - card.owner;           // the other player's bit in `known`
  const hidden = card.known & other ? [ref] : side.hand.filter((r) => !(s.cards[r]!.known & other));
  const id = Math.min(...hidden);
  s.cards[ref] = s.cards[id];
  s.cards[id] = { ...card, known: EVERYONE };
  side.hand = inFileOrder(s, side.hand.filter((r) => r !== id));
  return id;
}

/** A card comes into play, and everybody sees it. It still has to be put somewhere. */
export function arrive(s: BState, ref: Ref): void {
  const { def, owner } = s.cards[ref]!, taken = new Set<number>();
  let order = 1, nr = 1;
  for (const c of s.cards) {
    if (!c) continue;
    if (c.order >= order) order = c.order + 1;
    if (c.owner === owner && c.def === def) taken.add(c.nr);
  }
  while (taken.has(nr)) nr++;
  change(s, ref, { nr, order, known: EVERYONE, arrived: s.turn });
}

export function putOnTable(s: BState, ref: Ref): void {
  arrive(s, ref);
  const side = s.sides[s.cards[ref]!.owner];
  side.table = [...side.table, ref];
}

/** Nothing stays on a card that leaves play. */
export function leavePlay(b: Battle, s: BState, ref: Ref): void {
  const side = s.sides[s.cards[ref]!.owner];
  side.table = side.table.filter((r) => r !== ref);
  if (s.attack?.defenders.includes(ref)) s.attack = { ...s.attack, defenders: s.attack.defenders.filter((r) => r !== ref) };
  change(s, ref, { nr: 0, ready: true, damage: 0, arrived: 0, given: [] });
  discard(b, s, ref);
}

/** Puts a card on its owner's discard pile. A token is gone instead. */
export function discard(b: Battle, s: BState, ref: Ref): void {
  const { def, owner } = s.cards[ref]!, side = s.sides[owner];
  if (!b.cards[def].token) side.discard = [...side.discard, ref];
}

/** p draws n cards after everything else that waits, or `first`. */
export function queueDraws(s: BState, p: Player, n: number, first = false): void {
  if (n > 0) s.queue[first ? "unshift" : "push"]({ t: "draw", p, n });
}
