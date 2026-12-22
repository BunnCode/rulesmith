import { blocksOf } from "./blocks/block.js";
import type { BattleRules } from "./format.js";

/**
 * A ruleset as plain tables, made once per game: nothing reads the rules' JSON in play. Notes are
 * dropped here. States refer to cards and effects by their place in these lists.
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
  effects: Compiled[];
  loses: { reason: string; when: Compiled }[];
  /** Rules that act as soon as a card is like this. */
  asSoonAs: Filter[];
  maxTurns: number;
}

export interface CardDef { name: string; type: string; numbers: Map<string, number> }

export interface PhaseDef {
  name: string;
  /** What happens as it starts: places in `Battle.effects`. */
  do: number[];
  act: boolean;
  combat: boolean;
  /** The text of the move that leaves it. */
  leave: string;
}

/** An effect, a condition or a pick: its block's word, and the object it stands in, whose filters and numbers are compiled. */
export interface Compiled { word: string; node: any }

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

/** What the format accepts and the engine can't play yet: better an error than a rule that is silently ignored. */
export const notBuilt = (word: string): Error => new Error(`battle: the engine can't play "${word}" yet`);

export function compileBattle(rules: BattleRules): Battle {
  const r = withoutNotes(rules) as BattleRules;
  const cards = Object.entries(r.cards).map(([name, card]): CardDef => ({
    name, type: card.type,
    numbers: new Map((r.types[card.type].stats ?? []).filter((n) => card[n] !== undefined).map((n) => [n, card[n]])),
  }));
  const index = new Map(cards.map((c, i) => [c.name, i]));
  const deckOf = (name: string) => {
    const counts = new Array<number>(cards.length).fill(0);
    for (const [card, n] of Object.entries(r.decks[name].cards)) counts[index.get(card)!] = n;
    return counts;
  };
  const effects: Compiled[] = [];
  const { openingHand, secondPlayerExtraCards = 0, mulligan } = r.setup;
  return {
    cards, index, effects,
    decks: [deckOf(r.seats[0]), deckOf(r.seats[1])],
    life: r.players.life,
    noResources: Object.fromEntries(r.resources.kinds.map((kind) => [kind, 0])),
    income: Object.entries(r.resources.income ?? {}).map(([kind, { first, growsBy = 0, max = Infinity }]) => ({ kind, first, growsBy, max })),
    openingHands: [openingHand, openingHand + secondPlayerExtraCards],
    redraw: mulligan !== undefined,
    phases: r.turn.map((phase, i) => {
      const next = r.turn.slice(i + 1).find((p) => p.act || p.combat);
      return {
        name: phase.phase, do: compileEffects(phase.do ?? [], effects), act: !!phase.act, combat: !!phase.combat,
        leave: next ? `go to ${next.phase}` : "end turn",
      };
    }),
    loses: r.loses.map((node) => ({ reason: reasonOf(node), when: compileCondition(node) })),
    asSoonAs: (r.gameRules ?? []).map((rule) => {
      if (!rule.asSoonAs) throw notBuilt(blocksOf("ability").find((b) => b.word in rule)!.word);
      return compileFilter(rule.asSoonAs.each);
    }),
    maxTurns: r.maxTurns,
  };
}

function withoutNotes(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(withoutNotes);
  if (v === null || typeof v !== "object") return v;
  return Object.fromEntries(Object.entries(v).filter(([k]) => k !== "note" && k !== "$schema").map(([k, x]) => [k, withoutNotes(x)]));
}

/** Adds these effects to all of them, and gives their places. */
function compileEffects(list: any[], all: Compiled[]): number[] {
  return list.map((node) => {
    const word = blocksOf("effect").find((b) => b.word in node)!.word;
    return all.push({ word, node: word === "ready" ? { ready: compilePick(node.ready) } : node }) - 1;
  });
}

function compilePick(node: any): Compiled {
  if (typeof node === "string") return { word: node, node };
  return "each" in node ? { word: "each", node: { each: compileFilter(node.each) } } : { word: "target", node };
}

function compileCondition(node: any): Compiled {
  return node.you ? { word: "you", node: { you: compileTests(node.you) } } : { word: node.happened ? "happened" : "count", node };
}

/** Why the game ends when this makes a player lose: the number or event that it names. */
const reasonOf = (node: any): string => node.happened ?? (node.you ? Object.keys(node.you)[0] ?? "you" : "count");

function compileFilter({ of, type, other, ready, attacking, here, ...numbers }: any): Filter {
  return { of, type, other, ready, attacking, here, tests: compileTests(numbers) };
}

function compileTests(numbers: Record<string, any>): Test[] {
  return Object.entries(numbers).flatMap(([what, value]) => (typeof value === "object"
    ? Object.entries(value).map(([how, than]) => ({ what, how, than }) as Test)
    : [{ what, how: "exactly" as const, than: value }]));
}
