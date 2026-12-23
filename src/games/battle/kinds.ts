import { keysOf, list, obj } from "./raw.js";

/**
 * How costs name what they are paid with: one kind of resource, `any` of them, or a choice such as
 * `sun/moon`. What a game gives (an income, a `gain`) is always of one kind.
 */

export const ANY = "any";

/** The kinds that this word of a cost can be paid with. */
export const paidWith = (word: string, kinds: string[]): string[] => (word === ANY ? kinds : word.split("/"));

/** Whether a cost can say this in a game with these kinds. */
export function isPart(word: string, kinds: string[]): boolean {
  const parts = word.split("/");
  return kinds.includes(word) || word === ANY || (parts.length > 1 && new Set(parts).size === parts.length && parts.every((part) => kinds.includes(part)));
}

/**
 * The words that costs of this game are written with: its kinds, and if there are several, `any` and every choice of
 * two. Longer choices, and those in another order, are among them if the rules use them.
 */
export function partsFor(kinds: string[], rules: unknown): string[] {
  const out = new Set(kinds);
  if (kinds.length > 1) {
    out.add(ANY);
    kinds.forEach((one, i) => { for (const other of kinds.slice(i + 1)) out.add(`${one}/${other}`); });
  }
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) return v.forEach(walk);
    for (const k of keysOf(v)) {
      if ((k === ANY || k.includes("/")) && isPart(k, kinds)) out.add(k);
      walk(obj(v)[k]);
    }
  };
  const { cards, keywords, verbs, turn, gameRules } = obj(rules);
  if (kinds.length) [cards, keywords, verbs, list(turn), list(gameRules)].forEach(walk);
  return [...out];
}

// ---------------------------------------------------------------------------------------------
// Costs as they are paid

/** A part of a cost: `n` in all of these kinds (their places in the game's list). `word` is how costs write it, with the kinds in the game's order. */
export interface Need { word: string; of: number[]; n: number }

export function needOf(word: string, n: number, kinds: string[]): Need {
  const of = paidWith(word, kinds).map((kind) => kinds.indexOf(kind)).sort((x, y) => x - y);
  return { word: word === ANY && of.length > 1 ? ANY : of.map((k) => kinds[k]).join("/"), of, n };
}

/** The parts of several costs together, in the order in which they are paid: those of one kind, then choices, then `any`. None goes below 0. */
export function needsOf(parts: Need[]): Need[] {
  const words = new Map<string, Need>();
  for (const { word, of, n } of parts) words.set(word, { word, of, n: (words.get(word)?.n ?? 0) + n });
  const place = ({ word, of }: Need) => (word === ANY ? Infinity : of.length);
  return [...words.values()].filter(({ n }) => n > 0).sort((x, y) => (place(x) === place(y) ? x.of[0] - y.of[0] || 0 : place(x) - place(y)));
}

/** Fewer groups than this are looked at: a cost with many choices has very many. */
const MANY = 256;

/**
 * The groups of kinds that some parts of a cost need to themselves: whoever can pay has as much in each group as the
 * parts need that only it can pay. `all`: whether these are all such groups. For what gives one at a time, that is then enough.
 * `plain`: each part is of one kind.
 */
export interface Groups { sets: { kinds: number[]; n: number }[]; all: boolean; plain: boolean }

export function groupsOf(needs: Need[]): Groups {
  const sets = new Map<string, number[]>();
  for (const { of } of needs) {
    for (const kinds of [[], ...sets.values()]) {
      if (sets.size >= MANY) break;
      const both = [...new Set([...kinds, ...of])].sort((x, y) => x - y);
      sets.set(both.join(), both);
    }
  }
  return {
    sets: [...sets.values()].map((kinds) => ({ kinds, n: needs.reduce((sum, { of, n }) => (of.every((k) => kinds.includes(k)) ? sum + n : sum), 0) })),
    all: sets.size < MANY,
    plain: needs.every(({ of }) => of.length === 1),
  };
}
