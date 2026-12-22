import type { Outcome } from "../../core/game.js";
import type { Battle } from "./compile.js";

/**
 * A battle under way, as plain data.
 *
 * States never change in place. A move works on a `copy`, in which only the state itself, its two
 * sides, the list of cards and the queue are new: whatever lies deeper (a card, a hand, a deck, a
 * queue entry) is shared with the state before, so it is replaced, never written to. Fields that
 * start with "_" are caches: `copy` and observations drop them.
 */

export type Player = 0 | 1;
/** A card's id from 0; players are -1 (P1) and -2 (P2). */
export type Ref = number;

export const playerRef = (p: Player): Ref => -1 - p;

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
  /** The targets chosen, for each effect that asks for some. */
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
}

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
  /** Effects (their places in `Battle.effects`) in order, from number `at` on. */
  | { t: "do"; effects: number[]; at: number; f: Frame };

/** Something that happened this turn, and to whom. */
export interface Happening { event: string; who: Ref }

export interface BState {
  /** Both players' turns count; 0 while the game is set up. */
  turn: number;
  active: Player;
  /** The place of the current phase in `Battle.phases`; -1 while the game is set up. */
  phase: number;
  sides: [BSide, BSide];
  /** By id. A card that went back into its deck leaves null behind. */
  cards: (BCard | null)[];
  /** If it is empty and the game isn't over, the active player acts in their phase. */
  queue: Step[];
  happened: Happening[];
  /** Nothing has happened since the last phase in which the player could act. */
  quiet: boolean;
  /** Moves and queue entries of this turn. */
  steps: number;
  outcome: Outcome | null;
  _legal?: BMove[];
}

export type BMove =
  | { k: "keep" }
  | { k: "redraw" }
  /** Leave the phase, or end the turn. */
  | { k: "leave" }
  /** Chance: this card (its place in `Battle.cards`) is drawn. */
  | { k: "draw"; def: number };

/** Before anything has been dealt. */
export function emptyState(b: Battle): BState {
  const side = (p: Player): BSide => ({
    life: b.life, resources: { ...b.noResources }, deck: b.decks[p], hand: [], table: [], discard: [],
  });
  return {
    turn: 0, active: 0, phase: -1, sides: [side(0), side(1)], cards: [], queue: [], happened: [], quiet: false, steps: 0, outcome: null,
  };
}

export function copy(s: BState): BState {
  const [a, b] = s.sides;
  return { ...s, sides: [{ ...a }, { ...b }], cards: s.cards.slice(), queue: s.queue.slice(), _legal: undefined };
}

export function change(s: BState, ref: Ref, to: Partial<BCard>): void {
  s.cards[ref] = { ...s.cards[ref]!, ...to };
}

/** A deck with `by` more (or less) of one card. */
export function counted(deck: number[], def: number, by: number): number[] {
  const out = deck.slice();
  out[def] += by;
  return out;
}

/** A card that wasn't there before; it still has to be put somewhere. */
export function newCard(s: BState, owner: Player, def: number, known: number): Ref {
  return s.cards.push({ def, owner, nr: 0, known, ready: true, damage: 0, arrived: 0 }) - 1;
}

export function putInHand(s: BState, p: Player, ref: Ref): void {
  s.sides[p].hand = inFileOrder(s, [...s.sides[p].hand, ref]);
}

export function inFileOrder(s: BState, refs: Ref[]): Ref[] {
  return refs.sort((x, y) => s.cards[x]!.def - s.cards[y]!.def || x - y);
}

export function putOnTable(s: BState, p: Player, ref: Ref): void {
  const { def } = s.cards[ref]!;
  const taken = s.cards.filter((c) => c?.owner === p && c.def === def).map((c) => c!.nr);
  let nr = 1;
  while (taken.includes(nr)) nr++;
  change(s, ref, { nr, known: EVERYONE, arrived: s.turn });
  s.sides[p].table = [...s.sides[p].table, ref];
}
