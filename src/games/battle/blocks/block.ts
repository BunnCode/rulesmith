import type { z } from "zod";
import type { Amount, AskDef, Battle, Compiled, Cost, Filter, PickDef, Test } from "../compile.js";
import type { BattleRules, Words } from "../format.js";
import type { BState, Frame, Ref, StackItem } from "../state.js";
import { abilities } from "./abilities.js";
import { changes } from "./changes.js";
import { conditions } from "./conditions.js";
import { costs } from "./costs.js";
import { effects } from "./effects.js";
import { events } from "./events.js";
import type { Example } from "./example.js";
import { picks } from "./picks.js";

/**
 * The building blocks of the `battle` format. Every word that cards, keywords, phases and game
 * rules are written with is one `Block`; schemas, messages and the help page are made from them.
 */
export type Group = "ability" | "play" | "effect" | "event" | "change" | "condition" | "cost" | "pick";

export interface Block {
  group: Group;
  /** The JSON key, or the text itself if it stands `alone`; for a block with `own`, a description. */
  word: string;
  /** The key isn't `word` but any of these words of the game (a field of `Words`). */
  own?: "kinds" | "numbers";
  /** The word is the whole value, as in `"to": "this"`. */
  alone?: true;
  /** One line for the help page and the editor. */
  text: string;
  /** Cards that show what it does, for the help page. They are its tests, too. */
  examples: Example[];
  /** What stands after the word; the word itself if it stands alone. */
  value(w: Words): z.ZodType;
  /** The other keys beside it, each with its description. */
  fields?(w: Words): Record<string, z.ZodType>;
  /**
   * The block in English, without capital and full stop. `node` is the object the word stands in (the
   * word itself if it stands alone); costs and changes get an object with their own key only.
   * Conditions also get whether it is `not` so.
   */
  say(node: any, t: Teller, not?: boolean): string;
  /** Effects: the text is a sentence of its own, not one of several things joined by ", then". */
  sentence?(node: any): boolean;
  /** A pick that the player makes beforehand: as the card is played, the ability used or the trigger lined up. */
  chosen?: true;
  /** A pick that is settled just before its effect: the player chooses then, chance finds or chooses the cards, or the player looks for them in their deck. */
  settled?: "choose" | "find" | "search" | "random";
  /**
   * Translates the node once, before play, into what the functions below get. Left out: it stays as
   * it is. Notes are gone already.
   */
  compile?(node: any, c: Compiler): any;
  /** Effects: do it. */
  run?(r: Run): void;
  /**
   * Effects: what `run` deals with, so that the check knows what "it" is next. The `field` with its picks (`players`:
   * they can be players, too; `anywhere`: they needn't be in play; `on`: they must be on the stack; `gone`: what became of
   * those cards, which aren't in play afterwards); its player; a new card; a copy on the `stack`; cards of a `hand` that are
   * in the discard pile then; no card at all; the `same` as the effect before; or what the effects `inside` it do.
   */
  deals?: { field: string; players?: true; anywhere?: true; on?: "stack"; gone?: "destroyed" | "moved" | "cancelled" }
    | "you" | "new" | "stack" | "hand" | "nothing" | "same" | "inside";
  /** Effects: whether these cards aren't `gone`, but in play afterwards. */
  arrives?(node: any): boolean;
  /** Effects: what a rule does for several cards happens for all of them at the same moment, not for one after another. */
  together?: true;
  /** Effects: whether it can do anything to this card now, if that takes more than `deals` says (for a `may`). */
  reaches?(node: any, ref: Ref, f: Frame, s: BState, b: Battle): boolean;
  /** Effects: whether the player can do it now, all choices included. Left out: if there is something to choose for it, or something that it can deal with. */
  can?(node: any, f: Frame, s: BState, b: Battle): boolean;
  /** Conditions: whether it is true. */
  holds?(node: any, f: Frame, s: BState, b: Battle): boolean;
  /** Picks: every card or player it could mean. */
  refs?(node: any, f: Frame, s: BState, b: Battle): Ref[];
}

/** How blocks translate their parts. */
export interface Compiler {
  /**
   * One pick or a list of them. For those that are settled later: what the player does with the cards (choose them,
   * if left out), how many there are (one), and whether everybody sees those that chance finds.
   */
  pick(p: any, settled?: { how?: AskDef["how"]; count?: any; open?: boolean }): PickDef[];
  filter(f: any): Filter;
  amount(a: any): Amount;
  /** Numbers and how they are compared. */
  tests(numbers: any): Test[];
  condition(node: any): Compiled;
  /** Effects inside this one: their places in `Battle.effects`. */
  effects(list: any[]): number[];
  /** Effects that happen later, with targets of their own: their place in `Battle.scripts`. */
  script(list: any[]): number;
  /** The place of a phase in `Battle.phases`. */
  phase(name: string): number;
  /** A cost that is paid as the effect happens. */
  cost(written: any): Cost;
  /** The place of a card in `Battle.cards`. */
  card(name: string): number;
  /** What is different about a card, by its place in `Battle.changes`. */
  change(node: any): number;
  /** Whether everybody sees the cards in this zone. */
  isOpen(zone: string): boolean;
}

/** An effect as it happens. Its picks are settled before: an effect never asks. */
export interface Run {
  b: Battle;
  /** May be changed until the effect is over, like any `copy` of a state. */
  s: BState;
  f: Frame;
  node: any;
  /** The cards and players that this word or field means now. */
  at(field: string): Ref[];
  num(field: string): number;
  /** Something has happened to `who`: this sets abilities off. */
  emit(event: string, who: Ref, more?: { amount?: number; other?: Ref }): void;
  /**
   * These cards go to another zone at the same moment, and what sees them leave play is set off; `dies`: they are destroyed.
   * Gives them as they are there; null for a token, which is gone.
   */
  move(cards: Ref[], to: string, dies?: boolean): (Ref | null)[];
  /** Do these (places in `Battle.effects`) right after this effect. */
  next(effects: number[]): void;
  /** Puts this on the stack; its player is asked for the targets that it doesn't have yet. */
  stack(item: StackItem): void;
  /**
   * What the effect dealt with, which becomes `it`, and whether it happened: if left out, whether that is anything.
   * `now`: those cards as they are where they went.
   */
  done(it: Ref[] | number, happened?: boolean, now?: (Ref | null)[]): void;
}

/** What sentences call the player whose card it is, or who is asked, and the other one. */
export interface Voice { you: string; /** After a verb or "to". */ them: string; your: string; yours: string; opponent: string }

/** How effects are said. */
export interface Telling {
  /** "This" has just been said, so the first effect calls this card "it". */
  afterThis?: boolean;
  /** Another player does them from here on. */
  voice?: Voice;
  /** "This" is in this zone of the player, and that has not been said. */
  from?: string;
  /** "You may" has just been said. */
  may?: boolean;
}

/** How blocks say their parts. */
export interface Teller {
  rules: BattleRules;
  voice: Voice;
  /** "You may" stands before it. */
  may: boolean;
  /** Effects in order. */
  effects(list: any[], how?: Telling): string;
  /** Those within another effect: in brackets if they are several sentences, so that it is clear where they end. */
  inner(list: any[], how?: Telling): string;
  ability(a: any): string;
  /** `not`: that it isn't true. */
  condition(c: any, not?: boolean): string;
  /** `count`: how many of those that the player chooses. */
  pick(p: any, count?: any): string;
  /** "target figure you have"; `many`: "your figures", or after a number ("some") "figures you have". */
  filter(f: any, many?: boolean | "some"): string;
  cost(c: any): string;
  changes(c: any): string;
  /** A number; with a `noun`, that many of it: "a card", "2 cards". What is counted for it is said by `each`. */
  amount(a: any, noun?: string): string;
  /** " for each fighter you have" or ": 4 if you have 5 or less life, otherwise 2", if that is the amount; else "". */
  each(a: any): string;
  /** A zone after a preposition: "exile", "discard pile". */
  zone(name: string): string;
  /** A verb with its subject: "draw", or "they draw" if another player does it. */
  does(verb: string): string;
}

/** In the order of the spec's appendix. */
export const BLOCKS: Block[] = [...abilities, ...effects, ...events, ...changes, ...conditions, ...costs, ...picks];

export function blocksOf(group: Group): Block[] {
  return BLOCKS.filter((b) => b.group === group);
}

/** The block of this group that a node is written with: a word alone, or the object that holds it. */
export function blockOf(group: Group, node: any): Block {
  return blocksOf(group).find((b) => (typeof node === "string" ? b.word === node : !b.alone && Object.hasOwn(node, b.word)))!;
}
