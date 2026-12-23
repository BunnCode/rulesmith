import { joined } from "./blocks/words.js";
import { canDraw, cardsCanPay, keywordUse, verbUse } from "./defined.js";
import type { BattleRules } from "./format.js";
import { ANY, isPart, paidWith } from "./kinds.js";
import type { Fault } from "./never.js";
import { keysOf, obj } from "./raw.js";

/**
 * Settings and words of a game that change nothing: resources, phases and keywords that nothing uses. As in `never.ts`,
 * the check warns about them, and in doubt it says nothing.
 */
export function changesNothing(rules: BattleRules): Fault[] {
  const out: Fault[] = [], say = (path: Fault["path"], message: string) => out.push({ path, message });
  const { turn, setup, responses, resources, keywords = {} } = rules;
  if (setup.firstPlayerSkipsDraw && !turn.some(({ do: list = [] }) => canDraw(rules.verbs, list))) {
    say(["setup"], 'no phase lets anybody draw, so "firstPlayerSkipsDraw" changes nothing');
  }
  if (!responses && turn.some((phase) => phase.respond)) say(["turn"], 'nobody can answer in this game ("responses" is false), so "respond" changes nothing');
  if (resources.paying && !cardsCanPay(rules)) say(["resources"], 'no card pays for others ("whilePaying"), so "paying" changes nothing');
  const used = usesOf(rules);
  for (const [name, node] of Object.entries(keywords)) {
    if (!keysOf(node).length && !used.keywords.has(name)) say(["keywords", name], "no filter asks for this keyword, and it does nothing itself");
  }
  resourcesOf(rules, used, say);
  const { act, combat, respond, do: starts = [] } = turn[0] ?? {};
  const income = keysOf(resources.income);
  if (resources.emptyAt === "phaseEnds" && income.length > 0 && !income.some((kind) => used.asked.has(kind)) && !act && !combat && !(respond && responses) && !paysAlone(rules, starts)) {
    say(["resources", "income"], `resources vanish as a phase ends, and nobody can pay anything in "${turn[0].phase}", so this is gone before it can be used`);
  }
  return out;
}

/** What the rules name: the kinds that something gives, the words of costs, the kinds that conditions ask for, and the keywords that filters ask for. */
interface Uses { gives: Set<string>; costs: Set<string>; asked: Set<string>; keywords: Set<string> }

function usesOf(rules: BattleRules): Uses {
  const { kinds, income } = rules.resources, uses: Uses = { gives: new Set(keysOf(income)), costs: new Set(), asked: new Set(), keywords: new Set() };
  const cost = (written: unknown) => {
    for (const part of [written].flat()) for (const k of keysOf(part)) if (isPart(k, kinds) && obj(part)[k] > 0) uses.costs.add(k);
  };
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) return v.forEach(walk);
    for (const k of keysOf(v)) {
      const value = obj(v)[k], word = Object.hasOwn(rules.keywords ?? {}, k) ? rules.keywords![k] : Object.hasOwn(rules.verbs ?? {}, k) ? rules.verbs![k] : undefined;
      if (k === "gain") for (const kind of keysOf(value)) uses.gives.add(kind);
      if (k === "cost" || k === "pay" || k === "alsoPay" || word?.takes === "cost") cost(value);
      if (k === "you") for (const kind of keysOf(value)) uses.asked.add(kind);
      if (k === "keyword") for (const name of [value].flat()) uses.keywords.add(name);
      walk(value);
    }
  };
  const { cards, verbs, turn, combat, gameRules, loses } = rules;
  [cards, rules.keywords, verbs, turn, combat, gameRules, loses].forEach(walk);
  return uses;
}

function resourcesOf({ resources: { kinds } }: BattleRules, { gives, costs, asked }: Uses, say: (path: Fault["path"], message: string) => void): void {
  const words = [...costs].map((word) => paidWith(word, kinds)), named = new Set([...costs].filter((word) => word !== ANY).flatMap((word) => paidWith(word, kinds)));
  const missing = new Set(words.filter((of) => of.length === 1 && !gives.has(of[0])).map(([kind]) => kind));
  for (const kind of missing) say(["resources"], `nothing gives "${kind}", so what costs it can never be paid`);
  for (const of of words) {
    if (of.length < 2 || of.some((kind) => gives.has(kind) || missing.has(kind))) continue;
    say(["resources"], `nothing gives ${joined(of.map((kind) => `"${kind}"`), "or")}, so what costs one of them can never be paid`);
  }
  for (const kind of kinds) {
    if (named.has(kind) || asked.has(kind)) continue;
    if (!gives.has(kind)) say(["resources"], `nothing gives or costs "${kind}"`);
    else if (!costs.has(ANY)) say(["resources"], `nothing costs "${kind}"`);
  }
}

/** Whether somebody may have to pay in a phase in which nobody can act: for what happens as it starts, or for what that sets off. */
function paysAlone(rules: BattleRules, starts: any[]): boolean {
  const keywords = rules.keywords ?? {}, takers = Object.values(rules.cards).flatMap((card) => (card.keywords ?? []).map((use) => keywordUse(keywords, use).node));
  const alone = [...Object.values(rules.cards).flatMap((card) => card.abilities ?? []), ...Object.values(keywords), ...takers, ...rules.gameRules ?? []];
  const pays = (v: unknown): boolean => {
    if (Array.isArray(v)) return v.some(pays);
    const verb = v !== null && typeof v === "object" ? verbUse(rules.verbs, v) : undefined;
    return keysOf(v).some((k) => k === "pay" || pays(obj(v)[k])) || (!!verb && pays(verb.does));
  };
  return pays(starts) || alone.some((a) => (a.when || a.asSoonAs) && pays(a.do));
}
