import { blocksOf, type Block, type Group, type Teller } from "./blocks/block.js";
import { article, compared, joined, numeral, said } from "./blocks/words.js";
import type { BattleRules, CardRules } from "./format.js";

/**
 * Cards as sentences. This is how a designer who doesn't program sees whether a card does what they
 * meant, so a field that changes what a card does must never be missing from them.
 */

const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const sentence = (s: string): string => (/[.!?]$/.test(s) ? capital(s) : `${capital(s)}.`);

/** The block of this group that a node is written with: a word alone, or the object that holds it. */
function blockOf(group: Group, node: any): Block {
  return blocksOf(group).find((b) => (typeof node === "string" ? b.word === node : !b.alone && Object.hasOwn(node, b.word)))!;
}

/** Costs and changes are objects whose every key is said by a block: its own, or the game's words' block. */
function partsOf(group: Group, node: any, t: Teller): { own: string[]; fixed: string[] } {
  const blocks = blocksOf(group), own = blocks.find((b) => b.own)!;
  const out = { own: [] as string[], fixed: [] as string[] };
  for (const key of said(node)) {
    const block = blocks.find((b) => b !== own && b.word === key);
    const text = (block ?? own).say({ [key]: node[key] }, t);
    if (text) out[block ? "fixed" : "own"].push(text);
  }
  return out;
}

/** "target other ready fighter you have with 2 or less power"; `many`: "your other ready fighters …". */
function filterWords(f: any, many: boolean): string {
  const before: string[] = [], after: string[] = [];
  let type = "card", here = "";
  for (const key of said(f)) {
    const value = f[key];
    if (key === "of") continue;
    else if (key === "type") type = value;
    else if (key === "other") { if (value) before[0] = "other"; }
    else if (key === "ready") before[1] = value ? "ready" : "tapped";
    else if (key === "attacking") before[2] = value ? "attacking" : "non-attacking";
    else if (key === "here") here = `that ${many ? "have" : "has"} been in play ${value}`;
    else if (key === "damage") after.push(compared(value, "damage", "its "));
    else after.push(compared(value, key, "its "));                                  // a number of the game
  }
  const whose = !f.of ? "" : many ? (f.of === "you" ? "your" : "the opponent's") : f.of === "you" ? "you have" : "the opponent has";
  return [
    many ? whose : "", ...before, many ? `${type}s` : type, many ? "" : whose,
    after.length ? `with ${after.join(" and ")}` : "", here,
  ].filter(Boolean).join(" ");
}

/** `names`: what the picks "this" and "it" are called here. */
function teller(rules: BattleRules, names: Record<string, string> = {}): Teller {
  const t: Teller = {
    rules,
    effects: (list, afterThis) => list.map((effect, i) => {
      // Straight after "this" it is "it". "it" itself would then mean something else, so it is spelt out.
      const by = i === 0 && afterThis ? teller(rules, { this: "it", it: "what was last dealt with" }) : teller(rules);
      return blockOf("effect", effect).say(effect, by);
    }).join(", then ") || "nothing happens",
    ability: (a) => blockOf("ability", a).say(a, t),
    condition: (c) => blockOf("condition", c).say(c, t),
    pick: (p) => (typeof p === "string" && names[p]) || blockOf("pick", p).say(p, t),
    filter: (f, many = false) => filterWords(f, many),
    cost: (c) => {
      const { own, fixed } = partsOf("cost", c, t);
      return [own.join(" + "), ...fixed].filter(Boolean).join(" and ");
    },
    changes: (c) => {
      const { own, fixed } = partsOf("change", c, t);
      return joined([...own, ...fixed]);
    },
    amount: (a, noun) => (!noun ? numeral(a) : a === 1 ? article(noun) : `${numeral(a)} ${noun}s`),
    does: (verb) => verb,
  };
  return t;
}

/** "2/1" for the usual pair with the attack first; otherwise each number by its name. */
function numbersOf(rules: BattleRules, card: CardRules): string {
  const stats = rules.types[card.type].stats ?? [], has = stats.filter((n) => card[n] !== undefined);
  if (stats.length === 2 && has.length === 2 && stats[0] === rules.combat.damage.power) return `${card[stats[0]]}/${card[stats[1]]}`;
  return has.map((n) => `${n} ${card[n]}`).join(", ");
}

/** A card of the ruleset in English. */
export function readCard(rules: BattleRules, name: string): string {
  const card = rules.cards[name], t = teller(rules);
  const head = [
    capital(card.type) + (card.token ? " token" : ""),
    card.cost && `cost ${t.cost(card.cost) || "nothing"}`,
    numbersOf(rules, card),
  ].filter(Boolean).join(", ");
  return [
    `${name}.`,
    sentence(head),
    ...(card.keywords ?? []).map((k) => sentence(`${capital(k)} (${t.ability(rules.keywords![k])})`)),
    ...(card.abilities ?? []).map((a) => sentence(t.ability(a))),
    ...(card.do?.length ? [sentence(t.effects(card.do))] : []),
    ...(card.simplified ? [sentence(`Simplified: ${card.simplified}`)] : []),
  ].join(" ");
}
