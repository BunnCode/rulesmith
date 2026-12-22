import type { Battle, Compiled, Filter, PickDef, Test } from "./compile.js";
import { notBuilt } from "./mistakes.js";
import { playerOf, playerRef, type BCard, type BState, type Frame, type Player, type Ref } from "./state.js";

/** What holds in a state: current numbers, filters, conditions, and what picks point at. */

export type Zone = "deck" | "hand" | "table" | "discard";

/** The names of the cards in a zone, in order. */
export function namesIn(b: Battle, s: BState, p: Player, zone: Zone): string[] {
  const side = s.sides[p];
  if (zone === "deck") return side.deck.flatMap((n, def) => new Array<string>(n).fill(b.cards[def].name));
  return side[zone].map((ref) => b.cards[s.cards[ref]!.def].name);
}

/** The cards in play: the active player's first, each side in order of arrival. */
export const inPlay = (s: BState): Ref[] => [...s.sides[s.active].table, ...s.sides[1 - s.active].table];

export const isInPlay = (s: BState, ref: Ref): boolean => s.sides[s.cards[ref]!.owner].table.includes(ref);

export const ownerOf = (s: BState, ref: Ref): Player => (ref < 0 ? playerOf(ref) : s.cards[ref]!.owner);

/** Whose events an ability means if it doesn't say: this card's, and those of its player. */
export const isOwn = (who: Ref, f: Frame): boolean => who === f.self || who === playerRef(f.you);

/** Whether it has come into play since its owner's latest turn began: that turn is this one or the one before. */
const isNew = (s: BState, card: BCard): boolean => card.arrived >= (card.owner === s.active ? s.turn : s.turn - 1);

/** A card's number or the damage on it; undefined if it has no such number. */
function numberOf(b: Battle, s: BState, ref: Ref, name: string): number | undefined {
  if (ref < 0) return undefined;
  const card = s.cards[ref]!;
  return name === "damage" ? card.damage : b.cards[card.def].numbers.get(name);
}

/** A card's number; one that it doesn't have counts as 0. */
export const num = (b: Battle, s: BState, ref: Ref, name: string): number => numberOf(b, s, ref, name) ?? 0;

/** A number that `ref` doesn't have passes no test, on either side. */
export function passes(b: Battle, s: BState, ref: Ref, value: number | undefined, { how, than }: Test): boolean {
  const bound = typeof than === "string" ? numberOf(b, s, ref, than) : than;
  if (value === undefined || bound === undefined) return false;
  return how === "atLeast" ? value >= bound : how === "atMost" ? value <= bound : value === bound;
}

/** Whether a card in play is like this. */
export function matches(b: Battle, s: BState, ref: Ref, filter: Filter, f: Frame): boolean {
  const card = s.cards[ref]!;
  if (filter.attacking !== undefined) throw notBuilt("attacking");
  if (filter.of && (card.owner === f.you) !== (filter.of === "you")) return false;
  if (filter.type && b.cards[card.def].type !== filter.type) return false;
  if (filter.other && ref === f.self) return false;
  if (filter.ready !== undefined && card.ready !== filter.ready) return false;
  if (filter.here && isNew(s, card)) return false;
  return filter.tests.every((test) => passes(b, s, ref, numberOf(b, s, ref, test.what), test));
}

export function holds({ block, node }: Compiled, f: Frame, s: BState, b: Battle): boolean {
  if (!block.holds) throw notBuilt(block.word);
  return block.holds(node, f, s, b);
}

/** Every card or player that a pick could mean. */
export function optionsOf({ block, node }: PickDef, f: Frame, s: BState, b: Battle): Ref[] {
  if (!block.refs) throw notBuilt(block.word);
  return block.refs(node, f, s, b);
}

/** What picks mean as an effect happens: each card or player once. */
export function refsOf(picks: PickDef[], f: Frame, s: BState, b: Battle): Ref[] {
  const all = picks.flatMap((pick) => (pick.slot === undefined ? optionsOf(pick, f, s, b) : f.targets[pick.slot]));
  return picks.length > 1 ? [...new Set(all)] : all;
}

/** Without those that are like an earlier one in every way. `marked` cards are like no other: something is about to happen to them. */
export function distinct(b: Battle, s: BState, refs: Ref[], marked: Ref[]): Ref[] {
  const out: Ref[] = [];
  for (const ref of refs) if (!out.some((earlier) => alike(s, earlier, ref, marked) && isInStep(b, s, earlier, ref, marked))) out.push(ref);
  return out;
}

/**
 * Whether it makes no difference which of these two like cards came first. Triggers, and rules that
 * act as soon as something is true, go by order of arrival: so it does if a different card with some
 * of the same kind stands between the two.
 */
function isInStep(b: Battle, s: BState, x: Ref, y: Ref, marked: Ref[]): boolean {
  const { table } = s.sides[s.cards[x]!.owner];
  return (["triggers", "asSoonAs"] as const).every((kind) => {
    const has = (ref: Ref) => b.cards[s.cards[ref]!.def][kind].length > 0;
    return !has(x) || table.slice(table.indexOf(x) + 1, table.indexOf(y)).every((ref) => !has(ref) || alike(s, x, ref, marked));
  });
}

/** Whether two cards are the same in every way but their order. */
function alike(s: BState, x: Ref, y: Ref, marked: Ref[]): boolean {
  if (x < 0 || y < 0) return false;
  const a = s.cards[x]!, b = s.cards[y]!;
  if (a.def !== b.def || a.owner !== b.owner || a.ready !== b.ready || a.damage !== b.damage || isNew(s, a) !== isNew(s, b)) return false;
  if ([x, y].some((ref) => marked.includes(ref) || isMentioned(s, ref))) return false;
  const past = (ref: Ref) => s.happened.filter(({ who }) => who === ref).map(({ event }) => event).join();
  return past(x) === past(y);
}

/** Whether something that waits to happen comes from this card or points at it. */
function isMentioned(s: BState, ref: Ref): boolean {
  const asked = s.queue[0]?.t === "target" ? [s.queue[0].item] : [];
  return [...s.stack, ...s.triggers, ...asked].some(({ f }) => f.self === ref || f.that === ref || f.it.includes(ref) || f.targets.some((t) => t.includes(ref)));
}
