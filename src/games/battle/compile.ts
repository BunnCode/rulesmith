import { blockOf, type Block, type Compiler } from "./blocks/block.js";
import { canStillHappen } from "./blocks/events.js";
import type { BattleRules, CardRules } from "./format.js";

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
  effects: Compiled[];
  changes: ChangeDef[];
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
}

export interface CardDef {
  name: string;
  type: string;
  numbers: Map<string, number>;
  token: boolean;
  /** Whether a rule of the game looks at the damage on such cards. */
  takesDamage: boolean;
  /** The damage at which that rule acts: a number, or the name of one of the card's own; undefined if there is none. */
  damageLimit?: number | string;
  cost: Cost;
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
  /** Whether something can set one of the triggers off while the card is in play. */
  waits: boolean;
}

export interface Cost { resources: { kind: string; n: number }[]; tap: boolean }
/** An ability that is paid for. */
export interface UseDef { cost: Cost; script: number }
export interface TriggerDef { events: string[]; firstEachTurn: boolean; script: number }
export interface StandingDef { each: Filter; script: number }

/** What is different about a card: what is added to its numbers, and the keywords it has besides (places in `Battle.keywords`). */
export interface ChangeDef { numbers: [name: string, by: number][]; keywords: number[] }
/** An ability that changes cards for as long as its own card is in play. */
export interface OngoingDef {
  /** Only while this is true. */
  when?: Compiled;
  /** Whether it changes its own card, and all cards like which it changes. */
  self: boolean;
  each: Filter[];
  change: ChangeDef;
  /** `when` or `each` asks for a number that changes can change. */
  asksNumbers: boolean;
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

/** `slot`: the player chooses it beforehand, and this is its place in `Script.targets` and `Frame.targets`. */
export interface PickDef extends Compiled { slot?: number }

/** A number compared with an amount, or with another number of the same card. */
export interface Test { what: string; how: "atLeast" | "atMost" | "exactly"; than: number | string }

export interface Filter {
  of?: "you" | "opponent";
  type?: string;
  other?: boolean;
  ready?: boolean;
  attacking?: boolean;
  here?: "since your turn began";
  tests: Test[];
}

export function compileBattle(rules: BattleRules): Battle {
  const r = withoutNotes(rules) as BattleRules;
  const names = Object.keys(r.cards), index = new Map(names.map((name, i) => [name, i]));
  const scripts: Script[] = [], effects: Compiled[] = [], changes: ChangeDef[] = [];
  const keywordNames = Object.keys(r.keywords ?? {}), numbers = new Set(Object.values(r.types).flatMap(({ stats }) => stats ?? []));

  const placesOf = (words: string[] = []): number[] => words.map((k) => keywordNames.indexOf(k));
  const changeOf = ({ keywords, ...added }: any): ChangeDef => ({ numbers: Object.entries(added), keywords: placesOf(keywords) });
  /** It collects the targets that the player will choose, and all comparisons of numbers. */
  const compilerFor = (targets: PickDef[] = [], tests: Test[] = []): Compiler => {
    const c: Compiler = {
      pick: (p) => [p].flat().map((node) => {
        const pick: PickDef = compiled("pick", node, c);
        if (pick.block.chosen) pick.slot = targets.push(pick) - 1;
        return pick;
      }),
      filter: (f) => {
        const filter = compileFilter(f);
        tests.push(...filter.tests);
        return filter;
      },
      tests: (n) => {
        const list = compileTests(n);
        tests.push(...list);
        return list;
      },
      card: (name) => index.get(name)!,
      change: (node) => changes.push(changeOf(node)) - 1,
    };
    return c;
  };
  const script = (list: any[]): number => {
    const targets: PickDef[] = [], c = compilerFor(targets);
    return scripts.push({ effects: list.map((node) => effects.push(compiled("effect", node, c)) - 1), targets, written: list }) - 1;
  };
  const trigger = (a: any): TriggerDef => ({ events: [a.when].flat(), firstEachTurn: a.limit === "firstEachTurn", script: script(a.do) });
  const standing = (a: any): StandingDef => ({ each: compileFilter(a.asSoonAs.each), script: script(a.do) });
  const ongoing = (a: any): OngoingDef => {
    const tests: Test[] = [], c = compilerFor([], tests);
    const when = a.while && compiled("condition", a.while, c), to = c.pick(a.to ?? "this");
    return {
      when, self: to.some(({ block }) => block.word === "this"), each: to.flatMap(({ node }) => node.each ?? []), change: changeOf(a.give),
      asksNumbers: tests.some(({ what, than }) => numbers.has(what) || typeof than === "string"),
    };
  };
  const abilitiesOf = (list: any[]): Abilities => {
    const out: Abilities = { uses: [], triggers: [], asSoonAs: [], ongoing: [], waits: false };
    for (const a of list) {
      const { word } = blockOf("ability", a);
      if (word === "when") out.triggers.push(trigger(a));
      else if (word === "pay") out.uses.push({ cost: compileCost(a.pay), script: script(a.do) });
      else if (word === "asSoonAs") out.asSoonAs.push(standing(a));
      else out.ongoing.push(ongoing(a));                                             // "while", "always"
    }
    out.waits = out.triggers.some(({ events }) => events.some(canStillHappen));
    return out;
  };

  const keywords = keywordNames.map((name) => abilitiesOf([r.keywords![name]]));
  const { triggers, asSoonAs } = abilitiesOf(r.gameRules ?? []);
  const damaged = (r.gameRules ?? []).flatMap(({ asSoonAs }) => (asSoonAs?.each.damage !== undefined ? [asSoonAs.each] : []));

  const cardOf = (name: string, card: CardRules): CardDef => {
    const type = r.types[card.type], known = placesOf(card.keywords);
    const limits = damaged.filter((each) => each.type === undefined || each.type === card.type).map(({ damage }) => damage.atLeast ?? damage.exactly ?? damage);
    return {
      name, type: card.type,
      numbers: new Map((type.stats ?? []).filter((n) => card[n] !== undefined).map((n) => [n, card[n]])),
      token: !!card.token, takesDamage: limits.length > 0,
      damageLimit: limits.find((n) => typeof n === "number" || (typeof n === "string" && card[n] !== undefined)),
      cost: compileCost(card.cost ?? {}), anytime: type.play === "anytime", goesTo: type.goesTo, script: script(card.do ?? []),
      keywords: known, abilities: [...known.map((k) => keywords[k]), ...(card.abilities?.length ? [abilitiesOf(card.abilities)] : [])],
    };
  };
  const deckOf = (name: string) => {
    const counts = new Array<number>(names.length).fill(0);
    for (const [card, n] of Object.entries(r.decks[name].cards)) counts[index.get(card)!] = n;
    return counts;
  };
  const { openingHand, secondPlayerExtraCards = 0, mulligan } = r.setup, { combat } = r;
  return {
    cards: names.map((name) => cardOf(name, r.cards[name])), index, scripts, effects, changes, keywords, triggers, asSoonAs,
    decks: [deckOf(r.seats[0]), deckOf(r.seats[1])],
    life: r.players.life,
    noResources: Object.fromEntries(r.resources.kinds.map((kind) => [kind, 0])),
    income: Object.entries(r.resources.income ?? {}).map(([kind, { first, growsBy = 0, max = Infinity }]) => ({ kind, first, growsBy, max })),
    openingHands: [openingHand, openingHand + secondPlayerExtraCards],
    redraw: mulligan !== undefined,
    phases: r.turn.map((phase, i) => {
      const next = r.turn.slice(i + 1).find((p) => p.act || p.combat);
      return {
        name: phase.phase, script: script(phase.do ?? []), act: !!phase.act, combat: !!phase.combat,
        leave: next ? `go to ${next.phase}` : "end turn",
      };
    }),
    responses: r.responses,
    combat: {
      who: compileFilter(combat.who), tap: !!combat.tapToAttack,
      opponent: combat.canAttack.includes("opponent"), cards: combat.canAttack.filter((c) => c !== "opponent").map(compileFilter),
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

/** Why the game ends when this makes a player lose: the number or event that it names. */
const reasonOf = (node: any): string => node.happened ?? (node.you ? Object.keys(node.you)[0] ?? "you" : "count");

function compileCost({ tap, ...resources }: Record<string, any>): Cost {
  return { resources: Object.entries(resources).map(([kind, n]) => ({ kind, n })), tap: tap !== undefined };
}

function compileFilter({ of, type, other, ready, attacking, here, ...numbers }: any): Filter {
  return { of, type, other, ready, attacking, here, tests: compileTests(numbers) };
}

function compileTests(numbers: Record<string, any>): Test[] {
  return Object.entries(numbers).flatMap(([what, value]) => (typeof value === "object"
    ? Object.entries(value).map(([how, than]) => ({ what, how, than }) as Test)
    : [{ what, how: "exactly" as const, than: value }]));
}
