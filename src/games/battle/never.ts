import { blockOf, blocksOf, type Block } from "./blocks/block.js";
import { isCardEvent } from "./blocks/events.js";
import { article, joined, said } from "./blocks/words.js";
import type { BattleRules } from "./format.js";
import type { Path } from "./mistakes.js";

/**
 * Abilities and effects that can never do anything, though the format allows them and they read well:
 * the check warns about them. It follows what the engine does. Only cards that go to the table stay in
 * play; a card that defends is in play until the damage is done; an attacker comes from the table; most
 * effects do nothing to a card that isn't in play. In doubt it says nothing, because a wrong warning misleads as much as none.
 */

/** Something that never happens, and where it is written. */
export interface Fault { path: Path; message: string }

type Cards = ReadonlySet<string>;

/** What a pick means as its effect happens: some of these cards, all in play, or a player. `why` it can be neither; `elsewhere`: it can be cards that aren't in play. */
interface Meant { cards: Cards; player: boolean; elsewhere?: true; why?: string }

/** One effect and what it deals with. `whys`: which of its picks can be nothing that it could deal with. */
interface Step { path: Path; node: any; block: Block; cards: Cards; whys: string[] }

/** How a list of effects begins. `away`: why the card with the ability isn't in play by then. `advice`: what to write in place of a pick that is nothing. */
interface Start { self: Cards; away?: string; it: Meant; advice: string }

const NONE: Cards = new Set();
const FIRST = '"it" is what the effect before dealt with, and there is none';
const FREE = 'this costs nothing, so it can be used again and again and a turn may never end; give it a cost, such as "tap": "this"';
const CHOOSE = '; "target" or "each" says which cards', EACH = '; "each" says which cards';

/** What has become of a card that an effect took out of play. */
const LEFT = { destroyed: "been destroyed", moved: "left play" };

const quoted = (words: string[]): string => joined(words.map((w) => `"${w}"`));

/** Which effects also do something to cards that aren't in play. */
const reaching = (): string => `only ${quoted(blocksOf("effect").flatMap(({ word, deals }) => (typeof deals === "object" && deals.anywhere ? [word] : [])))} can deal with`;

export function neverHappens(rules: BattleRules): Fault[] {
  const { cards, types, combat, responses } = rules, { who } = combat, power = combat.damage.power;
  const names = Object.keys(cards), gameRules = rules.gameRules ?? [], keywords = rules.keywords ?? {};
  const has = (name: string, number: string) => cards[name][number] !== undefined && !!types[cards[name].type].stats?.includes(number);
  const aType = (name: string) => article(cards[name].type);

  // ---- where cards can be -------------------------------------------------------------------

  const onTable = new Set(names.filter((n) => types[cards[n].type].goesTo === "table"));
  const defenders = new Set(names.filter((n) => has(n, combat.defence.stat)));
  const inPlay = new Set(names.filter((n) => onTable.has(n) || defenders.has(n)));

  const isNumber = (word: string) => Object.values(types).some(({ stats }) => stats?.includes(word));

  /** Whether a card can be like this; or `surely`, whatever happens. A number that a card doesn't have passes no test. */
  const fits = (name: string, filter: any, surely = false): boolean => said(filter).every((field) => {
    const value = filter[field], any = [value].flat();
    switch (field) {
      case "type": return any.includes(cards[name].type);
      case "name": return any.includes(name);
      case "tag": return any.some((tag) => cards[name].tag?.includes(tag));
      case "not": return !fits(name, value, !surely);
      case "anyOf": return any.some((one) => fits(name, one, surely));
    }
    if (surely) return false;
    const bounds = value !== null && typeof value === "object" ? said(value).map((k) => value[k]) : [value];
    return !(isNumber(field) || field === "damage" || field === "cost") || [field, ...bounds].every((w) => typeof w !== "string" || !isNumber(w) || has(name, w));
  });

  const PLACES: Record<string, Cards> = { "in play": inPlay, any: inPlay, table: onTable, combat: defenders };
  /** The cards that a filter can find in play. */
  const found = (filter: any): Cards =>
    new Set([filter.zone ?? "in play"].flat().flatMap((zone: string) => [...(PLACES[zone] ?? NONE)]).filter((n) => fits(n, filter)));
  /** What a filter can find. */
  function like(filter: any): Meant {
    const zones = [filter.zone ?? "in play"].flat(), some = found(filter);
    if (zones.every((zone) => zone !== "any" && PLACES[zone])) return { cards: some, player: false };
    const why = zones.some((zone) => PLACES[zone]) ? undefined : `"zone" looks where cards aren't in play, and ${reaching()} those`;
    return { cards: some, player: false, elsewhere: true, why };
  }
  const attackers = who.of === "opponent" || who.attacking === true ? NONE : new Set([...found(who)].filter((n) => onTable.has(n)));
  /** Those that damage can destroy, which `"target": "any"` offers. */
  const damaged = gameRules.flatMap((r) => (r.asSoonAs?.each.damage !== undefined ? [r.asSoonAs.each] : []));
  const hurt = new Set([...inPlay].filter((n) => damaged.some(({ type }) => type === undefined || [type].flat().includes(cards[n].type))));

  // ---- effects, one after another -----------------------------------------------------------

  const anybody: Meant = { cards: inPlay, player: true, elsewhere: true };

  function meant(pick: any, { self, away, advice }: Start, it: Meant): Meant {
    if (pick === "you" || pick === "opponent") return { cards: NONE, player: true };
    if (pick === "it") return it;
    if (pick === "this") return away === undefined ? { cards: self, player: false } : { cards: NONE, player: false, elsewhere: true, why: away };
    if (pick.target === "any") return { cards: hurt, player: true };
    if (pick.top !== undefined) return { cards: NONE, player: false, elsewhere: true, why: `cards of a deck aren't in play, and ${reaching()} those` };
    return like(pick.target ?? pick.each ?? pick.choose);
  }

  function follow(list: any[], path: Path, start: Start): Step[] {
    let { away, it } = start;
    return list.map((node, i) => {
      const block = blockOf("effect", node), deals = block.deals, step: Step = { path: [...path, "do", i], node, block, cards: NONE, whys: [] };
      if (deals === undefined) it = anybody;
      else if (deals === "nothing") {
        it = { cards: NONE, player: false, why: `"it" is what the effect before dealt with, and "${block.word}" deals with no card in play${start.advice}` };
      } else if (deals === "you") it = { cards: NONE, player: true };
      else if (deals === "hand") it = { cards: NONE, player: false, elsewhere: true, why: `the effect before discarded "it", so ${reaching()} it` };
      else if (deals === "new") it = { cards: new Set([node[block.word]]), player: false };
      else {
        const picks = [node[deals.field]].flat(), all = picks.map((pick) => meant(pick, { ...start, away }, it));
        all.forEach(({ cards: some, player, elsewhere, why }, k) => {
          const pick = picks[k];
          if (deals.anywhere && elsewhere) return;
          if (why !== undefined) step.whys.push(why);
          else if (player && !some.size && !deals.players && typeof pick === "string") {
            step.whys.push(pick === "it" ? `"it" is what the effect before dealt with: a player, and this effect needs a card${start.advice}`
              : `"${pick}" is a player, and this effect needs a card`);
          }
        });
        step.cards = new Set(all.flatMap((m) => [...m.cards]));
        // What only follows from a mistake isn't another one.
        it = step.whys.length ? anybody
          : deals.gone ? { cards: NONE, player: false, elsewhere: true, why: `the effect before ${deals.gone} "it", so ${deals.gone === "moved" ? `${reaching()} it` : "nothing more happens to it"}` }
            : { cards: step.cards, player: !!deals.players && all.some((m) => m.player) };
        if (deals.gone && picks.includes("this")) away ??= `"this" has ${LEFT[deals.gone]} by then, so nothing more happens to it`;
      }
      return step;
    });
  }

  // ---- what lists of effects there are ------------------------------------------------------

  const first = (advice: string): Meant => ({ cards: NONE, player: false, why: `${FIRST}${advice}` });

  function ofCard(name: string): Step[] {
    const away = onTable.has(name) ? undefined : `${aType(name)} isn't in play when this happens, so nothing happens to "this"${CHOOSE}`;
    return follow(cards[name].do ?? [], ["cards", name], { self: new Set([name]), away, it: first(CHOOSE), advice: CHOOSE });
  }

  /** `can`: whether this event can set the ability off. A card that dies has left play before anything happens. */
  function ofAbility(node: any, path: Path, self: Cards, can: (event: string) => boolean = () => true): Step[] {
    const events = [node.when ?? []].flat().filter(can), advice = node.asSoonAs ? "" : CHOOSE;
    const away = events.length && events.every((e) => e === "dies" || e === "leaves") ? `this card has left play by then, so nothing happens to "this"${CHOOSE}`
      : node.pay?.sacrifice === "this" ? '"this" has been sacrificed by then, so nothing more happens to it' : undefined;
    return follow(node.do ?? [], path, { self, away, it: node.asSoonAs ? like(node.asSoonAs.each) : first(advice), advice });
  }

  /** Effects of the turn and of the game's rules, which stand on no card. */
  function ofGame(node: any, path: Path): Step[] {
    const each = node.asSoonAs?.each, advice = each ? '; "it" is the card that was found' : EACH;
    const it = each ? like(each) : first(EACH);
    return follow(node.do ?? [], path, { self: NONE, away: `"this" is the card with the ability, and here is none${advice}`, it, advice: EACH });
  }

  // ---- what they can do to cards, at any time and while a card defends -----------------------

  /** Those that leave play, and among them those that die. */
  const leaving = new Set<string>(), destroyed = new Set<string>(), whileDefending = { destroyed: new Set<string>(), draws: false };
  let draws = false;
  const abilities = [...names.flatMap((n) => cards[n].abilities ?? []), ...Object.values(keywords), ...gameRules];
  /** Whether anything at all can happen between the choice of defending cards and the damage: an answer, or a rule that finds something. */
  const eventful = responses || abilities.some((a) => a.asSoonAs);
  const goes = (how: "destroyed" | "moved", name: string, defending: boolean) => {
    leaving.add(name);
    if (how === "moved") return;
    destroyed.add(name);
    if (defending) whileDefending.destroyed.add(name);
  };
  const note = (steps: Step[], defending: boolean) => {
    for (const { block, cards: reached } of steps) {
      const gone = typeof block.deals === "object" && block.deals.gone;
      if (block.word === "draw") { draws = true; whileDefending.draws ||= defending; }
      if (gone) for (const name of reached) goes(gone, name, defending);
    }
  };
  /** The cards that somebody can sacrifice for a cost. */
  const notePaid = (cost: any, self: Cards, defending: boolean) => {
    if (cost?.sacrifice) for (const name of cost.sacrifice === "this" ? self : found(cost.sacrifice.choose)) goes("destroyed", name, defending);
  };
  /** Whether an ability can happen in that time: the attack was declared before it, and hits only after. */
  const inTime = (a: any): boolean => (a.pay ? responses : a.when ? eventful && [a.when].flat().some((e) => e !== "attacks" && e !== "hits") : true);
  const noteAbility = (a: any, self: Cards) => {
    note(ofAbility(a, [], self), inTime(a));
    notePaid(a.pay, self, inTime(a));
  };
  for (const n of names) {
    const answers = responses && types[cards[n].type].play === "anytime";
    note(ofCard(n), answers);
    notePaid(cards[n].cost, NONE, answers);
    for (const a of cards[n].abilities ?? []) noteAbility(a, new Set([n]));
  }
  for (const a of Object.values(keywords)) noteAbility(a, inPlay);
  for (const a of gameRules) note(ofGame(a, []), inTime(a));
  for (const phase of rules.turn) note(ofGame(phase, []), false);

  // ---- why something never happens to a card -------------------------------------------------

  const cantAttack = (name: string) =>
    `${who.type !== undefined && ![who.type].flat().includes(cards[name].type) ? aType(name) : "this card"} can't attack ("who" in "combat" says which cards can)`;

  /** Why this event never sets off an ability of this card; null if it can. `given`: the card got the ability from an effect. */
  function never(event: string, name: string, given: boolean): string | null {
    const table = onTable.has(name), out = `${aType(name)} never comes into play`;
    switch (event) {
      case "enters": return !table ? out : given ? "a card that is given this is in play already" : null;
      case "attacks": return !table ? out : attackers.has(name) ? null : cantAttack(name);
      case "hits": return !table ? out : !attackers.has(name) ? cantAttack(name) : has(name, power) ? null : `${lacks(new Set([name]), power)}, and its attacks do no damage`;
      case "dies":
        if (table) return destroyed.has(name) ? null : "nothing in this game destroys this card";
        return !defenders.has(name) ? out : whileDefending.destroyed.has(name) ? null : `${out}, and nothing destroys one that defends`;
      case "leaves": return !table ? out : leaving.has(name) ? null : "nothing in this game makes this card leave play";
      case "emptyDraw":
        if (table) return draws ? null : "nothing in this game draws cards";
        return !defenders.has(name) ? out : whileDefending.draws ? null : `${out}, and nobody draws while one defends`;
      default: return null;
    }
  }

  /** "a trick has no "power"": that these cards don't have a number. */
  function lacks(some: Cards, number: string): string {
    const kinds = [...new Set([...some].map((n) => cards[n].type))];
    if (kinds.length > 1) return `none of these cards has "${number}"`;
    return `${types[kinds[0]].stats?.includes(number) ? "this card" : article(kinds[0])} has no "${number}"`;
  }

  /** Why a condition is never true for these cards; null if it can be. */
  function neverTrue({ happened, who: whose, you }: any, self: Cards, onlySelf: boolean): string | null {
    if (happened !== undefined && whose === undefined && isCardEvent(happened)) {
      const end = `so "happened": "${happened}" is never true; "who" says whose cards are meant`;
      // While several cards die or leave together, one of them can still change the others.
      if (happened === "dies" || happened === "leaves") return onlySelf ? `a card that has ${happened === "dies" ? "died" : "left"} is no longer in play, ${end}` : null;
      const whys = [...self].map((n) => never(happened, n, false));
      return whys.length && whys.every((why) => why !== null) ? `${whys[0]}, ${end}` : null;
    }
    for (const bounds of you ? said(you).map((k) => you[k]) : []) {
      for (const number of typeof bounds === "object" ? said(bounds).map((k) => bounds[k]) : [bounds]) {
        if (typeof number === "string" && self.size && ![...self].some((n) => has(n, number))) return `${lacks(self, number)}, so this is never true`;
      }
    }
    return null;
  }

  /** Why a change does nothing to any of these cards; null if it does something. `seen`: keywords that are being looked at. */
  function useless(give: any, reached: Cards, given: boolean, seen: string[]): string | null {
    const { keywords: taught = [], ...rest } = give, numbers = said(rest);
    if (!reached.size || !(taught.length + numbers.length) || numbers.some((n) => !rest[n] || [...reached].some((name) => has(name, n)))) return null;
    const whys = numbers.map((n) => `${lacks(reached, n)}, so this changes nothing`);
    for (const k of taught) {
      if (seen.includes(k)) return null;
      const each = [...reached].map((name) => idle(keywords[k], name, given, [...seen, k]));
      if (each.includes(null)) return null;
      whys.push(`"${k}" does nothing here: ${each[0]}`);
    }
    return whys[0];
  }

  /** The cards that an ongoing ability changes. */
  const changed = (node: any, self: Cards): Cards => new Set([node.to ?? "this"].flat().flatMap((pick) => (pick === "this" ? [...self] : [...found(pick.each)])));

  /** Why an ongoing ability never changes anything, whatever happens. */
  function neverChanges(node: any, self: Cards, seen: string[]): string | null {
    const onlySelf = !node.give.keywords?.length || [node.to ?? "this"].flat().every((pick) => pick === "this");
    return (node.while && neverTrue(node.while, self, onlySelf)) ?? useless(node.give, changed(node, self), false, seen);
  }

  /** What never happens of an ability on this card, by reason. Of an ability with several events, some may happen: then it isn't `idle`. */
  function neverSetOff(node: any, name: string, given: boolean): { whys: string[]; all: boolean } {
    const events: string[] = [...new Set<string>([node.when].flat())], byReason = new Map<string, string[]>();
    for (const event of events) {
      const why = never(event, name, given);
      if (why !== null) byReason.set(why, [...(byReason.get(why) ?? []), event]);
    }
    const whys = [...byReason].map(([why, some]) => `${why}, so ${quoted(some)} never ${some.length > 1 ? "happen" : "happens"}`);
    return { whys, all: [...byReason.values()].flat().length === events.length };
  }

  /** Why an ability of this card never does anything, without looking at its effects; null if it can. */
  function idle(node: any, name: string, given: boolean, seen: string[] = []): string | null {
    if (node.when) {
      const { whys, all } = neverSetOff(node, name, given);
      return all ? whys[0] : null;
    }
    if (!inPlay.has(name)) return `${aType(name)} never comes into play, so this ${node.pay ? "can never be used" : node.asSoonAs ? "never happens" : "never works"}`;
    if (node.pay) {
      return onTable.has(name) || responses ? null
        : `${aType(name)} is in play only while it defends, and nobody can answer then ("responses" is false), so this can never be used`;
    }
    return node.give ? neverChanges(node, new Set([name]), seen) : null;
  }

  // ---- the faults ----------------------------------------------------------------------------

  const out: Fault[] = [];
  const say = (path: Path, message: string) => out.push({ path, message });
  const faultsIn = (steps: Step[]): Fault[] => steps.flatMap(({ path, node, cards: reached, whys }) => {
    const why = !whys.length && node.give ? useless(node.give, reached, true, []) : null;
    return [...whys, ...(why === null ? [] : [why])].map((message) => ({ path, message }));
  });
  const isFree = ({ pay, do: list }: any): boolean => !!pay && pay.tap === undefined && said(pay).every((k) => !pay[k])
    && (responses || !list.some((e: any) => [e.destroy, e.move].flat().includes("this")));                  // then it is gone before it can be used again
  const some = (event: string) => names.some((n) => never(event, n, false) === null);

  const known = new Map<string, Fault[]>();
  for (const [k, node] of Object.entries(keywords)) {
    const path = ["keywords", k], faults = faultsIn(ofAbility(node, path, inPlay, some));
    const why = node.give && inPlay.size ? neverChanges(node, inPlay, [k]) : null;
    if (why) faults.push({ path, message: why });
    if (isFree(node)) faults.push({ path, message: FREE });
    known.set(k, faults);
    out.push(...faults);
  }
  for (const name of names) {
    const path = ["cards", name], self = new Set([name]), stays = onTable.has(name);
    out.push(...faultsIn(ofCard(name)));
    (cards[name].abilities ?? []).forEach((node, i) => {
      const at = [...path, "abilities", i], why = idle(node, name, false), steps = ofAbility(node, at, self, (e) => never(e, name, false) === null);
      if (node.when) for (const w of neverSetOff(node, name, false).whys) say(at, stays ? w : `${w}; put its effects in "do"`);
      else if (why) say(at, stays || (node.give && inPlay.has(name)) ? why : `${why}; ${node.give ? '"give" in "do" changes cards when it is played' : 'put its effects in "do"'}`);
      else if (isFree(node)) say(at, FREE);
      out.push(...faultsIn(steps));
    });
    // What is wrong with a keyword on any card is said where it is written; here, what is wrong with it on this card.
    for (const k of cards[name].keywords ?? []) {
      const node = keywords[k], wrong = known.get(k)!, why = idle(node, name, false, [k]);
      if (why && !wrong.some((f) => f.path.length === 2 && f.message !== FREE)) say(path, `"${k}" does nothing here: ${why}`);
      if (why) continue;
      for (const f of faultsIn(ofAbility(node, ["keywords", k], self, (e) => never(e, name, false) === null))) {
        if (!wrong.some((w) => w.path.join() === f.path.join())) say(path, `"${k}": ${f.message}`);
      }
    }
  }
  rules.turn.forEach((phase, i) => out.push(...faultsIn(ofGame(phase, ["turn", i]))));
  gameRules.forEach((rule, i) => out.push(...faultsIn(ofGame(rule, ["gameRules", i]))));
  return out;
}
