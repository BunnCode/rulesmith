import { blockOf, type Block, type Compiler } from "./blocks/block.js";
import { canStillHappen } from "./blocks/events.js";
import { damageRules } from "./fits.js";
import { keywordUse, plainEffects } from "./defined.js";
import type { BattleRules, CardRules } from "./format.js";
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
  /** Every resource at 0. */
  noResources: Record<string, number>;
  income: { kind: string; first: number; growsBy: number; max: number }[];
  /** How many cards each player starts with. */
  openingHands: [number, number];
  redraw: boolean;
  phases: PhaseDef[];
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
  combat: CombatDef;
  loses: { reason: string; when: Compiled }[];
  /** Rules of the game that act as soon as a card is like this. */
  asSoonAs: StandingDef[];
  /** Rules of the game that something sets off. */
  triggers: TriggerDef[];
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
  type: string;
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
  /** It has an ability that can be used in the hand. */
  usedInHand: boolean;
  /** All resources of the cost together, as printed. */
  total: number;
  /** It can also be played as an answer. */
  anytime: boolean;
  goesTo: "table" | "discard";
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
  /** Whether something can set one of the triggers off while the card is in play. */
  waits: boolean;
}

export interface Cost {
  resources: { kind: string; n: number }[];
  tap: boolean;
  /** Whether the card itself is sacrificed. */
  sacrifice: boolean;
  /** The cards that the player chooses for it: places in `Battle.asks`. */
  asks: number[];
}
/** What playing a card costs with some of its extra costs, which are named. */
export interface Way { cost: Cost; paid: string[] }
/** An ability that is paid for: not as an answer if `main`, and in the hand instead of in play if `inHand`. */
export interface UseDef { cost: Cost; script: number; main: boolean; inHand: boolean }
export interface TriggerDef { events: string[]; firstEachTurn: boolean; when?: Compiled; script: number }
export interface StandingDef { each: Filter; script: number }

/** What is different about a card: what is added to its numbers, and the keywords it has besides (places in `Battle.keywords`). */
export interface ChangeDef { numbers: [name: string, by: number][]; keywords: number[]; /** It can be played from where it is. */ playable: boolean }
/** What an ongoing ability changes about playing its own card, wherever that can be played from. */
export interface PlayingDef { when?: Compiled; cost: { kind: string; n: number }[]; anytime: boolean }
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
  /** Which cards can attack. */
  who: Filter;
  tap: boolean;
  /** Whether the opponent can be attacked, and which of their cards. */
  opponent: boolean;
  cards: Filter[];
  /** The number that attacks, and the one that defends. */
  power: string;
  defence: string;
}

export interface PhaseDef {
  name: string;
  /** What happens as it starts (a place in `Battle.scripts`). */
  script: number;
  act: boolean;
  combat: boolean;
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

/** A number, how many cards there are like this, or one of two amounts. */
export type Amount = number | { count: Filter } | { when: Compiled; then: Amount; else: Amount };

/** How many cards: this many, any number up to it, so many that it is left, or all of them. */
export interface Count { how: "exactly" | "upTo" | "downTo" | "all"; n: Amount }

/** Cards that are settled just before something happens to them. */
export interface AskDef {
  /** What the player does with the cards that they choose, as moves call it; or that chance finds them on top of the deck. */
  how: "choose" | "discard" | "sacrifice" | "find";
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
  const changeOf = ({ keywords, can, cost: _, timing: __, ...added }: any): ChangeDef =>
    ({ numbers: Object.entries(added), keywords: placesOf(keywords), playable: can !== undefined });
  const zones = Object.keys(r.zones ?? {}).filter((zone) => !Object.hasOwn(BUILT_IN, zone));
  const zonesOf = (zone: string): string[] => (zone === "in play" ? IN_PLAY : zone === "any" ? seenByAll(zones) : [zone]);

  /** `seen.changes` becomes true if a filter asks for something that changes can change. */
  const compilerFor = (targets: PickDef[] = [], own: number[] = [], seen = { changes: false }): Compiler => {
    const amount = (a: any): Amount => (typeof a === "number" ? a : a.if ? { when: c.condition(a.if), then: amount(a.then), else: amount(a.else) } : { count: filter(a.count) });
    const tests = (written: Record<string, any>): Test[] => Object.entries(written).flatMap(([what, value]) => {
      const bounds = typeof value === "object" && !("count" in value) ? value : { exactly: value };
      return Object.entries<any>(bounds).map(([how, than]): Test => {
        if (numbers.has(what) || typeof than === "string") seen.changes = true;
        return { what, how: how as Test["how"], than: typeof than === "string" ? than : amount(than) };
      });
    });
    const filter = ({ of, type, tag, name, keyword, zone, other, ready, attacking, here, not, anyOf, ...compared }: any): Filter => {
      const unknown = Object.keys(compared).find((what) => !numbers.has(what) && what !== "damage" && what !== "cost");
      if (unknown !== undefined) throw new Error(`battle: nothing here knows the filter field "${unknown}"`);
      if (keyword !== undefined) seen.changes = true;
      const all = (v: any): any[] | undefined => (v === undefined ? undefined : [v].flat());
      return {
        of, types: all(type), tags: all(tag), names: all(name)?.map((n) => index.get(n)!), keywords: keyword && placesOf(all(keyword)),
        zones: all(zone)?.flatMap(zonesOf), other, ready, attacking, here,
        not: not && filter(not), anyOf: anyOf?.map(filter), tests: tests(compared),
      };
    };
    const c: Compiler = {
      amount, filter, tests,
      pick: (p, { how = "choose", count = 1, open = false } = {}) => [p].flat().map((node) => {
        const pick: PickDef = compiled("pick", node, c), { settled, chosen } = pick.block;
        if (chosen) pick.slot = targets.push(pick) - 1;
        if (settled) {
          const ask: AskDef = { how: settled === "find" ? "find" : how, pick, count: countOf(settled === "find" ? node[pick.block.word] : count, amount), open, secret: settled === "choose" && isSecret(pick.node.choose) };
          pick.got = own.push(asks.push(ask) - 1) - 1;
        }
        return pick;
      }),
      condition: (node) => compiled("condition", node, c),
      effects: (list) => effectsOf(list, targets),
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
  /** `own`: where the cards that are chosen for it go. */
  const costOf = (written: any, own: number[] = []): Cost => {
    const c = compilerFor([], own), costs = [written].flat().map(({ tap, discard, sacrifice, ...resources }: Record<string, any>): Cost => {
      const before = own.length;
      if (discard !== undefined) c.pick(HAND, { how: "discard", count: discard });
      if (sacrifice !== undefined && sacrifice !== "this") c.pick({ choose: { ...sacrifice.choose, of: "you" } }, { how: "sacrifice" });
      return { resources: Object.entries(resources).map(([kind, n]) => ({ kind, n })), tap: tap !== undefined, sacrifice: sacrifice === "this", asks: own.slice(before) };
    });
    const cost = costs.reduce(together);
    for (const ask of cost.asks) if (cost.sacrifice || asks[ask].how === "discard") asks[ask].notThis = true;
    return cost;
  };
  const trigger = (a: any): TriggerDef => {
    const when = a.if && compiled("condition", a.if, compilerFor());
    return { events: [a.when].flat(), firstEachTurn: a.limit === "firstEachTurn", when, script: script(a.do, when) };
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
    const out: Abilities = { uses: [], triggers: [], asSoonAs: [], ongoing: [], playing: [], waits: false };
    for (const a of list) {
      const { word } = blockOf("ability", a);
      if (word === "when") out.triggers.push(trigger(a));
      else if (word === "pay") out.uses.push({ cost: costOf(a.pay), script: script(a.do), main: a.timing === "main", inHand: a.from === "hand" });
      else if (word === "asSoonAs") out.asSoonAs.push(standing(a));
      else {                                                                         // "while", "always"
        const { cost, timing, ...rest } = a.give;
        if (cost || timing) {
          const when = a.while && compiled("condition", a.while, compilerFor());
          out.playing.push({ when, cost: Object.entries<number>(cost ?? {}).map(([kind, n]) => ({ kind, n })), anytime: timing === "anytime" });
        }
        if (Object.keys(rest).length) out.ongoing.push(ongoing(a));
      }
    }
    out.waits = out.triggers.some(({ events }) => events.some(canStillHappen));
    return out;
  };

  /** One that takes something is another ability on each card, and nothing can give it to a card. */
  const keywords = keywordNames.map((name) => abilitiesOf(r.keywords![name].takes || r.keywords![name].alsoPay ? [] : [r.keywords![name]]));
  const { triggers, asSoonAs } = abilitiesOf(r.gameRules ?? []);

  const cardOf = (name: string, card: CardRules): CardDef => {
    const type = r.types[card.type], uses = (card.keywords ?? []).map((k) => keywordUse(r.keywords, k)), known = placesOf(uses.map((k) => k.name)), limits = damageRules(r, name);
    const cost = costOf(card.cost ?? {}), extra = uses.filter(({ node }) => node.alsoPay).map(({ name: k, node }) => ({ cost: costOf(node.alsoPay), paid: [k] }));
    const abilities = [
      ...uses.flatMap(({ value, node }, i) => (node.alsoPay ? [] : [value === undefined ? keywords[known[i]] : abilitiesOf([node])])),
      ...(card.abilities?.length ? [abilitiesOf(card.abilities)] : []),
    ];
    return {
      name, type: card.type, tags: card.tag ?? [],
      numbers: new Map((type.stats ?? []).filter((n) => card[n] !== undefined).map((n) => [n, card[n]])),
      token: !!card.token, takesDamage: limits.length > 0,
      damageLimit: limits.find((n) => typeof n === "number" || (typeof n === "string" && card[n] !== undefined)),
      ways: extra.reduce((ways, more) => [...ways, ...ways.map((way) => ({ cost: together(way.cost, more.cost), paid: [...way.paid, ...more.paid] }))], [{ cost, paid: [] as string[] }]),
      playing: abilities.flatMap((a) => a.playing), usedInHand: abilities.some((a) => a.uses.some((use) => use.inHand)),
      total: cost.resources.reduce((sum, { n }) => sum + n, 0), anytime: type.play === "anytime", goesTo: type.goesTo, script: script(card.do ?? []),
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
  const phases = r.turn.map((phase, i): PhaseDef => {
    const next = r.turn.slice(i + 1).find((p) => p.act || p.combat);
    return { name: phase.phase, script: script(phase.do ?? []), act: !!phase.act, combat: !!phase.combat, leave: next ? `go to ${next.phase}` : "end turn" };
  });
  return {
    playsElsewhere: changes.some((c) => c.playable), cards, phases, index, zones, scripts, effects, asks, changes, keywords, triggers, asSoonAs,
    decks: [deckOf(r.seats[0]), deckOf(r.seats[1])],
    life: r.players.life,
    noResources: Object.fromEntries(r.resources.kinds.map((kind) => [kind, 0])),
    income: Object.entries(r.resources.income ?? {}).map(([kind, { first, growsBy = 0, max = Infinity }]) => ({ kind, first, growsBy, max })),
    openingHands: [openingHand, openingHand + secondPlayerExtraCards],
    redraw: mulligan !== undefined,
    responses: r.responses,
    combat: {
      who: filterOf(combat.who), tap: !!combat.tapToAttack,
      opponent: combat.canAttack.includes("opponent"), cards: combat.canAttack.filter((c) => c !== "opponent").map(filterOf),
      power: combat.damage.power, defence: combat.defence.stat,
    },
    loses: r.loses.map((node) => ({ reason: reasonOf(node), when: compiled("condition", node, compilerFor()) })),
    maxTurns: r.maxTurns,
  };
}

function withoutNotes(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(withoutNotes);
  if (v === null || typeof v !== "object") return v;
  return Object.fromEntries(Object.entries(v).filter(([k]) => k !== "note" && k !== "$schema").map(([k, x]) => [k, withoutNotes(x)]));
}

function compiled(group: "effect" | "condition" | "pick", node: any, c: Compiler): Compiled {
  const block = blockOf(group, node);
  return { block, node: block.compile ? block.compile(node, c) : node };
}

/** Both costs at once. */
function together(one: Cost, two: Cost): Cost {
  const kinds = [...new Set([...one.resources, ...two.resources].map(({ kind }) => kind))], of = (cost: Cost, kind: string) => cost.resources.find((x) => x.kind === kind)?.n ?? 0;
  return {
    resources: kinds.map((kind) => ({ kind, n: of(one, kind) + of(two, kind) })),
    tap: one.tap || two.tap, sacrifice: one.sacrifice || two.sacrifice, asks: [...one.asks, ...two.asks],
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
