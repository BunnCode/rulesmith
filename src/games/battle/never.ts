import { blockOf, blocksOf, type Block } from "./blocks/block.js";
import { isCardEvent } from "./blocks/events.js";
import { article, joined, said } from "./blocks/words.js";
import { keywordUse, plainEffects } from "./defined.js";
import { damageRules, fits, statsOf, typesOf } from "./fits.js";
import type { BattleRules } from "./format.js";
import type { Path } from "./mistakes.js";

/**
 * Abilities and effects that can never do anything, though the format allows them and they read well:
 * the check warns about them. It follows what the engine does. Only cards that go to the table stay in
 * play; a card that defends from the hand is in play until the damage is done; an attacker comes from the table, or is put into the attack; most
 * effects do nothing to a card that isn't in play. In doubt it says nothing, because a wrong warning misleads as much as none.
 */

/** Something that never happens, and where it is written. */
export interface Fault { path: Path; message: string }

type Cards = ReadonlySet<string>;

/** What a pick means as its effect happens: some of these cards, all in play, or a player. `why` it can be neither; `elsewhere`: it can be cards that aren't in play; `stack`: among them some that are being played. */
interface Meant { cards: Cards; player: boolean; elsewhere?: true; stack?: boolean; why?: string }

/** One effect and what it deals with. `whys`: which of its picks can be nothing that it could deal with. */
interface Step { path: Path; node: any; block: Block; cards: Cards; whys: string[] }

/** Where a list of effects has got to. */
interface Now { it: Meant; away?: string }

/** How a list of effects begins. `away`: why the card with the ability isn't in play by then. `advice`: what to write in place of a pick that is nothing. */
interface Start extends Now { self: Cards; advice: string }

const NONE: Cards = new Set();
const FIRST = '"it" is what the effect before dealt with, and there is none';
const FREE = 'this costs nothing, so it can be used again and again and a turn may never end; give it a cost';
const CHOOSE = '; "target" or "each" says which cards', EACH = '; "each" says which cards';

/** What has become of a card that an effect took out of play. */
const LEFT: Record<string, string> = { destroyed: "been destroyed", moved: "left play" };
const SACRIFICED = '"this" has been sacrificed by then, so nothing more happens to it';

const quoted = (words: string[]): string => joined(words.map((w) => `"${w}"`));

/** Which effects also do something to cards that aren't in play. */
const reaching = (): string => `only ${quoted(blocksOf("effect").flatMap(({ word, deals }) => (typeof deals === "object" && deals.anywhere ? [word] : [])))} can deal with`;

export function neverHappens(rules: BattleRules): Fault[] {
  const { cards, types, combat, responses, verbs } = rules, power = combat?.damage.power;
  const names = Object.keys(cards), gameRules = rules.gameRules ?? [], keywords = rules.keywords ?? {};
  const has = (name: string, number: string) => cards[name][number] !== undefined && statsOf(rules, cards[name]).includes(number);
  /** What a card's keywords stand for on it. */
  const usesOf = (name: string) => (cards[name].keywords ?? []).map((k) => keywordUse(keywords, k));
  const takes = (k: string) => keywords[k].takes !== undefined;
  const aType = (name: string) => article(typesOf(cards[name])[0]);

  // ---- where cards can be -------------------------------------------------------------------

  const onTable = new Set(names.filter((n) => types[typesOf(cards[n])[0]].goesTo === "table"));
  const defence = combat?.defence, defenders = new Set(names.filter((n) => defence?.style === "add up" && has(n, defence.stat)));
  const inPlay = new Set(names.filter((n) => onTable.has(n) || defenders.has(n)));

  const isNumber = (word: string) => Object.values(types).some(({ stats }) => stats?.includes(word));

  /** Whether a card can be like this. A number that a card doesn't have passes no test. */
  const canBe = (name: string, filter: any): boolean => fits(cards, name, filter, false, (field, value) => {
    const bounds = value !== null && typeof value === "object" ? said(value).map((k) => value[k]) : [value];
    return !(isNumber(field) || field === "damage" || field === "cost") || [field, ...bounds].every((w) => typeof w !== "string" || !isNumber(w) || has(name, w));
  });

  const PLACES: Record<string, Cards> = { "in play": inPlay, any: inPlay, table: onTable, combat: defenders };
  /** The cards that a filter can find in play. */
  const found = (filter: any): Cards =>
    new Set([filter.zone ?? "in play"].flat().flatMap((zone: string) => [...(PLACES[zone] ?? NONE)]).filter((n) => canBe(n, filter)));
  /** What a filter can find. */
  function like(filter: any): Meant {
    const zones = [filter.zone ?? "in play"].flat(), some = found(filter);
    if (zones.every((zone) => zone !== "any" && PLACES[zone])) return { cards: some, player: false };
    const why = zones.some((zone) => PLACES[zone]) ? undefined : `"zone" looks where cards aren't in play, and ${reaching()} those`;
    return { cards: some, player: false, elsewhere: true, stack: zones.some((zone) => zone === "stack" || zone === "any"), why };
  }
  const attackers = !combat || combat.who.of === "opponent" || combat.who.attacking === true ? NONE : new Set([...found(combat.who)].filter((n) => onTable.has(n)));
  /** Those that effects put into an attack, though they may not be able to attack themselves. */
  const joining = new Set<string>();
  /** The cards that can defend: in a hand, or on the table. */
  const able = defence?.style === "block" ? new Set([...onTable].filter((n) => canBe(n, defence.who))) : defenders;
  /** Those that damage can destroy, which `"target": "any"` offers. */
  const hurt = new Set([...inPlay].filter((n) => damageRules(rules, n).length));

  // ---- effects, one after another -----------------------------------------------------------

  const anybody: Meant = { cards: inPlay, player: true, elsewhere: true, stack: true };

  function meant(pick: any, self: Cards, { away, it }: Now): Meant {
    if (pick === "you" || pick === "opponent") return { cards: NONE, player: true };
    if (pick === "it") return it;
    if (pick === "this") return away === undefined ? { cards: self, player: false } : { cards: NONE, player: false, elsewhere: true, stack: true, why: away };
    if (pick.target === "any") return { cards: hurt, player: true };
    if (pick.top !== undefined || pick.search !== undefined) return { cards: NONE, player: false, elsewhere: true, why: `cards of a deck aren't in play, and ${reaching()} those` };
    return like(pick.target ?? pick.each ?? pick.choose ?? pick.random);
  }

  /** The cards that a pick can put onto the table. */
  const arriving = (pick: any, self: Cards, { elsewhere }: Meant): string[] => {
    const filter = typeof pick === "object" ? pick.target ?? pick.choose ?? pick.each ?? pick.random ?? pick.search : undefined;
    return pick === "this" ? [...self].filter((n) => onTable.has(n)) : elsewhere || pick === "it" ? [...onTable].filter((n) => !filter || canBe(n, filter)) : [];
  };

  function follow(list: any[], path: Path, start: Start): Step[] {
    const { self, advice } = start, out: Step[] = [];

    /** `within`: these effects are what a verb stands for; a fault in them is one of the verb, where it is used. */
    function through(effects: any[], at: Path, before: Now, within = false): Now {
      return plainEffects(verbs, effects).reduce((now, { node, at: i }) => one(node, within ? at : [...at, i], now, within || !effects[i] || node !== effects[i]), before);
    }

    function one(node: any, at: Path, now: Now, within: boolean): Now {
      const block = blockOf("effect", node), { word, deals } = block, step: Step = { path: at, node, block, cards: NONE, whys: [] };
      const nowhere = (why: string, more: Partial<Meant> = {}): Now => ({ ...now, it: { cards: NONE, player: false, ...more, why } });
      const inside = (field: string, before: Now): Now => through(node[field] ?? [], within ? at : [...at, field], before, within);
      out.push(step);
      for (const condition of [node.if, ...Object.values<any>(node).map((v) => v?.if)]) {
        const why = condition && neverTrue(condition, self, false);
        if (why) step.whys.push(why);
      }
      if (deals === undefined) return { ...now, it: anybody };
      if (deals === "nothing") return nowhere(`"it" is what the effect before dealt with, and "${word}" deals with no card in play${advice}`);
      if (deals === "you") return { ...now, it: { cards: NONE, player: true } };
      if (deals === "hand") return nowhere(`the effect before discarded "it", so ${reaching()} it`, { elsewhere: true });
      if (deals === "new") return { ...now, it: { cards: new Set([node[word]]), player: false } };
      if (deals === "stack") return nowhere(`"it" is the copy, which is being played, so nothing in play is meant`, { elsewhere: true, stack: true });
      if (deals === "same") {
        const { away } = now, ofThis = [node[word]].flat().some((part) => part.tap === "this" || part.sacrifice === "this");
        if (ofThis && away !== undefined) step.whys.push(away);
      }
      if (deals === "same") return sacrificesThis(node[word]) ? { ...now, away: now.away ?? SACRIFICED } : now;
      if (deals === "inside") {
        // What happens there may not happen, so nothing is said about what follows from it.
        let asked = now;
        if (node.who) {
          const it = meant(node.who.controllerOf, self, now);
          if (!it.cards.size && !it.player && !it.elsewhere && it.why !== undefined) step.whys.push(it.why);
          asked = { ...now, it };
        }
        if (node.may && !node.may.length) step.whys.push('"may" is empty, so nobody is asked, and it counts as "no"');
        if (node.may) inside("then", inside("may", asked));
        else inside("then", asked);
        inside("else", asked);
        for (const name of said(node.chooseOne ?? {})) through(node.chooseOne[name], within ? at : [...at, "chooseOne", name], now, within);
        if (node.atNext) inside("do", now);
        return now;
      }
      const picks = [node[deals.field]].flat(), all = picks.map((pick) => meant(pick, self, now)), beingPlayed = !!node.give?.can;
      all.forEach(({ cards: some, player, elsewhere, stack, why }, k) => {
        const pick = picks[k], aPlayer = player && !some.size && typeof pick === "string";
        if (deals.on ? stack : (deals.anywhere || beingPlayed) && elsewhere) return;
        if (why !== undefined) step.whys.push(why);
        else if (aPlayer && !deals.players) {
          step.whys.push(pick === "it" ? `"it" is what the effect before dealt with: a player, and this effect needs a card${advice}` : `"${pick}" is a player, and this effect needs a card`);
        } else if (deals.on) step.whys.push(`only cards that are being played can be ${deals.gone}: { "zone": "stack" } looks there`);
        else if (beingPlayed) step.whys.push('a card in play can\'t be played again; this is for cards in another zone, such as one that "move" has put there');
      });
      if (block.arrives?.(node)) {
        const came = new Set(picks.flatMap((pick, k) => arriving(pick, self, all[k])));
        if (picks.every((pick, k) => typeof pick === "object" && !all[k].elsewhere)) step.whys.push('cards in play are on the table already; "zone" says where else to look');
        else if (!came.size) step.whys.push("cards like that never go to the table, so nothing happens to them");
        return { away: picks.includes("this") ? undefined : now.away, it: step.whys.length ? anybody : { cards: came, player: false } };
      }
      step.cards = beingPlayed ? NONE : new Set(all.flatMap((m) => [...m.cards]));
      // What only follows from a mistake isn't another one.
      if (step.whys.length) return { ...now, it: anybody };
      if (beingPlayed) return { ...now, it: all.length === 1 ? all[0] : anybody };
      const away = now.away ?? (deals.gone && LEFT[deals.gone] && picks.includes("this") ? `"this" has ${LEFT[deals.gone]} by then, so nothing more happens to it` : undefined);
      if (!deals.gone) return { away, it: { cards: step.cards, player: !!deals.players && all.some((m) => m.player) } };
      return { ...nowhere(`the effect before ${deals.gone} "it", so ${deals.gone === "destroyed" ? "nothing more happens to it" : `${reaching()} it`}`, { elsewhere: true }), away };
    }

    through(list, [...path, "do"], start);
    return out;
  }
  const sacrificesThis = (cost: any): boolean => [cost ?? {}].flat().some((part) => part.sacrifice === "this");

  // ---- what lists of effects there are ------------------------------------------------------

  const first = (advice: string): Meant => ({ cards: NONE, player: false, why: `${FIRST}${advice}` });

  function ofCard(name: string): Step[] {
    const away = onTable.has(name) ? undefined : `${aType(name)} isn't in play when this happens, so nothing happens to "this"${CHOOSE}`;
    return follow(cards[name].do ?? [], ["cards", name], { self: new Set([name]), away, it: first(CHOOSE), advice: CHOOSE });
  }

  /** `can`: whether this event can set the ability off. A card that dies has left play before anything happens. */
  function ofAbility(node: any, path: Path, self: Cards, can: (event: string) => boolean = () => true): Step[] {
    const events = node.who ? [] : [node.when ?? []].flat().filter(can), advice = node.asSoonAs ? "" : CHOOSE;
    const discarded = [node.pay ?? {}].flat().some((part) => part.discard === "this");
    const away = events.length && events.every((e) => e === "dies" || e === "leaves") ? `this card has left play by then, so nothing happens to "this"${CHOOSE}`
      : sacrificesThis(node.pay) ? SACRIFICED : node.from ? `"this" is in your ${node.from === "hand" && !discarded ? "hand" : "discard pile"} when this happens, and ${reaching()} it` : undefined;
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
  let draws = false, damages = !!combat;
  const abilities = [...names.flatMap((n) => cards[n].abilities ?? []), ...Object.values(keywords), ...gameRules];
  /** Whether anything at all can happen between the choice of defending cards and the damage: an answer, or a rule that finds something. */
  const eventful = responses || abilities.some((a) => a.asSoonAs);
  const goes = (how: "destroyed" | "moved", name: string, defending: boolean) => {
    leaving.add(name);
    if (how === "moved") return;
    destroyed.add(name);
    if (defending) whileDefending.destroyed.add(name);
  };
  const note = (steps: Step[], defending: boolean, self: Cards = NONE) => {
    for (const { node, block, cards: reached } of steps) {
      if (block.word === "pay") notePaid(node.pay, self, defending);
      const gone = typeof block.deals === "object" && block.deals.gone;
      if (block.word === "damage" && reached.size) damages = true;
      if (node.attacking) for (const pick of [node.move].flat()) for (const name of arriving(pick, self, anybody)) joining.add(name);
      if (block.word === "draw") { draws = true; whileDefending.draws ||= defending; }
      if (gone && gone !== "cancelled") for (const name of reached) goes(gone, name, defending);
    }
  };
  /** The cards that somebody can sacrifice for a cost. */
  const notePaid = (cost: any, self: Cards, defending: boolean) => {
    for (const { sacrifice, return: returned } of [cost ?? {}].flat()) {
      if (returned) for (const name of found(returned.choose)) goes("moved", name, defending);
      if (sacrifice) for (const name of sacrifice === "this" ? self : found(sacrifice.choose)) goes("destroyed", name, defending);
    }
  };
  /** Whether an ability can happen in that time: the attack was declared before it, and hits only after. */
  const inTime = (a: any): boolean => (a.pay ? responses && a.timing !== "main" : a.when ? eventful && [a.when].flat().some((e) => e !== "attacks" && e !== "hits") : true);
  const noteAbility = (a: any, self: Cards) => {
    note(ofAbility(a, [], self), inTime(a), self);
    notePaid(a.pay, self, inTime(a));
  };
  for (const n of names) {
    const self = new Set([n]), uses = usesOf(n), own = [...cards[n].abilities ?? [], ...uses.filter(({ name }) => takes(name)).map(({ node }) => node)];
    const answers = responses && (types[typesOf(cards[n])[0]].play === "anytime" || [...own, ...uses.map(({ node }) => node)].some((a) => a.give?.timing));
    note(ofCard(n), answers, self);
    notePaid(cards[n].cost, NONE, answers);
    for (const { node } of uses) notePaid(node.alsoPay, NONE, answers);
    for (const a of own) if (!a.alsoPay) noteAbility(a, self);
  }
  for (const [k, a] of Object.entries(keywords)) if (!takes(k) && !a.alsoPay) noteAbility(a, inPlay);
  for (const a of gameRules) note(ofGame(a, []), inTime(a));
  for (const phase of rules.turn) note(ofGame(phase, []), false);

  // ---- why something never happens to a card -------------------------------------------------

  function cantAttack(name: string): string {
    if (!combat) return 'the game has no "combat", so nothing attacks';
    const { type } = combat.who, card = type !== undefined && !typesOf(cards[name]).some((own) => [type].flat().includes(own)) ? aType(name) : "this card";
    return `${card} can't attack ("who" in "combat" says which cards can)`;
  }

  /** Why this event never sets off an ability of this card; null if it can. `given`: the card got the ability from an effect. */
  function never(event: string, name: string, given: boolean): string | null {
    const table = onTable.has(name), out = `${aType(name)} never comes into play`;
    switch (event) {
      case "enters": return !table ? out : given ? "a card that is given this is in play already" : null;
      case "played": return cards[name].token ? "a token is never played" : given ? "a card that is given this has been played already" : null;
      case "attacks": return !table ? out : attackers.has(name) ? null : cantAttack(name);
      case "hits": return !table ? out : !attackers.has(name) && !joining.has(name) ? cantAttack(name) : has(name, power!) ? null : `${lacks(new Set([name]), power!)}, and its attacks do no damage`;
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
    const kinds = [...new Set([...some].map((n) => typesOf(cards[n]).join()))], [one] = some;
    if (kinds.length > 1) return `none of these cards has "${number}"`;
    return `${statsOf(rules, cards[one]).includes(number) ? "this card" : aType(one)} has no "${number}"`;
  }

  /** Why a condition is never true for these cards; null if it can be. */
  function neverTrue({ happened, who: whose, you, allOf, paid }: any, self: Cards, onlySelf: boolean): string | null {
    for (const one of allOf ?? []) {
      const why = neverTrue(one, self, onlySelf);
      if (why !== null) return why;
    }
    if (paid !== undefined && self.size && ![...self].some((n) => usesOf(n).some(({ name }) => name === paid))) return `this card hasn't the keyword "${paid}", so "paid": "${paid}" is never true`;
    if (whose === "this" && !isCardEvent(happened)) return `"${happened}" happens to a player, never to a card, so this is never true; leave "who" out to mean you`;
    if (happened !== undefined && (whose === undefined || whose === "this") && isCardEvent(happened)) {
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

  /** Why it makes no difference that cards like this can't defend against any of these; null if it does. */
  function undefended(by: any, reached: Cards): string | null {
    if (![...reached].some((n) => attackers.has(n) || joining.has(n))) return `${cantAttack([...reached][0])}, so nothing could defend against it anyway`;
    return [...able].some((n) => canBe(n, by)) ? null : "no card that can defend is like that, so this changes nothing";
  }

  /** Why a change does nothing to any of these cards; null if it does something. `seen`: keywords that are being looked at. */
  function useless(give: any, reached: Cards, given: boolean, seen: string[]): string | null {
    const { keywords: taught = [], can, cannot, cost, timing, ...rest } = give, numbers = said(rest);
    if (can || cost || timing) return null;
    if (!reached.size || !(taught.length + numbers.length || cannot) || numbers.some((n) => !rest[n] || [...reached].some((name) => has(name, n)))) return null;
    const whys = numbers.map((n) => `${lacks(reached, n)}, so this changes nothing`), open = cannot && undefended(cannot["be defended"].by, reached);
    if (open === null) return null;
    if (open) whys.push(open);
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

  /** Why this event of cards like these never sets off an ability of this card. */
  function neverSeen(event: string, name: string, who: any): string | null {
    if (!inPlay.has(name)) return `${aType(name)} never comes into play`;
    const whys = names.filter((n) => canBe(n, who)).map((n) => never(event, n, false));
    return !whys.length ? 'no card is like those in "who"' : whys.includes(null) ? null : whys[0];
  }

  /** What never happens of an ability on this card, by reason. Of an ability with several events, some may happen: then it isn't `idle`. */
  function neverSetOff(node: any, name: string, given: boolean): { whys: string[]; all: boolean } {
    const events: string[] = [...new Set<string>([node.when].flat())], byReason = new Map<string, string[]>();
    for (const event of events) {
      const why = node.who ? neverSeen(event, name, node.who) : never(event, name, given);
      if (why !== null) byReason.set(why, [...(byReason.get(why) ?? []), event]);
    }
    const whys = [...byReason].map(([why, some]) => `${why}, so ${quoted(some)} never ${some.length > 1 ? "happen" : "happens"}`);
    return { whys, all: [...byReason.values()].flat().length === events.length };
  }

  /** Why an ability of this card never does anything, without looking at its effects; null if it can. */
  function idle(node: any, name: string, given: boolean, seen: string[] = []): string | null {
    if (node.when) {
      const { whys, all } = neverSetOff(node, name, given);
      return all ? whys[0] : node.if ? neverTrue(node.if, new Set([name]), false) : null;
    }
    if (node.enters || node.leavesTo) return never(node.enters ? "enters" : "leaves", name, given);
    if (node.from || !said(node).length) return null;                  // filters may ask for a keyword that is nothing but a word
    if (node.give?.timing && said(node.give).length === 1 && !responses) return 'nobody can answer in this game ("responses" is false), so "timing" changes nothing';
    if (node.give?.cost || node.give?.timing) return null;                         // it works before the card comes into play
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
    const why = whys.length ? null : node.give ? useless(node.give, reached, true, [])
      : node.removeCounters && !damages ? "nothing in this game does damage to cards, so there is nothing to remove" : null;
    return [...whys, ...(why === null ? [] : [why])].map((message) => ({ path, message }));
  });
  /** What to say of an ability that costs nothing. A card in the hand can't be tapped. */
  const free = ({ from }: any): string => (from ? FREE : `${FREE}, such as "tap": "this"`);
  const isFree = ({ pay, do: list }: any): boolean => !!pay && [pay].flat().every((part) => said(part).every((k) => !part[k]))
    && (responses || !list.some((e: any) => [e.destroy, e.move].flat().includes("this")));                  // then it is gone before it can be used again
  const some = (event: string) => names.some((n) => never(event, n, false) === null);

  const known = new Map<string, Fault[]>();
  for (const [k, node] of Object.entries(keywords)) {
    known.set(k, []);
    if (takes(k) || node.alsoPay) continue;                                      // what it takes decides; that is known on each card
    const path = ["keywords", k], faults = faultsIn(ofAbility(node, path, inPlay, some));
    const why = node.give && inPlay.size ? neverChanges(node, inPlay, [k]) : null;
    if (why) faults.push({ path, message: why });
    if (isFree(node)) faults.push({ path, message: free(node) });
    known.set(k, faults);
    out.push(...faults);
  }
  for (const name of names) {
    const path = ["cards", name], self = new Set([name]), stays = onTable.has(name);
    out.push(...faultsIn(ofCard(name)));
    (cards[name].abilities ?? []).forEach((node, i) => {
      const at = [...path, "abilities", i], why = idle(node, name, false), steps = ofAbility(node, at, self, (e) => never(e, name, false) === null);
      if (node.when) {
        const { whys } = neverSetOff(node, name, false);
        for (const w of whys) say(at, stays ? w : `${w}; put its effects in "do"`);
        if (!whys.length && why) say(at, why);
      }
      else if (why) say(at, stays || node.enters || node.leavesTo || (node.give && inPlay.has(name)) ? why : `${why}; ${node.give ? '"give" in "do" changes cards when it is played' : 'put its effects in "do"'}`);
      else if (isFree(node)) say(at, free(node));
      out.push(...faultsIn(steps));
    });
    // What is wrong with a keyword on any card is said where it is written; here, what is wrong with it on this card.
    for (const { name: k, node } of usesOf(name)) {
      if (node.alsoPay) continue;
      const wrong = known.get(k)!, why = idle(node, name, false, [k]);
      if (why && !wrong.some((f) => f.path.length === 2 && !f.message.startsWith(FREE))) say(path, `"${k}" does nothing here: ${why}`);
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
