import { paying, type Battle, type Cost, type PlayingDef, type Way } from "./compile.js";
import { canPay } from "./pay.js";
import { frame, isAwaited, type BState, type Frame, type Player, type Ref } from "./state.js";
import { holds } from "./values.js";

/**
 * Whether a player may play a card: from where, when and for what. The rules say what is usual (cards from
 * the hand, when their type can be played, for the printed cost); changes can say otherwise.
 */

/** A card that a player can play, and with which of its extra costs. */
export interface Playable { ref: Ref; way: Way }

/** Every way in which p can play one of their cards now, apart from its targets. Cards that are alike come once. */
export function playable(b: Battle, s: BState, p: Player, answering: boolean): Playable[] {
  const out: Playable[] = [], { hand } = s.sides[p];
  for (let i = 0; i < hand.length; i++) if (isFirst(s, hand, i)) addWays(b, s, p, hand[i], answering, out);
  if (!b.playsElsewhere) return out;
  for (const [, refs] of elsewhere(s, p)) {
    const open = refs.filter((ref) => lasts(b, s, ref) > 0);
    // Of two with one name, the move means the one that can't be played for as long. One that something waits for is a move of its own.
    for (const def of new Set(open.map((ref) => s.cards[ref]!.def))) for (const awaited of [false, true]) {
      const alike = open.filter((ref) => s.cards[ref]!.def === def && isAwaited(s, ref) === awaited);
      if (alike.length) addWays(b, s, p, alike.reduce((x, y) => (lasts(b, s, y) < lasts(b, s, x) ? y : x)), answering, out);
    }
  }
  return out;
}

/** Whether this is the first of the cards with its name in a hand: they are in file order. */
export const isFirst = (s: BState, hand: Ref[], i: number): boolean => i === 0 || s.cards[hand[i - 1]]!.def !== s.cards[hand[i]]!.def;

function addWays(b: Battle, s: BState, p: Player, ref: Ref, answering: boolean, out: Playable[]): void {
  const card = b.cards[s.cards[ref]!.def], f = frame(p, ref);
  if (card.perTurn !== undefined && (s.sides[p].played[card.type] ?? 0) >= card.perTurn) return;
  if (answering && !card.anytime && !card.playing.some((change) => change.anytime && applies(b, s, change, f))) return;
  for (const way of card.ways) if (canPay(b, s, p, costNow(b, s, way.cost, f), f)) out.push({ ref, way });
}

/** The zones out of which a player can be allowed to play a card. */
const elsewhere = (s: BState, p: Player): [zone: string, refs: Ref[]][] => [["discard", s.sides[p].discard], ...Object.entries(s.sides[p].piles)];

/** Where p plays this card from, if that isn't their hand. */
export const playedFrom = (s: BState, p: Player, ref: Ref): string | undefined => (s.sides[p].hand.includes(ref) ? undefined : elsewhere(s, p).find(([, refs]) => refs.includes(ref))?.[0]);

/** The last turn in which this card can be played from where it is; 0 if it can't. */
const lasts = (b: Battle, s: BState, ref: Ref): number =>
  Math.max(0, ...s.cards[ref]!.given.map(({ change, until = Infinity }) => (b.changes[change].playable ? until : 0)));

/** What a card costs its player now, if this is what it says: its own abilities can change that, but no part of it goes below 0. */
export function costNow(b: Battle, s: BState, printed: Cost, f: Frame): Cost {
  const { playing } = b.cards[s.cards[f.self]!.def];
  if (!playing.length) return printed;
  const more = playing.filter((change) => applies(b, s, change, f)).flatMap((change) => change.cost);
  return more.length ? { ...printed, ...paying([...printed.resources, ...more]) } : printed;
}

const applies = (b: Battle, s: BState, { when }: PlayingDef, f: Frame): boolean => !when || holds(when, f, s, b);
