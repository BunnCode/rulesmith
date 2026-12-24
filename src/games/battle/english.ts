import { z } from "zod";
import { BLOCKS, blockOf, blocksOf, type Block, type Group, type Teller, type Telling, type Voice } from "./blocks/block.js";
import { isMany, THEM } from "./blocks/changes.js";
import { YOU } from "./blocks/effects.js";
import { EXAMPLE_RULES, exampleGame, type Example } from "./blocks/example.js";
import { article, compared, joined, numeral, plural, said } from "./blocks/words.js";
import { keywordUse, verbUse } from "./defined.js";
import { layOut } from "./files.js";
import { statsOf, typesOf } from "./fits.js";
import { ANY } from "./kinds.js";
import { wordsOf, type BattleRules, type CardRules, type Words } from "./format.js";
import { BUILT_IN } from "./zones.js";

/**
 * Cards as sentences. This is how a designer who doesn't program sees whether a card does what they
 * meant, so a field that changes what a card does must never be missing from them.
 */

const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const sentence = (s: string): string => (/[.!?]$/.test(s) ? capital(s) : `${capital(s)}.`);

/** Costs and changes are objects whose every key is said by a block: its own, or the game's words' block. Numbers in a list of them add up. */
function partsOf(group: Group, node: any, t: Teller): { own: string[]; fixed: string[] } {
  const blocks = blocksOf(group), own = blocks.find((b) => b.own)!;
  const out = { own: [] as string[], fixed: [] as string[] }, all: [key: string, value: any][] = [];
  for (const part of [node].flat()) for (const key of said(part)) {
    const same = all.find(([k, value]) => k === key && typeof value === "number");
    if (same) same[1] += part[key];
    else all.push([key, part[key]]);
  }
  for (const [key, value] of all) {
    const block = blocks.find((b) => b !== own && b.word === key);
    const text = (block ?? own).say({ [key]: value }, t);
    if (text) out[block ? "fixed" : "own"].push(text);
  }
  return out;
}

const oneOf = (words: string | string[]): string => joined([words].flat(), "or");

/** What sentences call a zone: "exile", "discard pile". */
function zoneWords(rules: BattleRules, zone: string): string {
  const { label, said: usual } = BUILT_IN[zone] ?? { label: zone };
  return rules.zones?.[zone]?.label.toLowerCase() ?? usual ?? label.toLowerCase();
}

/** Where cards are: "in exile", "being played". `whose`: "your" or "a" hand. */
function placeWords(rules: BattleRules, zones: string | string[], whose = "a"): string {
  return joined([zones].flat().map((zone) => {
    if (zone === "in play") return "in play";
    if (zone === "any") return "anywhere in sight";
    if (zone === "stack") return "being played";
    if (zone === "combat") return "defending";
    if (zone === "table") return "on the table";
    return `in ${zone === "hand" || zone === "discard" ? `${whose} ` : ""}${zoneWords(rules, zone)}`;
  }), "or");
}

/** What a filter within another says of a card: "is a fighter", "has swift". */
function saysOf(rules: BattleRules, f: any, many: boolean, voice: Voice): string {
  const keys = said(f), is = many ? "are" : "is", value = f[keys[0]];
  if (keys.length === 1) {
    if (keys[0] === "keyword") return `${many ? "have" : "has"} ${oneOf(value)}`;
    if (keys[0] === "zone") return `${is} ${placeWords(rules, value)}`;
    if (keys[0] === "of") return `${is} ${value === "you" ? voice.yours : `${voice.opponent}'s`}`;
    if (keys[0] === "ready") return `${is} ${value ? "ready" : "tapped"}`;
    if (keys[0] === "attacking" || keys[0] === "defending") return `${is} ${value ? "" : "not "}${keys[0]}`;
    if (keys[0] === "defended") return `${is} ${value ? "" : "un"}defended`;
    if (keys[0] === "here") return `${many ? "have" : "has"} been in play ${value}`;
  }
  const cards = filterWords(rules, f, many && "some", voice);
  return `${is} ${many ? cards : article(cards)}`;
}

/** "target other ready fighter you have with 2 or less power"; `many`: "your other ready fighters …", or after a number "other ready fighters you have …". */
function filterWords(rules: BattleRules, f: any, many: boolean | "some", voice: Voice): string {
  const theirs = f.of === "you" ? voice.your : `${voice.opponent}'s`, before: string[] = [], after: string[] = [], last: string[] = [];
  let types = ["card"], named = "", place = "", whose = !f.of ? "" : many === true ? theirs : f.of === "you" ? `${voice.you} have` : `${voice.opponent} has`;
  const counted = (cards: any) => filterWords(rules, cards, true, voice);
  for (const key of said(f)) {
    const value = f[key];
    if (key === "of") continue;
    else if (key === "type") types = [value].flat();
    else if (key === "other") { if (value) before[0] = "other"; }
    else if (key === "ready") before[1] = value ? "ready" : "tapped";
    else if (key === "defended") before[2] = value ? "defended" : "undefended";
    else if (key === "attacking") before[3] = value ? "attacking" : "non-attacking";
    else if (key === "defending") before[4] = value ? "defending" : "non-defending";
    else if (key === "tag") before[5] = oneOf(value);
    else if (key === "name") named = `named ${oneOf(value)}`;
    else if (key === "here") last.unshift(`that ${many ? "have" : "has"} been in play ${value}`);
    else if (key === "keyword") after.push(oneOf(value));
    else if (key === "zone") {
      place = placeWords(rules, value, f.of ? theirs : "a");
      if ([value].flat().every((zone) => zone === "hand" || zone === "discard")) whose = "";      // that says it already
    } else if (key === "not") {
      if (said(value).join() === "keyword") last.push(`without ${oneOf(value.keyword)}`);
      else last.push(`that ${saysOf(rules, value, !!many, voice).replace(/^(is|are) /, "$1 not ").replace(/^(has|have) /, many ? "don't have " : "doesn't have ")}`);
    } else if (key === "anyOf") last.push(`that ${joined(value.map((one: any) => saysOf(rules, one, !!many, voice)), "or")}`);
    else after.push(compared(value, key, counted, "its "));                         // "damage", "cost" or a number of the game
  }
  return [
    many === true ? whose : "", ...before, oneOf(many ? types.map((type) => plural(type)) : types), named, many === true ? "" : whose, place,
    after.length ? `with ${after.join(" and ")}` : "", ...last,
  ].filter(Boolean).join(" ");
}

/** What stands after a word of the game that takes something: "peek 2". Effects are said by what the word stands for. */
const givenText = (takes: string | undefined, value: any, t: Teller): string =>
  (takes === "cost" ? ` ${t.cost(value) || "nothing"}` : takes === "number" ? ` ${value}` : takes === "player" ? ` ${t.pick(value)}` : "");

/** Whether "it" may mean several cards after this effect. `before`: whether it did for the effect itself. */
function dealsWithMany(node: any, before: boolean): boolean {
  const deals = BLOCKS.find((b) => b.group === "effect" && Object.hasOwn(node, b.word))?.deals;
  if (deals === "same") return before;
  if (deals === "new") return (node.count ?? 1) !== 1;
  if (deals === "hand") return node.discard !== 1;
  if (typeof deals !== "object") return false;
  const pick = node[deals.field];
  return pick === "it" ? before : isMany(pick, node.count) || (pick?.top ?? 1) !== 1;
}

/** `names`: what the picks "this" and "it" are called here. */
function teller(rules: BattleRules, names: Record<string, string> = {}, voice = YOU, may = false): Teller {
  /** One effect, and whether it is a sentence of its own. */
  const effect = (node: any, by: Teller): [text: string, alone: boolean] => {
    const verb = verbUse(rules.verbs, node);
    if (verb) return [`${by.does(verb.name)}${givenText(rules.verbs![verb.name].takes, verb.value, by)} (${teller(rules, {}, by.voice).effects(verb.does)})`, true];
    const block = blockOf("effect", node), either = Object.values(node).some((v) => v !== null && typeof v === "object" && Object.hasOwn(v, "if"));
    return [block.say(node, by), either || !!block.sentence?.(node)];
  };
  const t: Teller = {
    rules, voice, may,
    effects: (list, { afterThis, from, voice: other = voice, may: asked = false }: Telling = {}) => list.reduce(([text, wasAlone, several], node, i) => {
      // Straight after "this" it is "it". "it" itself would then mean something else, so it is spelt out.
      const called: Record<string, string> = i === 0 && afterThis ? { this: "it", it: "what was last dealt with" } : i === 0 && from ? { this: `this from your ${zoneWords(rules, from)}` } : several ? { it: THEM } : {};
      const [next, alone] = effect(node, teller(rules, called, other, asked));
      return [i === 0 ? next : alone || wasAlone ? `${text}. ${capital(next)}` : `${text}, then ${next}`, alone, dealsWithMany(node, several)];
    }, ["", false, names.it === THEM] as [string, boolean, boolean])[0] || "nothing happens",
    inner: (list, how) => {
      const text = t.effects(list, how);
      return text.includes(". ") ? `(${text})` : text;
    },
    ability: (a) => blockOf(Object.hasOwn(a, "alsoPay") ? "play" : "ability", a).say(a, t),
    condition: (c, not = false) => blockOf("condition", c).say(c, t, not),
    pick: (p, count) => {
      if (Array.isArray(p)) return joined(p.map((one) => t.pick(one, count)));
      return (typeof p === "string" && names[p]) || blockOf("pick", p).say(typeof p === "object" && count !== undefined ? { ...p, count } : p, t);
    },
    filter: (f, many = false) => filterWords(rules, f, many, voice),
    cost: (c) => {
      const { own, fixed } = partsOf("cost", c, t), any = [c].flat().find((part) => Object.hasOwn(part, ANY));
      if (any && own.length === 1 && rules.resources.kinds.length > 1) own[0] = own[0].slice(0, -ANY.length - 1);     // "2" says as much as "2 any"
      return joined([own.join(" + "), ...fixed].filter(Boolean));
    },
    changes: (c) => {
      const { own, fixed } = partsOf("change", c, t);
      return joined([...own, ...fixed]);
    },
    amount: (a, noun) => {
      const most = (n: number) => `${numeral(n)}${noun ? ` ${noun}${n === 1 ? "" : "s"}` : ""}`;
      if (a.upTo !== undefined) return `up to ${most(a.upTo)}`;
      if (a.downTo !== undefined) return `down to ${most(a.downTo)}`;
      if (a.if) return noun ? plural(noun) : "";
      if (a.count) return noun ? article(noun) : "1";                               // and `each` says what for
      return noun && a === 1 ? article(noun) : most(a);
    },
    each: (a) => {
      const one = (n: any) => `${t.amount(n)}${t.each(n)}`;
      return a?.count === "it" ? " for each of them" : a?.count ? ` for each ${t.filter(a.count)}` : a?.if ? `: ${one(a.then)} if ${t.condition(a.if)}, otherwise ${one(a.else)}` : "";
    },
    zone: (name) => zoneWords(rules, name),
    does: (verb) => (voice === YOU || may ? verb : `${voice.you} ${verb}`),
  };
  return t;
}

/** What these effects do, in order: "deal 1 damage to any target". */
export const effectsText = (rules: BattleRules, list: any[]): string => teller(rules).effects(list);

/** Cards like these: "other ready fighters with 2 or less power". */
export const cardsText = (rules: BattleRules, filter: Record<string, any>): string => teller(rules).filter(filter, true);

/** What a card costs, in words; "" if nothing. */
export const costText = (rules: BattleRules, cost: NonNullable<CardRules["cost"]>): string => teller(rules).cost(cost);

/** "2/1" for the usual pair with the attack first; otherwise each number by its name. */
export function numbersText(rules: BattleRules, card: CardRules): string {
  const stats = statsOf(rules, card), has = stats.filter((n) => card[n] !== undefined);
  if (stats.length === 2 && has.length === 2 && stats[0] === rules.combat?.damage.power) return `${card[stats[0]]}/${card[stats[1]]}`;
  return has.map((n) => `${n} ${card[n]}`).join(", ");
}

/** What a card's keywords and abilities say, without its name, type, cost and numbers. */
export function cardText(rules: BattleRules, name: string): string {
  const card = rules.cards[name], t = teller(rules);
  return [
    ...(card.keywords ?? []).map((k) => {
      const { name: word, value, node } = keywordUse(rules.keywords, k);
      const text = `${capital(word)}${givenText(rules.keywords![word].takes, value, t)}`;
      return sentence(said(node).length ? `${text} (${t.ability(node)})` : text);        // some are nothing but a word
    }),
    ...(card.abilities ?? []).map((a) => sentence(t.ability(a))),
    ...(card.do?.length ? [sentence(t.effects(card.do))] : []),
    ...(card.simplified ? [sentence(`Simplified: ${card.simplified}`)] : []),
  ].join(" ");
}

/** A card of the ruleset in English. */
export function readCard(rules: BattleRules, name: string): string {
  const card = rules.cards[name], t = teller(rules);
  const head = [
    capital(joined(typesOf(card))) + (card.token ? " token" : "") + (card.tag?.length ? ` (${card.tag.join(", ")})` : ""),
    card.cost && `cost ${t.cost(card.cost) || "nothing"}`,
    numbersText(rules, card),
  ].filter(Boolean).join(", ");
  return [
    `${name}.`,
    sentence(head),
    cardText(rules, name),
  ].filter(Boolean).join(" ");
}

// ---------------------------------------------------------------------------------------------
// The help page

/** The groups in the order of the page, and where their blocks stand. */
const GROUPS: [group: Group, title: string, where: string][] = [
  ["ability", "Abilities", "What a card can do, beside being played: in the `abilities` of a card, and in `keywords`. The `gameRules` use `when` and `asSoonAs`."],
  ["play", "Playing a card", "What changes how a card is played: in `keywords`, instead of an ability."],
  ["effect", "Effects", "What happens: in every `do`, one after another."],
  ["event", "Events", "What can set an ability off: after `when`. A condition can ask for it, too: after `happened`."],
  ["change", "Changes", "How a card is different: in `give`. Several can stand side by side."],
  ["condition", "Conditions", "What can be true or not: after `while` and `if`, and in `loses`."],
  ["cost", "Costs", "What has to be paid: in the `cost` of a card, and after `pay`. All parts that stand side by side are paid."],
  ["pick", "Picks", "Who or what is meant: after `to`, `destroy`, `move`, `ready`, `tap`, `cancel` and `controllerOf`. A list means all of them."],
];

const INTRO = `# The building blocks of a card battle

*This page is made from the tool itself: \`npm run blocks\` writes it, so changes made by hand are lost.*

Cards, keywords and the rules of a game are written with the words on this page. Below each word is what it means, what can stand beside it, and a card that uses it, with the sentence that the tool reads from that card. Every example is also a test, so it works as shown.

The examples belong to a small game of their own. A **figure** has power and health, stays on the table and can attack. An **order** happens once and is gone. Both are paid for with **coins**, and an order in your hand can defend. Figures in the examples are called Scout, Boulder and Helper. The game has one more zone, **exile**, whose cards everybody sees. If a figure is **tireless**, it becomes ready again the first time it attacks each turn. A card with **extra** can be played for more.

## Words of your own

A game can define words of its own: \`keywords\` for what cards have, and \`verbs\` for effects that several cards share. A word can take something, which \`takes\` names: a \`"number"\`, a \`"cost"\`, a \`"player"\` or \`"effects"\`. In its definition \`$number\`, \`$cost\`, \`$player\` or \`$effects\` stands for that. A verb with \`"alsoTakes": "effects"\` gets those that stand in a \`do\` beside it.

\`\`\`json
{
  "keywords": {
    "extra": { "takes": "cost", "alsoPay": "$cost", "optional": true }
  },
  "verbs": {
    "peek": { "takes": "number", "do": [{ "look": "$number", "of": "deck", "put": "any to the bottom" }] }
  }
}
\`\`\`

A card uses them like this: \`"keywords": [{ "extra": { "coin": 1 } }]\`, \`"do": [{ "peek": 2 }]\`. A verb that takes nothing is written \`{ "shine": true }\`.`;

const json = (value: unknown, path = "") => `\`\`\`json\n${layOut(path, value)}\`\`\``;

/** What can stand beside a block's word: "- `until` (can be left out; `"endOfTurn"`): when it is over". */
function fieldLine([name, field]: [string, z.ZodType]): string {
  const inner = field instanceof z.ZodOptional ? field.unwrap() : field;
  const notes = [
    field instanceof z.ZodOptional && "can be left out",
    inner instanceof z.ZodEnum && inner.options.map((o) => `\`"${o}"\``).join(" or "),
  ].filter(Boolean).join("; ");
  return `- \`${name}\`${notes && ` (${notes})`}: ${field.description}`;
}

function exampleText(e: Example): string {
  return [
    json({ ...e.cards, Example: e.card }, "cards/example.json"),
    ...(e.rules ? [`This example changes the rules${e.soThat ? `, so that ${e.soThat}` : ""}:\n\n${json(e.rules)}`] : []),
    `> ${readCard(exampleGame(e).rules, "Example")}`,
  ].join("\n\n");
}

function blockText(b: Block, w: Words): string {
  const fields = Object.entries(b.fields?.(w) ?? {}), several = BLOCKS.some((other) => other !== b && other.word === b.word);
  return [
    `### ${b.own ? b.word : `\`${b.word}\``}${several ? `, as ${article(b.group)}` : ""}`,
    `${b.text}.`,
    ...(fields.length ? [`Beside it:\n\n${fields.map(fieldLine).join("\n")}`] : []),
    ...b.examples.map(exampleText),
  ].join("\n\n");
}

/** `docs/battle-blocks.md`: every block with its examples, for people who design games. */
export function blocksPage(): string {
  const words = wordsOf(EXAMPLE_RULES);
  const groups = GROUPS.map(([group, title, where]) => [`## ${title}`, where, ...blocksOf(group).map((b) => blockText(b, words))].join("\n\n"));
  return `${[INTRO, ...groups].join("\n\n")}\n`;
}
