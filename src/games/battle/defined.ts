import type { BattleRules, WordDef } from "./format.js";
import { keysOf, list, obj } from "./raw.js";

/**
 * The game's own words that take something: `{ "peek": 2 }`, `{ "extra": { "coin": 1 } }`. Their definition
 * says what they take, and has `$number`, `$cost` and the like where it belongs.
 */

export const TAKES = ["cost", "effects", "number", "player"] as const;
export type Taken = (typeof TAKES)[number];
type Given = Partial<Record<Taken, unknown>>;

/** Any of what a word could take, to check its definition with. */
export const SAMPLE: Record<Taken, unknown> = { cost: {}, effects: [], number: 1, player: "you" };

/** Such things that nothing else looks like: `{}` could also be a filter. */
export const DISTINCT: Record<Taken, unknown> = { ...SAMPLE, cost: { tap: "this" }, effects: [{ draw: 1 }] };

/** What `$cost` and the like stand for, if this text is one of them. */
export const takenBy = (v: unknown): Taken | undefined => TAKES.find((what) => v === `$${what}`);

/** A definition with what its word was given in the places that refer to it. The parts of a cost go into the list in which it stands. */
export function filled(v: unknown, given: Given): any {
  const what = takenBy(v);
  if (what) return Object.hasOwn(given, what) ? given[what] : v;
  if (Array.isArray(v)) return v.flatMap((item) => (item === "$cost" ? filled(item, given) : [filled(item, given)]));
  if (v === null || typeof v !== "object") return v;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, filled(x, given)]));
}

/** A keyword as a card has it. */
export interface KeywordUse {
  name: string;
  /** What it was given, if it takes something. */
  value?: unknown;
  /** What it stands for: an ability, or an extra cost. */
  node: any;
}

export function keywordUse(keywords: Record<string, WordDef> | undefined, use: string | object): KeywordUse {
  const name = typeof use === "string" ? use : Object.keys(use).find((k) => k !== "note")!;
  const { takes, ...node } = keywords![name], value = typeof use === "string" ? undefined : (use as Record<string, unknown>)[name];
  return { name, ...(value !== undefined && { value }), node: takes ? filled(node, { [takes]: value }) : node };
}

/** The verb of the game that this effect is written with, and the effects that it stands for; undefined if it is a block. */
export function verbUse(verbs: Record<string, WordDef> | undefined, effect: any): { name: string; value: unknown; does: any[] } | undefined {
  const name = verbs && Object.keys(obj(effect)).find((k) => k !== "note" && Object.hasOwn(verbs, k));
  if (!name) return undefined;
  const { takes, alsoTakes, do: does } = verbs[name], value = effect[name];
  return { name, value, does: filled(does, { ...(takes && { [takes]: value }), ...(alsoTakes && { [alsoTakes]: effect.do }) }) };
}

/** Effects with what they stand for in place of each verb of the game. `path`: where each is written. */
export function plainEffects(verbs: Record<string, WordDef> | undefined, list: any[]): { node: any; at: number }[] {
  return list.flatMap((node, at) => {
    const verb = verbUse(verbs, node);
    return verb ? plainEffects(verbs, verb.does).map((e) => ({ node: e.node, at })) : [{ node, at }];
  });
}

/** Whether any of these effects draws, or could: one inside another, too. */
export const canDraw = (verbs: Record<string, WordDef> | undefined, effects: any[]): boolean =>
  plainEffects(verbs, effects).some(({ node }) => Object.hasOwn(node, "draw") || [...["may", "then", "else"].map((k) => node[k]), ...Object.values(obj(node.chooseOne))].some((inner) => canDraw(verbs, list(inner))));

/** Whether this card can be tapped to pay for others, by its own text or a keyword of its own. */
export const paysForOthers = ({ keywords }: BattleRules, card: BattleRules["cards"][string]): boolean =>
  [...card.abilities ?? [], ...(card.keywords ?? []).map((use) => keywordUse(keywords, use).node)].some((a) => a.whilePaying);

/** Whether any card can, also if it only gets the keyword for that. */
export function cardsCanPay(rules: BattleRules): boolean {
  const { cards, keywords = {}, verbs = {}, turn, gameRules } = rules;
  const given = (v: unknown): boolean => (Array.isArray(v) ? v.some(given)
    : keysOf(v).some((k) => (k === "keywords" ? list(obj(v)[k]).some((name) => typeof name === "string" && !!keywords[name]?.whilePaying) : given(obj(v)[k]))));
  return Object.values(cards).some((card) => paysForOthers(rules, card)) || given([Object.values(cards), Object.values(keywords), Object.values(verbs), turn, gameRules]);
}

/** These effects without those that draw; the same list if none does, and none is looked for inside others. A verb of the game that draws among other things becomes what else it stands for. */
export function withoutDraws(verbs: Record<string, WordDef> | undefined, list: any[]): any[] {
  const isDraw = (node: any) => Object.hasOwn(node, "draw"), does = list.map((node) => plainEffects(verbs, [node]).map((e) => e.node));
  return does.some((nodes) => nodes.some(isDraw)) ? does.flatMap((nodes, i) => (nodes.some(isDraw) ? nodes.filter((node) => !isDraw(node)) : [list[i]])) : list;
}
