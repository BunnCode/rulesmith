import type { Abilities, Amount, Battle, ChangeDef, Compiled, Filter, OngoingDef, PickDef, Test } from "./compile.js";
import { frame, isAwaited, playerOf, playerRef, type BCard, type BState, type Frame, type Like, type Now, type Player, type Ref } from "./state.js";
import { inPlay, inPlayOf, refsIn, zoneOf } from "./zones.js";

/** What holds in a state: current numbers, filters, conditions, and what picks point at. */

export const ownerOf = (s: BState, ref: Ref): Player => (ref < 0 ? playerOf(ref) : s.cards[ref]!.owner);

/** Whose events an ability means if it doesn't say: this card's, and those of its player. */
export const isOwn = (who: Ref, f: Frame): boolean => who === f.self || who === playerRef(f.you);

/** Whether it has come into play since its owner's latest turn began: that turn is this one or the one before. */
const isNew = (s: BState, card: BCard): boolean => card.arrived >= (card.owner === s.active ? s.turn : s.turn - 1);

/** A card's number as changes make it, the damage on it or its printed cost; undefined if it has no such number. */
function numberOf(b: Battle, s: BState, ref: Ref, name: string): number | undefined {
  if (ref < 0) return undefined;
  const card = s.cards[ref]!;
  if (name === "damage") return card.damage;
  if (name === "cost") return b.cards[card.def].total;
  const printed = b.cards[card.def].numbers.get(name);
  return printed === undefined ? undefined : Math.max(0, printed + (current(b, s).added[ref]?.[name] ?? 0));
}

/** A card's number; one that it doesn't have counts as 0. */
export const num = (b: Battle, s: BState, ref: Ref, name: string): number => numberOf(b, s, ref, name) ?? 0;

/** An amount as it is now, for the player and the card of this frame. */
export const amountOf = (a: Amount, f: Frame, s: BState, b: Battle): number => 
  (typeof a === "number" ? a : "those" in a ? f.it.length : "count" in a ? countLike(b, s, a.count, f) : amountOf(holds(a.when, f, s, b) ? a.then : a.else, f, s, b));

/** A number that `ref` doesn't have passes no test, on either side. */
export function passes(b: Battle, s: BState, ref: Ref, value: number | undefined, { how, than }: Test, f: Frame): boolean {
  const bound = typeof than === "number" ? than : typeof than === "string" ? numberOf(b, s, ref, than) : amountOf(than, f, s, b);
  if (value === undefined || bound === undefined) return false;
  return how === "atLeast" ? value >= bound : how === "atMost" ? value <= bound : value === bound;
}

const hasKeyword = (b: Battle, s: BState, ref: Ref, k: number): boolean =>
  b.cards[s.cards[ref]!.def].keywords.includes(k) || !!current(b, s).keywords[ref]?.includes(k);

export const attacks = (s: BState, ref: Ref): boolean => !!s.combat?.attacks.some(({ attacker }) => attacker === ref);
export const isAttacked = (s: BState, ref: Ref): boolean => !!s.combat?.attacks.some(({ target }) => target === ref);
export const defends = (s: BState, ref: Ref): boolean => !!s.combat?.attacks.some(({ defenders }) => defenders.includes(ref));

/** Whether a card is like this. A filter without zones doesn't ask where it is. */
export function matches(b: Battle, s: BState, ref: Ref, filter: Filter, f: Frame): boolean {
  const card = s.cards[ref]!;
  if (filter.attacking !== undefined && attacks(s, ref) !== filter.attacking) return false;
  if (filter.defending !== undefined && defends(s, ref) !== filter.defending) return false;
  if (filter.defended !== undefined && (!s.combat || s.combat.step === "declared" || s.combat.attacks.find(({ attacker }) => attacker === ref)?.defended !== filter.defended)) return false;
  if (filter.of && (card.owner === f.you) !== (filter.of === "you")) return false;
  if (filter.types && !b.cards[card.def].types.some((type) => filter.types!.includes(type))) return false;
  if (filter.other && ref === f.self) return false;
  if (filter.ready !== undefined && card.ready !== filter.ready) return false;
  if (filter.here && isNew(s, card)) return false;
  if (filter.names && !filter.names.includes(card.def)) return false;
  if (filter.tags && !filter.tags.some((tag) => b.cards[card.def].tags.includes(tag))) return false;
  if (filter.zones && !filter.zones.includes(zoneOf(s, ref)!)) return false;
  if (filter.keywords && !filter.keywords.some((k) => hasKeyword(b, s, ref, k))) return false;
  if (filter.not && matches(b, s, ref, filter.not, f)) return false;
  if (filter.anyOf && !filter.anyOf.some((one) => matches(b, s, ref, one, f))) return false;
  for (const test of filter.tests) if (!passes(b, s, ref, numberOf(b, s, ref, test.what), test, f)) return false;
  return true;
}

/** The cards in the zones that a filter looks in, each zone's in order, the active player's first. */
export const searchedBy = (s: BState, { zones }: Filter): Ref[] =>
  (zones ? zones.flatMap((zone) => [...refsIn(s, s.active, zone), ...refsIn(s, 1 - s.active as Player, zone)]) : inPlay(s));

/** The cards that a filter finds for the player and the card of this frame, in that order. */
export const found = (b: Battle, s: BState, filter: Filter, f: Frame): Ref[] => searchedBy(s, filter).filter((ref) => matches(b, s, ref, filter, f));

/** How many cards are like this. */
export function countLike(b: Battle, s: BState, filter: Filter, f: Frame): number {
  const { refs, has } = cardsLike(b, s, filter, f.you);
  return refs.length - (filter.other && has[f.self] ? 1 : 0);
}

/** All cards that a filter finds for `you`. Whether the filter means only *other* cards is left to whoever asks. */
export function cardsLike(b: Battle, s: BState, filter: Filter, you: Player): Like {
  const { like } = current(b, s), known = like.find((l) => l.filter === filter && l.you === you);
  if (known) return known;
  const f = frame(you, playerRef(you)), all: Like = { filter, you, refs: [], has: [] };
  for (const ref of searchedBy(s, filter)) {
    if (!matches(b, s, ref, filter, f)) continue;
    all.refs.push(ref);
    all.has[ref] = true;
  }
  like.push(all);
  return all;
}

export const holds = ({ block, node }: Compiled, f: Frame, s: BState, b: Battle): boolean => block.holds!(node, f, s, b);

/** Every card or player that a pick could mean. */
export const optionsOf = ({ block, node }: PickDef, f: Frame, s: BState, b: Battle): Ref[] => block.refs!(node, f, s, b);

/** What picks mean as an effect happens: each card or player once. */
export function refsOf(picks: PickDef[], f: Frame, s: BState, b: Battle): Ref[] {
  return picks.length === 1 ? meantBy(picks[0], f, s, b) : [...new Set(picks.flatMap((pick) => meantBy(pick, f, s, b)))];
}

const meantBy = (pick: PickDef, f: Frame, s: BState, b: Battle): Ref[] =>
  (pick.slot !== undefined ? f.targets[pick.slot] : pick.got !== undefined ? f.got[pick.got] : optionsOf(pick, f, s, b));

// ---------------------------------------------------------------------------------------------
// Changes

/** What a card can do now: what stands on it, then the keywords that it was given. */
export function abilitiesOf(b: Battle, s: BState, ref: Ref): Abilities[] {
  const { abilities } = b.cards[s.cards[ref]!.def], given = current(b, s).keywords[ref];
  return given ? [...abilities, ...given.map((k) => b.keywords[k])] : abilities;
}

/** An ongoing ability, and the card in play that has it. */
interface Source { self: Ref; you: Player; def: OngoingDef }

/**
 * What all changes make of the cards in play, worked out when somebody asks and kept for this state only.
 * It doesn't depend on the order in which cards or changes came. Keywords come before numbers, because
 * they may change numbers themselves; a card has each keyword once. Changes that ask for a number or a
 * keyword come after all others and see what those have done. Of each other they see at most the
 * keywords, never the numbers: so there is always an answer.
 */
export function current(b: Battle, s: BState): Now {
  if (s._now) return s._now;
  const now: Now = s._now = { added: [], keywords: [], notBy: undefined, like: [], payers: [] };
  const first: Source[] = [], last: Source[] = [], given: Ref[] = [];
  for (const ref of inPlay(s)) {
    const card = s.cards[ref]!;
    for (const abilities of b.cards[card.def].abilities) bring(ref, card.owner, abilities, first, last);
    if (card.given.length) given.push(ref);
  }
  for (const ref of given) for (const { change } of s.cards[ref]!.given) {
    add(now, now.added, ref, b.changes[change], 1);
    teach(b, s, ref, b.changes[change], first, last);
  }
  if (first.length) apply(b, s, first, last);
  if (last.length) apply(b, s, last, last);
  return now;
}

/** Notes a card's ongoing abilities, those that ask for what changes can change in a list of their own. */
function bring(self: Ref, you: Player, { ongoing }: Abilities, sources: Source[], later: Source[]): void {
  for (const def of ongoing) (def.asksChanges ? later : sources).push({ self, you, def });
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

function add(now: Now, added: Now["added"], ref: Ref, { numbers, notBy }: ChangeDef, times: number): void {
  if (notBy) (now.notBy ??= [])[ref] = [...(now.notBy[ref] ?? []), notBy];
  const sum = { ...added[ref] };
  for (const [name, by] of numbers) sum[name] = (sum[name] ?? 0) + by * times;
  added[ref] = sum;
}

const isOn = (b: Battle, s: BState, { self, you, def }: Source): boolean => !def.when || holds(def.when, frame(you, self), s, b);

/** Gives all keywords of these sources. All of them look at the cards before any of them teaches, so their order makes no difference. */
function teachAll(b: Battle, s: BState, teaching: Source[], sources: Source[], later: Source[]): void {
  const taught: [ref: Ref, change: ChangeDef][] = [], teachers: Source[] = [];
  for (const source of teaching) {
    const { self, you, def } = source;
    if (!def.change.keywords.length) continue;
    // Two cards with the same ability reach all others that it can reach, even if each leaves itself out.
    const reached = !def.each.length || teachers.filter((t) => t.def === def && t.you === you).length === 2;
    if ((reached && !def.self) || !isOn(b, s, source)) continue;
    if (def.self) taught.push([self, def.change]);
    if (reached) continue;
    teachers.push(source);
    for (const filter of def.each) for (const ref of cardsLike(b, s, filter, you).refs) {
      if (!filter.other || ref !== self) taught.push([ref, def.change]);
    }
  }
  for (const [ref, change] of taught) teach(b, s, ref, change, sources, later);
  if (taught.length) s._now!.like = [];                                          // filters may ask for the keywords that were just taught
}

/** Applies the changes of these sources: first their keywords, which may bring more sources, then all numbers at once. */
function apply(b: Battle, s: BState, sources: Source[], later: Source[]): void {
  const now = s._now!, groups: { you: Player; def: OngoingDef; selves: Ref[] }[] = [];
  for (let i = 0; i < sources.length; i++) {
    if (!sources[i].def.change.keywords.length) continue;                         // most often none of them gives any
    const teaching = sources.slice(i);
    i = sources.length - 1;                                                      // what comes after these is what they bring
    teachAll(b, s, teaching, sources, later);
  }
  // Many cards may have the same ability: what it reaches is looked for once, not once for each of them.
  for (const source of sources) {
    const { self, you, def } = source;
    if (!(def.change.numbers.length || def.change.notBy) || !isOn(b, s, source)) continue;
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
      if (times) add(now, added, ref, def.change, times);
    }
  }
  now.added = added;
  now.like = [];                                                                 // filters may ask for the numbers that have just changed
}

// ---------------------------------------------------------------------------------------------
// Cards that are alike

/**
 * Without those that are like an earlier one in every way. `marked` cards in play are like no other: something
 * is about to happen to them. On the stack each is on its own; elsewhere cards with one name are alike.
 */
export function distinct(b: Battle, s: BState, refs: Ref[], marked: Ref[]): Ref[] {
  let out = refs;
  for (const p of [0, 1] as const) {
    if (!hasNamesakes(s, refs, p)) continue;                                      // most often there is nothing to compare
    const kinds = kindsOf(b, s, p, marked), seen = new Set<number | string>();
    out = out.filter((ref) => {
      let kind = kinds.get(ref);
      if (kind === undefined) {
        if (ref < 0 || s.cards[ref]!.owner !== p || zoneOf(s, ref) === "stack") return true;
        kind = `elsewhere ${s.cards[ref]!.def}`;
      }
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
  const { def, owner } = s.cards[ref]!, kinds = kindsOf(b, s, owner, []);
  if (kinds.has(ref)) return inPlayOf(s, owner).filter((r) => r !== ref && kinds.get(r) === kinds.get(ref));
  const zone = zoneOf(s, ref), chosen = chosenNow(s);
  if (zone === "stack") return [];
  return (zone ? refsIn(s, owner, zone) : lookedAt(s)).filter((r) => r !== ref && s.cards[r]!.def === def && !chosen.includes(r) && isAwaited(s, r) === isAwaited(s, ref));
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
 * Triggers, rules that act as soon as something is true, and cards that pay go by order of arrival. So
 * two like cards that have some differ if a different card with some of the same sort stands between them.
 * Ongoing changes need no look: cards that are alike without them stay alike.
 */
function kindsOf(b: Battle, s: BState, p: Player, marked: Ref[]): Map<Ref, number | string> {
  const single = new Set(marked), past = new Map<Ref, string>(), out = new Map<Ref, number | string>();
  for (const ref of chosenNow(s)) single.add(ref);
  for (const { self, that, it, targets, got, attacked } of waitingFrames(s)) {
    for (const ref of [self, that ?? self, attacked ?? self, ...it, ...targets.flat(), ...got.flat()]) single.add(ref);
  }
  if (s.combat) for (const { attacker, target, defenders, defended } of s.combat.attacks) {
    if (s.combat.step !== "dealt") single.add(target);
    if (b.combat!.blockers) for (const ref of defenders) single.add(ref);         // those from the hand all do the same
    if (defenders.length || !b.combat!.together) single.add(attacker);
    else past.set(attacker, ` against ${target}${defended ? " defended" : ""}`);  // two that nothing defends against may be alike
  }
  for (const { event, who } of s.happened) past.set(who, `${past.get(who) ?? ""} ${event}`);
  const waiting: Rows = { last: "", row: 0 }, standing: Rows = { last: "", row: 0 }, paying: Rows = { last: "", row: 0 };
  const { table } = s.sides[p], cards = inPlayOf(s, p);
  for (let i = 0; i < cards.length; i++) {
    const ref = cards[i], card = s.cards[ref]!, abilities = abilitiesOf(b, s, ref), events = past.get(ref) ?? "";
    const waits = abilities.some((a) => a.waits), stands = abilities.some((a) => a.asSoonAs.length), pays = b.cardsPay && abilities.some((a) => a.pays.length);
    let like: number | string = -1 - ref;
    if (!single.has(ref)) {
      like = (card.damage * 4 + (card.ready ? 2 : 0) + (isNew(s, card) ? 1 : 0)) * b.cards.length + card.def;
      const given = card.given.map(({ change, until }) => `${change}${until ?? ""}`).sort().join();
      const paid = card.paid.join();
      if (events || given || paid || i >= table.length) like = `${like}${events}+${given}+${paid}${i < table.length ? "" : " defends"}`;
    }
    out.set(ref, waits || stands || pays ? `${like}/${waits ? rowOf(waiting, like) : ""}/${stands ? rowOf(standing, like) : ""}/${pays ? rowOf(paying, like) : ""}` : like);
  }
  return out;
}

function rowOf(rows: Rows, like: number | string): number {
  if (rows.last !== like) rows.row++;
  rows.last = like;
  return rows.row;
}

/** What waits to happen: on the stack, before it, and in the queue, where a choice is made for some of it. */
function waitingFrames(s: BState): Frame[] {
  const waiting = [...s.stack, ...s.triggers, ...s.later].map(({ f }) => f);
  if (!s.queue.length) return waiting;
  return waiting.concat(s.queue.flatMap((step) => (step.t === "target" || step.t === "pay" ? [step.item.f] : step.t === "do" ? step.frames : step.t === "choose" || step.t === "offer" || step.t === "search" || step.t === "random" || step.t === "option" ? [step.f] : [])));
}

/** The cards on top of a deck that its player can choose while they look at them. */
export function lookedAt(s: BState): Ref[] {
  const head = s.queue[0];
  return head?.t === "look" ? s.sides[head.p].top.slice(head.placed ?? 0, head.n) : [];
}

/** The cards that have been chosen so far for what comes next. */
export const chosenNow = (s: BState): Ref[] => (s.queue[0]?.t === "choose" ? s.queue[0].chosen : []);
