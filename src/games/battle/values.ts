import type { Abilities, Battle, ChangeDef, Compiled, Filter, OngoingDef, PickDef, Test, UseDef } from "./compile.js";
import { frame, playerOf, playerRef, type BCard, type BState, type Frame, type Like, type Now, type Player, type Ref } from "./state.js";

/** What holds in a state: current numbers, filters, conditions, and what picks point at. */

export type Zone = "deck" | "hand" | "table" | "discard";

/** The names of the cards in a zone, in order. */
export function namesIn(b: Battle, s: BState, p: Player, zone: Zone): string[] {
  const side = s.sides[p];
  if (zone === "deck") return side.deck.flatMap((n, def) => new Array<string>(n).fill(b.cards[def].name));
  return side[zone].map((ref) => b.cards[s.cards[ref]!.def].name);
}

/** A player's cards in play: on the table in order of arrival, then those that defend. */
export function inPlayOf(s: BState, p: Player): Ref[] {
  const { table } = s.sides[p];
  return p !== s.active && s.attack?.defenders.length ? [...table, ...s.attack.defenders] : table;
}

/** The cards in play, the active player's first. */
export const inPlay = (s: BState): Ref[] => [...s.sides[s.active].table, ...inPlayOf(s, 1 - s.active as Player)];

export const isInPlay = (s: BState, ref: Ref): boolean => inPlayOf(s, s.cards[ref]!.owner).includes(ref);

export const ownerOf = (s: BState, ref: Ref): Player => (ref < 0 ? playerOf(ref) : s.cards[ref]!.owner);

/** Whose events an ability means if it doesn't say: this card's, and those of its player. */
export const isOwn = (who: Ref, f: Frame): boolean => who === f.self || who === playerRef(f.you);

/** Whether it has come into play since its owner's latest turn began: that turn is this one or the one before. */
const isNew = (s: BState, card: BCard): boolean => card.arrived >= (card.owner === s.active ? s.turn : s.turn - 1);

/** A card's number as changes make it, or the damage on it; undefined if it has no such number. */
function numberOf(b: Battle, s: BState, ref: Ref, name: string): number | undefined {
  if (ref < 0) return undefined;
  const card = s.cards[ref]!;
  if (name === "damage") return card.damage;
  const printed = b.cards[card.def].numbers.get(name);
  return printed === undefined ? undefined : Math.max(0, printed + (current(b, s).added[ref]?.[name] ?? 0));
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
  if (filter.attacking !== undefined && (s.attack?.attacker === ref) !== filter.attacking) return false;
  if (filter.of && (card.owner === f.you) !== (filter.of === "you")) return false;
  if (filter.type && b.cards[card.def].type !== filter.type) return false;
  if (filter.other && ref === f.self) return false;
  if (filter.ready !== undefined && card.ready !== filter.ready) return false;
  if (filter.here && isNew(s, card)) return false;
  for (const test of filter.tests) if (!passes(b, s, ref, numberOf(b, s, ref, test.what), test)) return false;
  return true;
}

/** All cards in play like this for `you`. Whether the filter means only *other* cards is left to whoever asks. */
export function cardsLike(b: Battle, s: BState, filter: Filter, you: Player): Like {
  const { like } = current(b, s), known = like.find((l) => l.filter === filter && l.you === you);
  if (known) return known;
  const f = frame(you, playerRef(you)), found: Like = { filter, you, refs: [], has: [] };
  for (const ref of inPlay(s)) {
    if (!matches(b, s, ref, filter, f)) continue;
    found.refs.push(ref);
    found.has[ref] = true;
  }
  like.push(found);
  return found;
}

export const holds = ({ block, node }: Compiled, f: Frame, s: BState, b: Battle): boolean => block.holds!(node, f, s, b);

/** Every card or player that a pick could mean. */
export const optionsOf = ({ block, node }: PickDef, f: Frame, s: BState, b: Battle): Ref[] => block.refs!(node, f, s, b);

/** What picks mean as an effect happens: each card or player once. */
export function refsOf(picks: PickDef[], f: Frame, s: BState, b: Battle): Ref[] {
  return picks.length === 1 ? meantBy(picks[0], f, s, b) : [...new Set(picks.flatMap((pick) => meantBy(pick, f, s, b)))];
}

const meantBy = (pick: PickDef, f: Frame, s: BState, b: Battle): Ref[] =>
  (pick.slot === undefined ? optionsOf(pick, f, s, b) : f.targets[pick.slot]);

// ---------------------------------------------------------------------------------------------
// Changes

/** What a card can do now: what stands on it, then the keywords that it was given. */
export function abilitiesOf(b: Battle, s: BState, ref: Ref): Abilities[] {
  const { abilities } = b.cards[s.cards[ref]!.def], given = current(b, s).keywords[ref];
  return given ? [...abilities, ...given.map((k) => b.keywords[k])] : abilities;
}

/** The abilities of a card that can be paid for. A move names one by its place here. */
export const usesOf = (b: Battle, s: BState, ref: Ref): UseDef[] => abilitiesOf(b, s, ref).flatMap((a) => a.uses);

/** An ongoing ability, and the card in play that has it. */
interface Source { self: Ref; you: Player; def: OngoingDef }

/**
 * What all changes make of the cards in play, worked out when somebody asks and kept for this state only.
 * It doesn't depend on the order in which cards or changes came. Keywords come before numbers, because
 * they may change numbers themselves; a card has each keyword once. Changes that ask for a number come
 * after all others and see what those have done, but not each other: so there is always an answer.
 */
export function current(b: Battle, s: BState): Now {
  if (s._now) return s._now;
  const now: Now = s._now = { added: [], keywords: [], like: [] };
  const first: Source[] = [], last: Source[] = [], given: Ref[] = [];
  for (const ref of inPlay(s)) {
    const card = s.cards[ref]!;
    for (const abilities of b.cards[card.def].abilities) bring(ref, card.owner, abilities, first, last);
    if (card.given.length) given.push(ref);
  }
  for (const ref of given) for (const { change } of s.cards[ref]!.given) {
    add(now.added, ref, b.changes[change], 1);
    teach(b, s, ref, b.changes[change], first, last);
  }
  if (first.length) apply(b, s, first, last);
  if (last.length) apply(b, s, last, last);
  return now;
}

/** Notes a card's ongoing abilities, those that ask for a number in a list of their own. */
function bring(self: Ref, you: Player, { ongoing }: Abilities, sources: Source[], later: Source[]): void {
  for (const def of ongoing) (def.asksNumbers ? later : sources).push({ self, you, def });
}

/** Gives a card the keywords that it doesn't have yet, with the ongoing abilities that they bring. */
function teach(b: Battle, s: BState, ref: Ref, { keywords }: ChangeDef, sources: Source[], later: Source[]): void {
  const { def, owner } = s.cards[ref]!, { keywords: given } = s._now!;
  for (const k of keywords) {
    if (b.cards[def].keywords.includes(k) || given[ref]?.includes(k)) continue;
    given[ref] = [...(given[ref] ?? []), k];
    bring(ref, owner, b.keywords[k], sources, later);
  }
}

function add(added: Now["added"], ref: Ref, { numbers }: ChangeDef, times: number): void {
  const sum = { ...added[ref] };
  for (const [name, by] of numbers) sum[name] = (sum[name] ?? 0) + by * times;
  added[ref] = sum;
}

const isOn = (b: Battle, s: BState, { self, you, def }: Source): boolean => !def.when || holds(def.when, frame(you, self), s, b);

/** Applies the changes of these sources: first their keywords, which may bring more sources, then all numbers at once. */
function apply(b: Battle, s: BState, sources: Source[], later: Source[]): void {
  const now = s._now!, teachers: Source[] = [], groups: { you: Player; def: OngoingDef; selves: Ref[] }[] = [];
  for (let i = 0; i < sources.length; i++) {
    const source = sources[i], { self, you, def } = source;
    if (!def.change.keywords.length) continue;
    // Two cards with the same ability reach all others that it can reach, even if each leaves itself out.
    const reached = !def.each.length || teachers.filter((t) => t.def === def && t.you === you).length === 2;
    if ((reached && !def.self) || !isOn(b, s, source)) continue;
    if (def.self) teach(b, s, self, def.change, sources, later);
    if (reached) continue;
    teachers.push(source);
    for (const filter of def.each) for (const ref of cardsLike(b, s, filter, you).refs) {
      if (!filter.other || ref !== self) teach(b, s, ref, def.change, sources, later);
    }
  }
  // Many cards may have the same ability: what it reaches is looked for once, not once for each of them.
  for (const source of sources) {
    const { self, you, def } = source;
    if (!def.change.numbers.length || !isOn(b, s, source)) continue;
    const group = groups.find((g) => g.def === def && g.you === you);
    if (group) group.selves.push(self);
    else groups.push({ you, def, selves: [self] });
  }
  const added = now.added.slice();
  for (const { you, def, selves } of groups) {
    const having: boolean[] = [];
    for (const ref of selves) having[ref] = true;
    // Each card counts once for each source: for the others if any filter fits it, for itself if one that fits doesn't leave it out.
    for (const ref of def.each.length ? inPlay(s) : selves) {
      let others = false, itself = def.self;
      for (const filter of def.each) if (cardsLike(b, s, filter, you).has[ref]) {
        others = true;
        if (!filter.other) itself = true;
      }
      const times = (others ? selves.length - (having[ref] ? 1 : 0) : 0) + (itself && having[ref] ? 1 : 0);
      if (times) add(added, ref, def.change, times);
    }
  }
  now.added = added;
  now.like = [];                                                                 // filters may ask for the numbers that have just changed
}

// ---------------------------------------------------------------------------------------------
// Cards that are alike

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

/** The other cards that are like this one in every way, where it lies: any of them could stand for all. */
export function othersLike(b: Battle, s: BState, ref: Ref): Ref[] {
  if (ref < 0) return [];
  const { def, owner } = s.cards[ref]!, { hand } = s.sides[owner];
  if (hand.includes(ref)) return hand.filter((r) => r !== ref && s.cards[r]!.def === def);
  const kinds = kindsOf(b, s, owner, []);
  return inPlayOf(s, owner).filter((r) => r !== ref && kinds.get(r) === kinds.get(ref));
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
 * For each of p's cards in play a key, the same for cards between which nothing makes a difference.
 * Triggers, and rules that act as soon as something is true, go by order of arrival. So
 * two like cards that have some differ if a different card with some of the same sort stands between them.
 * Ongoing changes need no look: cards that are alike without them stay alike.
 */
function kindsOf(b: Battle, s: BState, p: Player, marked: Ref[]): Map<Ref, number | string> {
  const single = new Set(marked), past = new Map<Ref, string>(), out = new Map<Ref, number | string>();
  for (const { self, that, it, targets } of waitingFrames(s)) for (const ref of [self, that ?? self, ...it, ...targets.flat()]) single.add(ref);
  if (s.attack) {
    single.add(s.attack.attacker);
    if (s.attack.step !== "dealt") single.add(s.attack.target);
  }
  for (const { event, who } of s.happened) past.set(who, `${past.get(who) ?? ""} ${event}`);
  const waiting: Rows = { last: "", row: 0 }, standing: Rows = { last: "", row: 0 };
  const { table } = s.sides[p], cards = inPlayOf(s, p);
  for (let i = 0; i < cards.length; i++) {
    const ref = cards[i], card = s.cards[ref]!, abilities = abilitiesOf(b, s, ref), events = past.get(ref) ?? "";
    const waits = abilities.some((a) => a.waits), stands = abilities.some((a) => a.asSoonAs.length);
    let like: number | string = -1 - ref;
    if (!single.has(ref)) {
      like = (card.damage * 4 + (card.ready ? 2 : 0) + (isNew(s, card) ? 1 : 0)) * b.cards.length + card.def;
      const given = card.given.map(({ change, until }) => `${change}${until ?? ""}`).sort().join();
      if (events || given || i >= table.length) like = `${like}${events}+${given}${i < table.length ? "" : " defends"}`;
    }
    out.set(ref, waits || stands ? `${like}/${waits ? rowOf(waiting, like) : ""}/${stands ? rowOf(standing, like) : ""}` : like);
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
