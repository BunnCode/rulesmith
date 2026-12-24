import { blockOf, type Block, type Compiler } from "./blocks/block.js";
import { canStillHappen } from "./blocks/events.js";
import { said } from "./blocks/words.js";
import { damageRules, statsOf, typesOf } from "./fits.js";
import { canDraw, keywordUse, plainEffects } from "./defined.js";
import type { BattleRules, CardRules } from "./format.js";
import { ANY, groupsOf, needOf, needsOf, type Groups, type Need } from "./kinds.js";
import type { UsedFrom } from "./state.js";
import { BUILT_IN, IN_PLAY, seenByAll } from "./zones.js";

/**
 * A ruleset as plain tables, made once per game: nothing reads the rules' JSON in play. Notes are
 * dropped here. States refer to cards, scripts and effects by their place in these lists.
 */
export interface Battle {
  /** All cards, in the order of the files. */
  cards: CardDef[];
  /** Card name → its place in `cards`. */
  index: Map<string, number>;
  /** For each player, how many of each card their deck holds. */
  decks: [number[], number[]];
  /** The zones that the game adds. */
  zones: string[];
  life: number;
  /** The kinds of resources, in the order of the rules. */
  kinds: string[];
  /** For each kind, whether no cost asks for it by name: it only pays where any resource does. */
  spare: boolean[];
  /** Every resource at 0. */
  noResources: Record<string, number>;
  income: { kind: string; first: number; growsBy: number; max: number }[];
  /** How many cards each player starts with. */
  openingHands: [number, number];
  /** Whether players can replace their opening hand once, or again and again if they then put as many cards back. */
  redraw?: "once" | "putBack";
  phases: PhaseDef[];
  /** Resources vanish for both players as a phase ends, instead of the player's own as their turn starts. */
  emptiesWithPhase: boolean;
  /** Some card can pay for others. */
  cardsPay: boolean;
  /** Whether players can answer each other. */
  responses: boolean;
  scripts: Script[];
  effects: EffectDef[];
  /** What has to be settled before effects happen and costs are paid. */
  asks: AskDef[];
  changes: ChangeDef[];
  /** Whether an effect can let a player play a card from somewhere else than their hand. */
  playsElsewhere: boolean;
  /** What the game's keywords do, in the order of the rules. */
  keywords: Abilities[];
  /** Null if nothing attacks. */
  combat: CombatDef | null;
  loses: { reason: string; when: Compiled }[];
  /** Rules of the game that act as soon as a card is like this. */
  asSoonAs: StandingDef[];
  /** Rules of the game that something sets off. */
  triggers: TriggerDef[];
  /** Some ability is set off by what happens to other cards. */
  watches: boolean;
  /** Some ability sends its card elsewhere as it leaves the table. */
  redirects: boolean;
  /** Something asks for the cards that were played. */
  asksPlayed: boolean;
  maxTurns: number;
}

/** What a card or an ability does. */
export interface Script {
  /** In order: places in `Battle.effects`. */
  effects: number[];
  /** What the player chooses for it beforehand. */
  targets: PickDef[];
  /** The effects as the rules have them, to be read out. */
  written: any[];
  /** Nothing of it happens unless this is still true then. */
  when?: Compiled;
}

export interface CardDef {
  name: string;
  /** The first of `types`, which says how it is played. */
  type: string;
  types: string[];
  tags: string[];
  numbers: Map<string, number>;
  token: boolean;
  /** Whether a rule of the game looks at the damage on such cards. */
  takesDamage: boolean;
  /** The damage at which that rule acts: a number, or the name of one of the card's own; undefined if there is none. */
  damageLimit?: number | string;
  /** What it costs as printed, alone and with each choice of its extra costs. The one without any is the first. */
  ways: Way[];
  /** What its own abilities change about playing it. */
  playing: PlayingDef[];
  /** The zones out of play in which it has an ability that can be used. */
  usedFrom: UsedFrom[];
  /** All resources of the cost together, as printed. */
  total: number;
  /** It can also be played as an answer. */
  anytime: boolean;
  goesTo: "table" | "discard";
  /** Nobody can answer it: it happens at once. */
  atOnce: boolean;
  /** How many cards of its type a player can play in a turn, if there is a limit. */
  perTurn?: number;
  /** It comes into play tapped. */
  entersTapped: boolean;
  /** What happens when it is played (a place in `Battle.scripts`, as for abilities). */
  script: number;
  /** Its keywords: places in `Battle.keywords`. */
  keywords: number[];
  /** What each of its keywords does, then its own abilities; only those that there are. */
  abilities: Abilities[];
}

/** The abilities of a keyword or a card's text, by their form. */
export interface Abilities {
  uses: UseDef[];
  triggers: TriggerDef[];
  asSoonAs: StandingDef[];
  ongoing: OngoingDef[];
  playing: PlayingDef[];
  /** The card comes into play tapped. */
  entersTapped: boolean;
  /** The zone that the card goes to from the table, whatever zone it was meant for. */
  leavesTo?: string;
  /** What the card gives, one or the other, if it is tapped to pay for something: how much of each kind. */
  pays: number[][];
  /** Whether something can set one of the triggers off while the card is in play. */
  waits: boolean;
}

export interface Cost {
  /** In the order in which they are paid (`needsOf`), and what that takes. */
  resources: Need[];
  groups: Groups;
  tap: boolean;
  /** Whether the card itself is sacrificed, or discarded from the hand. */
  sacrifice: boolean;
  discard: boolean;
  /** The cards that the player chooses for it: places in `Battle.asks`. */
  asks: number[];
}
/** What playing a card costs with some of its extra costs, which are named. */
export interface Way { cost: Cost; paid: string[] }
/** An ability that is paid for: not as an answer if `main`, and in this zone instead of in play if there is a `from`. `atOnce`: nobody can answer it. */
export interface UseDef { cost: Cost; script: number; main: boolean; from?: UsedFrom; atOnce: boolean }
/** `who`: cards like these set it off, instead of only its own. */
export interface TriggerDef { events: string[]; firstEachTurn: boolean; when?: Compiled; who?: Filter; script: number }
export interface StandingDef { each: Filter; script: number }

/** What is different about a card: what is added to its numbers, and the keywords it has besides (places in `Battle.keywords`). */
export interface ChangeDef { numbers: [name: string, by: number][]; keywords: number[]; /** It can be played from where it is. */ playable: boolean; /** Such cards can't defend against it. */ notBy?: Filter }
/** What an ongoing ability changes about playing its own card, wherever that can be played from. */
export interface PlayingDef { when?: Compiled; cost: Need[]; anytime: boolean }
/** An ability that changes cards for as long as its own card is in play. */
export interface OngoingDef {
  /** Only while this is true. */
  when?: Compiled;
  /** Whether it changes its own card, and all cards like which it changes. */
  self: boolean;
  each: Filter[];
  change: ChangeDef;
  /** `when` or `each` asks for a number or a keyword that changes can change. */
  asksChanges: boolean;
}

export interface CombatDef {
  /** The active player attacks once in a phase, with as many cards as they like. */
  together: boolean;
  /** Which cards can attack. */
  who: Filter;
  /** Attacking taps a card, except those like this. */
  tap: boolean;
  staysReady?: Filter;
  /** Whether the opponent can be attacked, and which of their cards. */
  opponent: boolean;
  cards: Filter[];
  /** The number that attacks. */
  power: string;
  /** The number of the cards in a hand that defend: they add up, and an attack does what is left of it. */
  defence?: string;
  /** Or which cards on the table can defend, each against one attacker: they and the attackers do damage to each other. */
  blockers?: Filter;
}

export interface PhaseDef {
  name: string;
  /** What happens as it starts (a place in `Battle.scripts`). */
  script: number;
  /** The same for the first turn, if the first player draws nothing then: its own effects that draw know it (`noDraw`). What they set off may draw. */
  first?: number;
  act: boolean;
  /** Cards can attack; never without rules for combat. */
  combat: boolean;
  /** Players can answer when nothing waits, too; never without `responses`. */
  respond: boolean;
  /** The text of the move that leaves it. */
  leave: string;
}

/** An effect, a condition or a pick: its block, and the node it is written with as the block's `compile` translates it. */
export interface Compiled { block: Block; node: any }

/**
 * `slot`: the player chooses it beforehand, and this is its place in `Script.targets` and `Frame.targets`.
 * `got`: it is settled just before its effect, and this is its place in that effect's `asks` and in `Frame.got`.
 */
export interface PickDef extends Compiled { slot?: number; got?: number }

/** `asks`: what has to be settled first (places in `Battle.asks`). `written`: as the rules have it, to be read out. */
export interface EffectDef extends Compiled { asks: number[]; written: any }

/** What a player may do: the effects `may` with those that follow if they do, or what happens `else`. `written`: as the rules have it, to be read out. */
export interface Offer { may: number[]; else: number[]; written: any }

/** A number, how many cards there are like this, how many "it" means (`those`), or one of two amounts. */
export type Amount = number | { count: Filter } | { those: true } | { when: Compiled; then: Amount; else: Amount };

/** How many cards: this many, any number up to it, so many that it is left, or all of them. */
export interface Count { how: "exactly" | "upTo" | "downTo" | "all"; n: Amount }

/** Cards that are settled just before something happens to them. */
export interface AskDef {
  /** What the player does with the cards that they choose, as moves call it; that chance finds them on top of the deck, or chooses them; or that the player looks for them in it. */
  how: "choose" | "discard" | "sacrifice" | "return" | "find" | "search" | "random";
  pick: PickDef;
  count: Count;
  /** Everybody sees the cards that chance finds. */
  open: boolean;
  /** Whether there is anything to choose depends on cards that the other player can't see. */
  secret: boolean;
  /** The card with the ability can't be chosen: a card isn't discarded to pay for itself, or sacrificed twice. */
  notThis?: true;
}

/** A number compared with an amount, or with another number of the same card. */
export interface Test { what: string; how: "atLeast" | "atMost" | "exactly"; than: Amount | string }

export interface Filter {
  of?: "you" | "opponent";
  /** Any of these, as with `tags`, `names` (places in `Battle.cards`) and `keywords` (places in `Battle.keywords`). */
  types?: string[];
  tags?: string[];
  names?: number[];
  keywords?: number[];
  /** Where it looks. Left out: in play, or anywhere if this only narrows another filter. */
  zones?: string[];
  other?: boolean;
  ready?: boolean;
  attacking?: boolean;
  defending?: boolean;
  /** Whether something defends against it: neither until that is settled. */
  defended?: boolean;
  here?: "since your turn began";
  not?: Filter;
  anyOf?: Filter[];
  tests: Test[];
}

export function compileBattle(rules: BattleRules): Battle {
  const r = withoutNotes(rules) as BattleRules;
  const names = Object.keys(r.cards), index = new Map(names.map((name, i) => [name, i]));
  const scripts: Script[] = [], effects: EffectDef[] = [], changes: ChangeDef[] = [], asks: AskDef[] = [];
  const keywordNames = Object.keys(r.keywords ?? {}), numbers = new Set(Object.values(r.types).flatMap(({ stats }) => stats ?? []));

  const placesOf = (words: string[] = []): number[] => words.map((k) => keywordNames.indexOf(k));
  const changeOf = ({ keywords, can, cannot, cost: _, timing: __, ...added }: any): ChangeDef =>
    ({ numbers: Object.entries(added), keywords: placesOf(keywords), playable: can !== undefined, ...(cannot && { notBy: filterOf(cannot["be defended"].by) }) });
  const zones = Object.keys(r.zones ?? {}).filter((zone) => !Object.hasOwn(BUILT_IN, zone));
  const zonesOf = (zone: string): string[] => (zone === "in play" ? IN_PLAY : zone === "any" ? seenByAll(zones) : [zone]);

  /** `seen.changes` becomes true if a filter asks for something that changes can change. */
  const compilerFor = (targets: PickDef[] = [], own: number[] = [], seen = { changes: false }): Compiler => {
    const amount = (a: any): Amount => (typeof a === "number" ? a : a.count === "it" ? { those: true } : a.if ? { when: c.condition(a.if), then: amount(a.then), else: amount(a.else) } : { count: filter(a.count) });
    const tests = (written: Record<string, any>): Test[] => Object.entries(written).flatMap(([what, value]) => {
      const bounds = typeof value === "object" && !("count" in value) ? value : { exactly: value };
      return Object.entries<any>(bounds).map(([how, than]): Test => {
        if (numbers.has(what) || typeof than === "string") seen.changes = true;
        return { what, how: how as Test["how"], than: typeof than === "string" ? than : amount(than) };
      });
    });
    const filter = ({ of, type, tag, name, keyword, zone, other, ready, attacking, defending, defended, here, not, anyOf, ...compared }: any): Filter => {
      const unknown = Object.keys(compared).find((what) => !numbers.has(what) && what !== "damage" && what !== "cost");
      if (unknown !== undefined) throw new Error(`battle: nothing here knows the filter field "${unknown}"`);
      if (keyword !== undefined) seen.changes = true;
      const all = (v: any): any[] | undefined => (v === undefined ? undefined : [v].flat());
      return {
        of, types: all(type), tags: all(tag), names: all(name)?.map((n) => index.get(n)!), keywords: keyword && placesOf(all(keyword)),
        zones: all(zone)?.flatMap(zonesOf), other, ready, attacking, defending, defended, here,
        not: not && filter(not), anyOf: anyOf?.map(filter), tests: tests(compared),
      };
    };
    const c: Compiler = {
      amount, filter, tests,
      pick: (p, { how = "choose", count = 1, open = false } = {}) => [p].flat().map((node) => {
        const pick: PickDef = compiled("pick", node, c), { settled, chosen } = pick.block;
        if (chosen) pick.slot = targets.push(pick) - 1;
        if (settled) {
          const ask: AskDef = { how: settled === "choose" ? how : settled, pick, count: countOf(settled === "find" ? node[pick.block.word] : count, amount), open, secret: settled === "choose" && isSecret(pick.node.choose) };
          pick.got = own.push(asks.push(ask) - 1) - 1;
        }
        return pick;
      }),
      condition: (node) => compiled("condition", node, c),
      effects: (list) => effectsOf(list, targets),
      script: (list) => script(list),
      phase: (name) => r.turn.findIndex(({ phase }) => phase === name),
      cost: (written) => costOf(written, own),
      card: (name) => index.get(name)!,
      change: (node) => changes.push(changeOf(node)) - 1,
      isOpen: (zone) => !BUILT_IN[zone]?.hidden,
    };
    return c;
  };
  const filterOf = (f: any): Filter => compilerFor().filter(f);
  /** Effects within others are in `effects`, too; whatever they have as a `target` is chosen for the whole script. */
  const effectsOf = (list: any[], targets: PickDef[]): number[] => plainEffects(r.verbs, list).map(({ node }) => {
    const own: number[] = [], effect = compiled("effect", node, compilerFor(targets, own));
    return effects.push({ ...effect, asks: own, written: node }) - 1;
  });
  const script = (list: any[], when?: Compiled): number => {
    const targets: PickDef[] = [];
    return scripts.push({ effects: effectsOf(list, targets), targets, written: list, ...(when && { when }) }) - 1;
  };
  const { kinds } = r.resources, named = new Set<number>();
  const partsIn = (written: Record<string, number> = {}): Need[] => Object.entries(written).map(([word, n]) => {
    const need = needOf(word, n, kinds);
    if (need.word !== ANY) for (const k of need.of) named.add(k);
    return need;
  });
  /** `own`: where the cards that are chosen for it go. */
  const costOf = (written: any, own: number[] = []): Cost => {
    const c = compilerFor([], own), costs = [written].flat().map(({ tap, discard, sacrifice, return: returned, ...resources }: Record<string, any>): Cost => {
      const before = own.length;
      if (discard !== undefined && discard !== "this") c.pick(HAND, { how: "discard", count: discard });
      if (sacrifice !== undefined && sacrifice !== "this") c.pick({ choose: { ...sacrifice.choose, of: "you" } }, { how: "sacrifice" });
      if (returned !== undefined) c.pick({ choose: { ...returned.choose, of: "you" } }, { how: "return" });
      return { ...paying(partsIn(resources)), tap: tap !== undefined, sacrifice: sacrifice === "this", discard: discard === "this", asks: own.slice(before) };
    });
    const cost = costs.reduce(together);
    for (const ask of cost.asks) if (cost.sacrifice || asks[ask].how === "discard") asks[ask].notThis = true;
    return cost;
  };
  const trigger = (a: any): TriggerDef => {
    const when = a.if && compiled("condition", a.if, compilerFor());
    return { events: [a.when].flat(), firstEachTurn: a.limit === "firstEachTurn", when, ...(a.who && { who: filterOf(a.who) }), script: script(a.do, when) };
  };
  const standing = (a: any): StandingDef => ({ each: filterOf(a.asSoonAs.each), script: script(a.do) });
  const ongoing = (a: any): OngoingDef => {
    const seen = { changes: false }, c = compilerFor([], [], seen);
    const when = a.while && compiled("condition", a.while, c), to = c.pick(a.to ?? "this");
    return {
      when, self: to.some(({ block }) => block.word === "this"), each: to.flatMap(({ node }) => node.each ?? []), change: changeOf(a.give),
      asksChanges: seen.changes,
    };
  };
  const abilitiesOf = (list: any[]): Abilities => {
    const out: Abilities = { uses: [], triggers: [], asSoonAs: [], ongoing: [], playing: [], entersTapped: false, pays: [], waits: false };
    for (const a of list) {
      if (!said(a).length) continue;                                             // a keyword that is nothing but a word
      const { word } = blockOf("ability", a);
      if (a.whilePaying) {
        const given = plainEffects(r.verbs, a.do).map(({ node }) => node.gain);
        out.pays.push(kinds.map((kind) => given.reduce((sum, gain) => sum + (gain[kind] ?? 0), 0)));
      } else if (word === "when") out.triggers.push(trigger(a));
      else if (word === "pay") out.uses.push({ cost: costOf(a.pay), script: script(a.do), main: a.timing === "main", from: a.from, atOnce: a.respond === false });
      else if (word === "asSoonAs") out.asSoonAs.push(standing(a));
      else if (word === "enters") out.entersTapped = true;
      else if (word === "leavesTo") out.leavesTo = a.leavesTo;
      else {                                                                         // "while", "always"
        const { cost, timing, ...rest } = a.give;
        if (cost || timing) {
          const when = a.while && compiled("condition", a.while, compilerFor());
          out.playing.push({ when, cost: partsIn(cost), anytime: timing === "anytime" });
        }
        if (Object.keys(rest).length) out.ongoing.push(ongoing(a));
      }
    }
    out.waits = out.triggers.some(({ events, who }) => !!who || events.some(canStillHappen));
    return out;
  };

  /** One that takes something is another ability on each card, and nothing can give it to a card. */
  const keywords = keywordNames.map((name) => abilitiesOf(r.keywords![name].takes || r.keywords![name].alsoPay ? [] : [r.keywords![name]]));
  const { triggers, asSoonAs } = abilitiesOf(r.gameRules ?? []);

  const cardOf = (name: string, card: CardRules): CardDef => {
    const types = typesOf(card), type = r.types[types[0]], uses = (card.keywords ?? []).map((k) => keywordUse(r.keywords, k)), known = placesOf(uses.map((k) => k.name)), limits = damageRules(r, name);
    const cost = costOf(card.cost ?? {}), extra = uses.filter(({ node }) => node.alsoPay).map(({ name: k, node }) => ({ cost: costOf(node.alsoPay), paid: [k] }));
    const abilities = [
      ...uses.flatMap(({ value, node }, i) => (node.alsoPay ? [] : [value === undefined ? keywords[known[i]] : abilitiesOf([node])])),
      ...(card.abilities?.length ? [abilitiesOf(card.abilities)] : []),
    ];
    return {
      name, type: types[0], types, tags: card.tag ?? [],
      numbers: new Map(statsOf(r, card).filter((n) => card[n] !== undefined).map((n) => [n, card[n]])),
      token: !!card.token, takesDamage: limits.length > 0,
      damageLimit: limits.find((n) => typeof n === "number" || (typeof n === "string" && card[n] !== undefined)),
      ways: extra.reduce((ways, more) => [...ways, ...ways.map((way) => ({ cost: together(way.cost, more.cost), paid: [...way.paid, ...more.paid] }))], [{ cost, paid: [] as string[] }]),
      playing: abilities.flatMap((a) => a.playing), usedFrom: [...new Set(abilities.flatMap((a) => a.uses.flatMap(({ from }) => from ?? [])))],
      total: cost.resources.reduce((sum, { n }) => sum + n, 0), anytime: type.play === "anytime", goesTo: type.goesTo, atOnce: type.respond === false, perTurn: type.perTurn, entersTapped: abilities.some((a) => a.entersTapped),
      script: script(card.do ?? []),
      keywords: known, abilities,
    };
  };
  const deckOf = (name: string) => {
    const counts = new Array<number>(names.length).fill(0);
    for (const [card, n] of Object.entries(r.decks[name].cards)) counts[index.get(card)!] = n;
    return counts;
  };
  const { openingHand, secondPlayerExtraCards = 0, mulligan } = r.setup, { combat } = r;
  const cards = names.map((name) => cardOf(name, r.cards[name]));
  const all = [...keywords, ...cards.flatMap((card) => card.abilities)];
  const undrawn = (list: any[]): number => {
    const before = effects.length, out = script(list);
    for (const { block, node } of effects.slice(before)) if (block.word === "draw") node.noDraw = true;
    return out;
  };
  const phases = r.turn.map((phase, i): PhaseDef => {
    const next = r.turn.slice(i + 1).find((p) => p.act || p.combat);
    const list = phase.do ?? [];
    return {
      name: phase.phase, script: script(list), ...(r.setup.firstPlayerSkipsDraw && canDraw(r.verbs, list) && { first: undrawn(list) }),
      act: !!phase.act, combat: !!phase.combat && !!combat, respond: !!phase.respond && r.responses, leave: next ? `go to ${next.phase}` : "end turn",
    };
  });
  return {
    watches: all.some((a) => a.triggers.some(({ who }) => who)), asksPlayed: asksPlayed(r), redirects: all.some((a) => a.leavesTo !== undefined),
    playsElsewhere: changes.some((c) => c.playable), cards, phases, index, zones, scripts, effects, asks, changes, keywords, triggers, asSoonAs,
    decks: [deckOf(r.seats[0]), deckOf(r.seats[1])],
    life: r.players.life,
    kinds, spare: kinds.map((_, k) => !named.has(k)), noResources: Object.fromEntries(kinds.map((kind) => [kind, 0])),
    income: Object.entries(r.resources.income ?? {}).map(([kind, { first, growsBy = 0, max = Infinity }]) => ({ kind, first, growsBy, max })),
    openingHands: [openingHand, openingHand + secondPlayerExtraCards],
    redraw: mulligan && (mulligan === "redraw once" ? "once" : "putBack"),
    emptiesWithPhase: r.resources.emptyAt === "phaseEnds",
    cardsPay: all.some(({ pays }) => pays.length > 0),
    responses: r.responses,
    combat: combat ? {
      together: combat.attackers === "together", who: filterOf(combat.who),
      tap: !!combat.tapToAttack, ...(typeof combat.tapToAttack === "object" && { staysReady: filterOf(combat.tapToAttack.unless) }),
      opponent: combat.canAttack.includes("opponent"), cards: combat.canAttack.filter((c) => c !== "opponent").map(filterOf),
      power: combat.damage.power, ...(combat.defence.style === "block" ? { blockers: filterOf(combat.defence.who) } : { defence: combat.defence.stat }),
    } : null,
    loses: r.loses.map((node) => ({ reason: reasonOf(node), when: compiled("condition", node, compilerFor()) })),
    maxTurns: r.maxTurns,
  };
}

/** Whether anything here waits for cards to be played, or counts them. */
const asksPlayed = (v: unknown): boolean =>
  v === "played" || (v !== null && typeof v === "object" && Object.entries(v).some(([k, x]) => k === "forEachPlayed" || asksPlayed(x)));

function withoutNotes(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(withoutNotes);
  if (v === null || typeof v !== "object") return v;
  return Object.fromEntries(Object.entries(v).filter(([k]) => k !== "note" && k !== "$schema").map(([k, x]) => [k, withoutNotes(x)]));
}

function compiled(group: "effect" | "condition" | "pick", node: any, c: Compiler): Compiled {
  const block = blockOf(group, node);
  return { block, node: block.compile ? block.compile(node, c) : node };
}

/** What these parts of a cost come to. */
export function paying(parts: Need[]): Pick<Cost, "resources" | "groups"> {
  const resources = needsOf(parts);
  return { resources, groups: groupsOf(resources) };
}

/** Both costs at once. */
function together(one: Cost, two: Cost): Cost {
  return {
    ...paying([...one.resources, ...two.resources]),
    tap: one.tap || two.tap, sacrifice: one.sacrifice || two.sacrifice, discard: one.discard || two.discard, asks: [...one.asks, ...two.asks],
  };
}

/** Whether a filter asks for more than how many cards a hand holds, which everybody sees. */
const isSecret = ({ zones, of: _, tests, ...asked }: Filter): boolean => !!zones?.some((zone) => BUILT_IN[zone]?.hidden) && (tests.length > 0 || Object.values(asked).some((v) => v !== undefined));

/** Why the game ends when this makes a player lose: the first number or event that it names. */
const reasonOf = (node: any): string => (node.allOf ? reasonOf(node.allOf[0]) : node.not ? reasonOf(node.not) : node.happened ?? (node.you ? Object.keys(node.you)[0] ?? "you" : node.count ? "count" : "paid"));

/** What is discarded: cards from the player's own hand. */
export const HAND = { choose: { of: "you", zone: "hand" } };

function countOf(written: any, amount: (a: any) => Amount): Count {
  if (written === "all") return { how: "all", n: 0 };
  for (const how of ["upTo", "downTo"] as const) if (typeof written === "object" && how in written) return { how, n: written[how] };
  return { how: "exactly", n: amount(written) };
}
