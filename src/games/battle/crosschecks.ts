import { blocksOf } from "./blocks/block.js";
import { isMany } from "./blocks/changes.js";
import { isCardEvent } from "./blocks/events.js";
import { joined } from "./blocks/words.js";
import { filled, plainEffects, SAMPLE, verbUse } from "./defined.js";
import { misplacedFilters } from "./filters.js";
import type { Words } from "./format.js";
import type { Mistake, Path } from "./mistakes.js";
import { isReserved, keysOf, list, obj, texts } from "./raw.js";
import { IN_PLAY } from "./zones.js";

/** Checks of a whole ruleset, after each part of it was checked on its own (`format.ts`): words that clash, and what can't stand where it stands. */

/** A number that only this type has, as `Mistake.unknown` calls it. */
export const numberOf = (type: string): string => `number of ${type}`;

/** Everything wrong that no single field can see. `fixed`: the fields of a card beside the numbers of its type. */
export function crossChecks(raw: unknown, w: Words, found: Mistake[], fixed: string[]): Mistake[] {
  const r = obj(raw), out: Mistake[] = [];
  for (const [section, what, all] of [["cards", "card", w.cards], ["decks", "deck", w.decks], ["zones", "zone", w.zones], ["keywords", "keyword", Object.keys(w.keywords)], ["verbs", "verb", Object.keys(w.verbs)]] as const) {
    for (const name of all) {
      const path = [section, name];
      if (name === "") out.push({ path, message: `a ${what}'s name can't be empty` });
      else if (name !== name.trim()) out.push({ path, message: `a ${what}'s name can't start or end with a space, as "${name}" does` });
      else if (/[#>[\]]/.test(name)) out.push({ path, message: `a ${what}'s name can't contain #, >, [ or ]` });
      // Moves are found by their texts: "choose P2", "play X > P2 Y" and "use X (2)" must mean one thing each.
      else if (what === "card" && /^P[12]( |$)/.test(name)) {
        out.push({ path, message: "a card's name can't be P1 or P2, or start with one of them: that is what moves call the players" });
      } else if (what === "card" && / \(\d+\)$/.test(name)) {
        out.push({ path, message: "a card's name can't end with a number in brackets: that is how moves count abilities" });
      } else if (what === "keyword" && name.startsWith("from ")) {
        out.push({ path, message: 'a keyword\'s name can\'t start with "from": that is how moves say where a card is' });
      }
    }
  }
  // "__proto__" is no ordinary name in JavaScript: what goes by it is skipped unchecked, or not found.
  const reserved = (path: (string | number)[], what: string, name = "__proto__") => out.push({ path, message: `a ${what}'s name can't be "${name}"` });
  for (const name of texts(obj(r.resources).kinds)) if (isReserved(name)) reserved(["resources"], "resource", name);
  for (const type of w.types) for (const name of texts(obj(r.types[type]).stats)) if (isReserved(name)) reserved(["types", type], "number", name);
  for (const name of w.cards) if (name === "__proto__") reserved(["cards", name], "card");
  for (const name of w.decks) if (name === "__proto__") reserved(["decks", name], "deck");
  for (const name of w.zones) {
    if (name === "__proto__") reserved(["zones", name], "zone");
    if (w.kinds.includes(name)) out.push({ path: ["zones", name], message: `"${name}" is a resource already, so it can't name a zone` });
  }
  if (w.kinds.some((name) => name.includes("/"))) {
    out.push({ path: ["resources"], message: 'a resource\'s name can\'t contain "/": that is how a cost writes a choice, such as "sun/moon"' });
  }
  for (const name of w.cards) {
    const card = obj(r.cards[name]);
    const types = texts([card.type].flat()), twice = list(card.type).find((type, i, all) => typeof type === "string" && all.indexOf(type) < i);
    if (twice !== undefined) out.push({ path: ["cards", name, "type"], message: `"${twice}" is here twice` });
    if (!types.length || !types.every((type) => w.types.includes(type))) continue;
    const stats = types.flatMap((type) => list(obj(r.types[type]).stats)), called = joined(types.map((type) => `"${type}"`));
    for (const n of w.numbers) {
      if (Object.hasOwn(card, n) && !stats.includes(n) && !fixed.includes(n)) {
        out.push({
          path: ["cards", name, n], word: true, from: "types", unknown: { noun: numberOf(types[0]), name: n },
          message: types.length > 1 ? `types ${called} have no number "${n}"` : `type ${called} has no number "${n}"`,
        });
      }
    }
  }
  if (!found.some((m) => m.path[0] === "turn" || m.meant === "turn")) {
    const phases = list(r.turn).map(obj);
    if (!phases.some((p) => p.act)) out.push({ path: ["turn"], message: 'no phase has "act": true, so nobody could ever do anything' });
    if (obj(r.combat).attackers === "together") {
      if (!phases.some((p) => p.combat === true)) out.push({ path: ["combat"], message: 'attackers "together" needs a phase with "combat": true' });
    } else if (r.combat !== undefined && !phases.some((p) => p.combat)) out.push({ path: ["combat"], message: 'no phase has "combat": "any time", so nobody could ever attack' });
  }
  if (!found.some((m) => m.path[0] === "combat")) out.push(...clashingStyles(obj(r.combat)));
  for (const name of w.phases) {
    const n = list(r.turn).filter((p) => obj(p).phase === name).length;
    if (n > 1) out.push({ path: ["turn"], message: `${n} phases are called "${name}"; moves and scenarios go by the name, so each needs its own` });
  }
  // A number's name means this card's number. The rules of the game stand on no card.
  const onNoCard = (condition: unknown, path: Path): void => {
    const { you, not, allOf } = obj(condition);
    for (const what of keysOf(you)) {
      const names = [you[what], ...Object.values(obj(you[what]))].filter((v) => w.numbers.includes(v));
      for (const name of new Set(names)) out.push({ path: [...path, "you", what], message: `there is no card here that could have a number "${name}"` });
    }
    if (not) onNoCard(not, [...path, "not"]);
    list(allOf).forEach((one, i) => onNoCard(one, [...path, "allOf", i]));
  };
  list(r.loses).forEach((condition, i) => onNoCard(condition, ["loses", i]));
  out.push(...neverPlayable(r, w), ...neverPaid(r, w), ...misplacedFilters(r));
  return out;
}

/** Ways to attack and to defend that don't go together. */
function clashingStyles({ attackers, defence, damage }: Record<string, any>): Mistake[] {
  const { style } = obj(defence), needs = ({ block: ["together", "fight"], "add up": ["one at a time", "difference"] } as Record<string, string[]>)[style];
  if (!needs || (attackers === needs[0] && obj(damage).style === needs[1])) return [];
  return [{ path: ["combat"], message: `defence "${style}" needs attackers "${needs[0]}" and damage "${needs[1]}"` }];
}

/** What each part of the format allows, but what could never happen, or never be paid, where it stands. */
function neverPlayable(r: Record<string, any>, w: Words): Mistake[] {
  const out: Mistake[] = [];
  const unasked = (path: Path, picks: unknown) => {
    if ([picks].flat().some((pick) => Object.hasOwn(obj(pick), "target"))) {
      out.push({ path, message: 'nobody is asked for a "target" here; "each" means all cards like this' });
    }
  };
  /** Cards are chosen and found while effects happen. */
  const unsettled = (path: Path, picks: unknown) => {
    const word = ["choose", "random", "top", "search"].find((w) => [picks].flat().some((pick) => Object.hasOwn(obj(pick), w)));
    if (word) out.push({ path, message: `"${word}" is settled as an effect happens, and this ability has no effects; "each" means all cards like this` });
  };
  const forCards = (path: Path, node: any) => {
    if (!Object.hasOwn(obj(node), "give")) return;
    for (const pick of new Set([node.to].flat())) {
      if (pick === "you" || pick === "opponent") out.push({ path, message: `"${pick}" is a player, and only cards have numbers and keywords` });
    }
    for (const k of new Set(list(obj(node.give).keywords))) {
      if (!Object.hasOwn(w.keywords, k)) continue;
      const { takes, alsoPay } = w.keywords[k];
      if (alsoPay !== undefined) out.push({ path, message: `"${k}" is an extra cost, so it only does something on a card that has it from the start` });
      else if (takes !== undefined) out.push({ path, message: `"${k}" takes something, so it can't be given to a card` });
    }
  };
  const circular = new Set(Object.keys(w.verbs).filter((verb) => madeOf(verb, w).has(verb)));
  for (const verb of circular) out.push({ path: ["verbs", verb], message: `the verb "${verb}" is made of itself, so it would never end` });
  const endless = (verb: string) => circular.has(verb) || [...madeOf(verb, w)].some((v) => circular.has(v));

  /** Where effects stand. `asked`: there is a moment at which the player chooses targets; `copies`: they are what a card does that is on the stack until they are done. */
  interface Place { asked: boolean; copies: boolean; /** In a verb's definition: what depends on the place is looked at where the verb is used. */ anywhere?: true; /** Another player does them. */ others?: true; /** They stand on no card, so nothing is "this". */ noCard?: true; /** An attacking card was returned to pay for them. */ joins?: boolean }

  /** `may`: this list is what a player may do. `verb`: the effects stand for one that is written here. */
  const effects = (path: Path, written: unknown, where: Place, may = false, verb = false): void => list(written).forEach((effect, i) => {
    const at = verb ? path : [...path, i], used = verbUse(w.verbs, effect), node = obj(effect);
    if (used) {
      if (Object.hasOwn(node, "do")) effects([...at, "do"], node.do, { ...where, anywhere: true });
      if (!endless(used.name)) effects(at, used.does, where, may && i === 0, true);
      return;
    }
    const own = (field: string) => (verb ? at : [...at, field]);
    const type = playedAs(obj(r.cards)[node.create]), { count, may: _, then: __, else: ___, chooseOne: ____, atNext: _____, do: ______, ...rest } = node, picks = Object.values(rest).flat();
    if (obj(obj(r.types)[type]).goesTo === "discard") out.push({ path: at, message: `"${node.create}" can't come into play: cards of type "${type}" go to the discard pile` });
    if (!where.asked) unasked(at, [...picks, ...[obj(node.who).controllerOf].flat()]);
    else if (where.others && picks.some((pick) => Object.hasOwn(obj(pick), "target"))) {
      out.push({ path: at, message: '"target" is chosen beforehand, by the player whose card this is; "choose" asks the player who may do this' });
    }
    if (count !== undefined && !Object.hasOwn(node, "removeCounters") && !picks.some((pick) => ["choose", "search", "random"].some((word) => Object.hasOwn(obj(pick), word))) && !Object.hasOwn(node, "create")) {
      out.push({ path: at, message: '"count" says how many cards to "choose", and this effect lets nobody choose' });
    }
    forCards(at, node);
    const { can, cost, timing, ...others } = obj(node.give);
    if (can !== undefined && Object.keys({ ...others, cost, timing }).some((k) => k !== "note" && obj(node.give)[k] !== undefined)) out.push({ path: at, message: '"can" stands alone in a "give"; another effect can give the rest' });
    if (cost !== undefined || timing !== undefined) out.push({ path: at, message: `"${cost === undefined ? "timing" : "cost"}" can't be given by an effect, only by an ability of the card itself, with "while" or "always"` });
    if (Object.hasOwn(node, "move")) {
      if (node.to !== "table" && (node.tapped !== undefined || node.attacking !== undefined)) out.push({ path: at, message: '"tapped" and "attacking" say how a card comes onto the table, so "to" is "table"' });
      else if (node.attacking !== undefined && !where.anywhere && !where.joins) out.push({ path: at, message: '"attacking": "same" is what a card attacked that was returned to pay for this, so the cost needs "return" with "attacking": true' });
    }
    if (Object.hasOwn(node, "pay") && !where.anywhere && !(may && i === 0)) out.push({ path: at, message: '"pay" stands first in a "may", so that the player can refuse' });
    if (where.noCard && ["tap", "sacrifice"].some((word) => ofCost(node.pay, word) === "this")) out.push({ path: at, message: '"tap" and "sacrifice" mean the card with the ability by "this", and here is none' });
    if (ofCost(node.pay, "discard") === "this") out.push({ path: at, message: '"discard": "this" is for the cost of an ability with "from": "hand"' });
    if (Object.hasOwn(node, "copy") && !where.anywhere && !where.copies) out.push({ path: at, message: '"copy" makes a second one of a card that is being played: it stands in the "do" of a card that goes to the discard pile, or of an ability with "when": "played"' });
    const { controllerOf = "this" } = obj(node.who);
    if (!Array.isArray(controllerOf) && isMany(controllerOf)) out.push({ path: at, message: '"controllerOf" asks one player, so one card or player stands there' });
    const joins = where.joins || list(node.may).some((e) => returnsAttacker(obj(e).pay));
    const asks: Place = { ...where, joins, ...(node.who !== undefined && { others: true }) };
    if (Object.hasOwn(node, "may")) effects(own("may"), node.may, asks, true, verb);
    effects(own("then"), node.then, Object.hasOwn(node, "may") ? asks : where, false, verb);
    effects(own("else"), node.else, where, false, verb);
    for (const name of keysOf(node.chooseOne)) effects(verb ? at : [...at, "chooseOne", name], node.chooseOne[name], where, false, verb);
    // By then its card is no longer being played, and nobody has just paid. It is an ability, so its player is asked for targets.
    if (Object.hasOwn(node, "atNext")) effects(own("do"), node.do, { ...where, asked: true, copies: false, joins: false, others: undefined }, false, verb);
  });
  /** Whether these are effects that the format or the game knows, and all of them come to nothing but `gain`. */
  const onlyGains = (written: unknown[]): boolean | undefined => {
    const blocks = blocksOf("effect").map((b) => b.word), words = [...blocks, ...Object.keys(w.verbs)], used = written.map((effect) => keysOf(effect).filter((k) => words.includes(k)));
    if (used.some((found) => found.length !== 1 || (Object.hasOwn(w.verbs, found[0]) && (blocks.includes(found[0]) || endless(found[0]))))) return undefined;
    return written.length > 0 && plainEffects(w.verbs, written).every(({ node }) => Object.hasOwn(obj(node), "gain"));
  };
  let pays = false;
  const whilePaying = (path: Path, { pay, do: does, timing, from, respond }: any) => {
    pays = true;
    const cost = [pay].flat().map(obj);
    if (!cost.some((part) => part.tap === "this") || cost.some((part) => keysOf(part).some((k) => k !== "tap" && k !== "note"))) {
      out.push({ path, message: '"whilePaying" is for an ability that costs just "tap": "this"' });
    }
    if (Array.isArray(does) && onlyGains(does) === false) out.push({ path, message: 'an ability "whilePaying" does nothing but "gain"' });
    if (timing !== undefined || from !== undefined) out.push({ path, message: 'a card pays whenever something is paid, so an ability "whilePaying" takes no "timing" and no "from"' });
    if (respond !== undefined) out.push({ path, message: 'nobody can answer an ability "whilePaying" anyway, so it takes no "respond"' });
  };
  const ability = (path: Path, node: any, on: { noCard?: true } = {}) => {
    if (obj(node).whilePaying === true && Object.hasOwn(node, "pay") && !on.noCard) whilePaying(path, node);
    effects([...path, "do"], obj(node).do, { asked: !Object.hasOwn(obj(node), "asSoonAs"), copies: [obj(node).when].flat().every((event) => event === "played") && obj(node).who === undefined, joins: returnsAttacker(obj(node).pay), ...on });
    const { to, give, pay, from, when, who } = obj(node);                                     // "to" and "give": of "while" and "always"
    const { can, cost, timing } = obj(give), changed = cost !== undefined ? "cost" : timing !== undefined ? "timing" : undefined;
    if (can !== undefined) out.push({ path, message: '"can" is given by an effect, to a card that isn\'t in play' });
    if (changed && [to ?? "this"].flat().some((pick) => pick !== "this")) out.push({ path, message: `"${changed}" changes how this card is played, so "to" can't mean others` });
    if (from === "hand" || from === "discard") for (const [word, done] of [["tap", "tapped"], ["sacrifice", "sacrificed"]]) {
      if (ofCost(pay, word) === "this") out.push({ path, message: `a card in the ${from === "hand" ? "hand" : "discard pile"} can't be ${done}` });
    }
    if (from !== "hand" && ofCost(pay, "discard") === "this") out.push({ path, message: 'only a card in the hand can be discarded, so "discard": "this" needs "from": "hand"' });
    const ofPlayer = who === undefined ? undefined : [when].flat().find((event) => typeof event === "string" && w.schema.event.safeParse(event).success && !isCardEvent(event));
    if (ofPlayer !== undefined) out.push({ path, message: `"${ofPlayer}" happens to a player, and "who" says which cards something happens to` });
    if (who !== undefined && on.noCard) out.push({ path, message: '"who" needs a card in play that waits for others, and a rule of the game stands on none' });
    unasked(path, to);
    unsettled(path, to);
    for (const pick of new Set([to].flat())) {
      const outside = [obj(obj(pick).each).zone ?? []].flat().find((zone) => !["in play", ...IN_PLAY].includes(zone));
      if (outside !== undefined) out.push({ path, message: `only cards in play can be changed, so "zone" can't be "${outside}" here` });
    }
    if ([to].flat().includes("it")) {
      out.push({ path, message: '"it" is what an effect dealt with, and this ability has no effects; "this" means the card itself' });
    }
    forCards(path, node);
  };
  for (const name of w.cards) {
    const card = obj(r.cards[name]), path = ["cards", name];
    const keywords = list(card.keywords).map((k) => (typeof k === "string" ? k : keysOf(k)[0]));
    const extra = list(card.keywords).flatMap((k, i) => {
      const { takes, alsoPay } = obj(w.keywords[keywords[i]]);
      return alsoPay === undefined ? [] : [filled(alsoPay, { [takes]: obj(k)[keywords[i]] })];
    });
    for (const [cost, at] of [[card.cost, [...path, "cost"]], ...extra.map((one) => [one, path])] as [unknown, Path][]) {
      if (ofCost(cost, "discard") === "this") out.push({ path: at, message: 'a card that is played can\'t be discarded for that; "discard" with a number is for other cards in the hand' });
      if (ofCost(cost, "tap") === "this") out.push({ path: at, message: "a card is played from the hand, where it can't be tapped" });
      if (ofCost(cost, "sacrifice") === "this") out.push({ path: at, message: 'a card is played from the hand, where it can\'t be sacrificed; "discard" is for cards in the hand' });
    }
    for (const k of new Set(keywords.filter((k, i) => k !== undefined && keywords.indexOf(k) < i))) out.push({ path, message: `the keyword "${k}" is here twice` });
    effects([...path, "do"], card.do, { asked: true, copies: obj(obj(r.types)[playedAs(card)]).goesTo === "discard", joins: [card.cost, ...extra].some(returnsAttacker) });
    list(card.abilities).forEach((a, i) => ability([...path, "abilities", i], a));
  }
  for (const [name, keyword] of Object.entries(w.keywords)) ability(["keywords", name], filled(keyword, SAMPLE));
  for (const [name, verb] of Object.entries(w.verbs)) effects(["verbs", name, "do"], filled(verb.do, SAMPLE), { asked: true, copies: true, anywhere: true });
  list(r.turn).forEach((phase, i) => effects(["turn", i, "do"], obj(phase).do, { asked: false, copies: false, noCard: true }));
  list(r.gameRules).forEach((rule, i) => {
    const path = ["gameRules", i], event = [obj(rule).when].flat().find(isCardEvent);
    if (event) out.push({ path, message: `"${event}" happens to a card, and a rule of the game stands on none` });
    if (Object.hasOwn(obj(rule), "pay")) out.push({ path, message: '"pay" needs a card whose player pays; a rule of the game stands on none' });
    for (const word of ["while", "always"]) {
      if (Object.hasOwn(obj(rule), word)) out.push({ path, message: `"${word}" lasts as long as its card is in play, and a rule of the game stands on none` });
    }
    for (const word of ["enters", "leavesTo"]) {
      if (Object.hasOwn(obj(rule), word)) out.push({ path, message: `"${word}" is about the card that has it, and a rule of the game stands on none` });
    }
    ability(path, rule, { noCard: true });
  });
  if (pays && w.kinds.length && obj(r.resources).paying === undefined) {
    out.push({ path: ["resources"], message: 'cards pay by an ability "whilePaying", so this needs "paying": "automatic"' });
  }
  return out;
}

/** The first type of a card, which says how it is played. */
const playedAs = (card: unknown): string => [obj(card).type].flat()[0];

/** Whether a card is returned for a cost that attacks. */
const returnsAttacker = (cost: unknown): boolean => obj(obj(ofCost(cost, "return")).choose).attacking === true;

/** What a cost, or one of its parts, has at this word. */
const ofCost = (cost: unknown, word: string): unknown => [cost].flat().map((part) => obj(part)[word]).find((v) => v !== undefined);

/** The verbs of the game in the definition of this one, and in theirs. */
function madeOf(verb: string, w: Words): Set<string> {
  const out = new Set<string>();
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) v.forEach(walk);
    else for (const k of keysOf(v)) {
      if (Object.hasOwn(w.verbs, k) && !out.has(k)) {
        out.add(k);
        walk(w.verbs[k].do);
      }
      walk(obj(v)[k]);
    }
  };
  walk(w.verbs[verb].do);
  return out;
}

/** Conditions that ask whether something was paid that never is. */
function neverPaid(r: Record<string, any>, w: Words): Mistake[] {
  const out: Mistake[] = [];
  const walk = (v: unknown, path: Path, onCard: boolean): void => {
    if (Array.isArray(v)) return v.forEach((item, i) => walk(item, [...path, i], onCard));
    const { paid } = obj(v);
    if (typeof paid === "string" && Object.hasOwn(w.keywords, paid)) {
      if (w.keywords[paid].alsoPay === undefined) out.push({ path, message: `"${paid}" is no extra cost, so nobody pays it` });
      else if (!onCard) out.push({ path, message: '"paid" asks about a card that was played, and here is none' });
    }
    for (const k of keysOf(v)) walk(obj(v)[k], [...path, k], onCard);
  };
  for (const section of ["cards", "keywords", "verbs", "turn", "gameRules", "loses"]) walk(r[section], [section], section === "cards" || section === "keywords" || section === "verbs");
  return out;
}
