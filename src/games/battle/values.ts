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
  let out = refs;
  for (const p of [0, 1] as const) {
    if (!hasNamesakes(s, refs, p)) continue;                                      // most often there is nothing to compare
    const kinds = kindsOf(b, s, p, marked), seen = new Set<number | string>();
    out = out.filter((ref) => {
      const kind = kinds.get(ref);
      if (kind === undefined) return true;                                       // a player, or a card of the other side
      if (seen.has(kind)) return false;
      seen.add(kind);
      return true;
    });
  }
  return out;
}

/** Whether two of these cards are p's and have the same name. */
function hasNamesakes(s: BState, refs: Ref[], p: Player): boolean {
  const names: number[] = [];
  for (const ref of refs) {
    if (ref < 0) continue;
    const { def, owner } = s.cards[ref]!;
    if (owner !== p) continue;
    if (names.includes(def)) return true;
    names.push(def);
  }
  return false;
}

/** Rows of like cards along the table, among those that go by the same order. */
interface Rows { last: number | string; row: number }

/**
 * For each card on p's side of the table a key, the same for cards between which nothing makes a
 * difference. Triggers, and rules that act as soon as something is true, go by order of arrival. So
 * two like cards that have some differ if a different card with some of the same sort stands between them.
 */
function kindsOf(b: Battle, s: BState, p: Player, marked: Ref[]): Map<Ref, number | string> {
  const single = new Set(marked), past = new Map<Ref, string>(), out = new Map<Ref, number | string>();
  for (const { self, that, it, targets } of waitingFrames(s)) for (const ref of [self, that ?? self, ...it, ...targets.flat()]) single.add(ref);
  for (const { event, who } of s.happened) past.set(who, `${past.get(who) ?? ""} ${event}`);
  const waiting: Rows = { last: "", row: 0 }, standing: Rows = { last: "", row: 0 };
  for (const ref of s.sides[p].table) {
    const card = s.cards[ref]!, { waits, asSoonAs } = b.cards[card.def], events = past.get(ref);
    let like: number | string = -1 - ref;
    if (!single.has(ref)) {
      like = (card.damage * 4 + (card.ready ? 2 : 0) + (isNew(s, card) ? 1 : 0)) * b.cards.length + card.def;
      if (events) like = `${like}${events}`;
    }
    out.set(ref, waits || asSoonAs.length ? `${like}/${waits ? rowOf(waiting, like) : ""}/${asSoonAs.length ? rowOf(standing, like) : ""}` : like);
  }
  return out;
}

function rowOf(rows: Rows, like: number | string): number {
  if (rows.last !== like) rows.row++;
  rows.last = like;
  return rows.row;
}

/** What waits to happen: on the stack, before it, and the trigger whose target is being chosen. */
function waitingFrames(s: BState): Frame[] {
  const head = s.queue[0];
  return [...s.stack, ...s.triggers, ...(head?.t === "target" ? [head.item] : [])].map(({ f }) => f);
}
