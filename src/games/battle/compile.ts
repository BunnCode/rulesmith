import { blockOf, type Block, type Compiler } from "./blocks/block.js";
import type { BattleRules, CardRules } from "./format.js";
import { notBuilt } from "./mistakes.js";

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
}

export interface CardDef {
  name: string;
  type: string;
  numbers: Map<string, number>;
  token: boolean;
  /** Whether a rule of the game looks at the damage on such cards. */
  takesDamage: boolean;
  cost: Cost;
  /** It can also be played as an answer. */
  anytime: boolean;
  goesTo: "table" | "discard";
  /** What happens when it is played (a place in `Battle.scripts`, as for abilities). */
  script: number;
  /** Its abilities by their form, those of its keywords first. */
  uses: UseDef[];
  triggers: TriggerDef[];
  asSoonAs: StandingDef[];
  /** An ability that can't be played yet. */
  unbuilt?: string;
}

export interface Cost { resources: { kind: string; n: number }[]; tap: boolean }
/** An ability that is paid for. */
export interface UseDef { cost: Cost; script: number }
export interface TriggerDef { events: string[]; firstEachTurn: boolean; script: number }
export interface StandingDef { each: Filter; script: number }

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
  const scripts: Script[] = [], effects: Compiled[] = [];

  const compilerFor = (targets: PickDef[]): Compiler => {
    const c: Compiler = {
      pick: (p) => [p].flat().map((node) => {
        const pick: PickDef = compiled("pick", node, c);
        if (pick.block.chosen) pick.slot = targets.push(pick) - 1;
        return pick;
      }),
      filter: compileFilter,
      tests: compileTests,
      card: (name) => index.get(name)!,
    };
    return c;
  };
  const script = (list: any[]): number => {
    const targets: PickDef[] = [], c = compilerFor(targets);
    return scripts.push({ effects: list.map((node) => effects.push(compiled("effect", node, c)) - 1), targets }) - 1;
  };
  /** For what happens without a moment at which its targets could be chosen. */
  const plainScript = (list: any[]): number => {
    const at = script(list);
    if (scripts[at].targets.length) throw notBuilt(scripts[at].targets[0].block.word);
    return at;
  };
  const trigger = (a: any): TriggerDef => ({ events: [a.when].flat(), firstEachTurn: a.limit === "firstEachTurn", script: script(a.do) });
  const standing = (a: any): StandingDef => ({ each: compileFilter(a.asSoonAs.each), script: plainScript(a.do) });

  const gameRules: { asSoonAs: StandingDef[]; triggers: TriggerDef[] } = { asSoonAs: [], triggers: [] };
  for (const rule of r.gameRules ?? []) {
    const { word } = blockOf("ability", rule);
    if (word === "asSoonAs") gameRules.asSoonAs.push(standing(rule));
    else if (word === "when") {
      const ofCards = [rule.when].flat().find((event) => event !== "emptyDraw");          // which card's?
      if (ofCards) throw notBuilt(ofCards);
      gameRules.triggers.push(trigger(rule));
    } else throw notBuilt(word);
  }
  const damaged = (r.gameRules ?? []).flatMap(({ asSoonAs }) => (asSoonAs?.each.damage !== undefined ? [asSoonAs.each] : []));

  const cardOf = (name: string, card: CardRules): CardDef => {
    const type = r.types[card.type];
    const def: CardDef = {
      name, type: card.type,
      numbers: new Map((type.stats ?? []).filter((n) => card[n] !== undefined).map((n) => [n, card[n]])),
      token: !!card.token, takesDamage: damaged.some((each) => each.type === undefined || each.type === card.type),
      cost: compileCost(card.cost ?? {}), anytime: type.play === "anytime", goesTo: type.goesTo, script: script(card.do ?? []),
      uses: [], triggers: [], asSoonAs: [],
    };
    for (const a of [...(card.keywords ?? []).map((k) => r.keywords![k]), ...(card.abilities ?? [])]) {
      const { word } = blockOf("ability", a);
      if (word === "when") def.triggers.push(trigger(a));
      else if (word === "pay") def.uses.push({ cost: compileCost(a.pay), script: script(a.do) });
      else if (word === "asSoonAs") def.asSoonAs.push(standing(a));
      else def.unbuilt ??= word;
    }
    return def;
  };
  const deckOf = (name: string) => {
    const counts = new Array<number>(names.length).fill(0);
    for (const [card, n] of Object.entries(r.decks[name].cards)) counts[index.get(card)!] = n;
    return counts;
  };
  const { openingHand, secondPlayerExtraCards = 0, mulligan } = r.setup;
  return {
    cards: names.map((name) => cardOf(name, r.cards[name])), index, scripts, effects, ...gameRules,
    decks: [deckOf(r.seats[0]), deckOf(r.seats[1])],
    life: r.players.life,
    noResources: Object.fromEntries(r.resources.kinds.map((kind) => [kind, 0])),
    income: Object.entries(r.resources.income ?? {}).map(([kind, { first, growsBy = 0, max = Infinity }]) => ({ kind, first, growsBy, max })),
    openingHands: [openingHand, openingHand + secondPlayerExtraCards],
    redraw: mulligan !== undefined,
    phases: r.turn.map((phase, i) => {
      const next = r.turn.slice(i + 1).find((p) => p.act || p.combat);
      return {
        name: phase.phase, script: plainScript(phase.do ?? []), act: !!phase.act, combat: !!phase.combat,
        leave: next ? `go to ${next.phase}` : "end turn",
      };
    }),
    responses: r.responses,
    loses: r.loses.map((node) => ({ reason: reasonOf(node), when: compiled("condition", node, compilerFor([])) })),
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
