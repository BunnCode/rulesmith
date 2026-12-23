import { isCardEvent } from "./blocks/events.js";
import { misplacedFilters } from "./filters.js";
import type { Words } from "./format.js";
import type { Mistake, Path } from "./mistakes.js";
import { keysOf, list, obj } from "./raw.js";
import { IN_PLAY } from "./zones.js";

/** Checks of a whole ruleset, after each part of it was checked on its own (`format.ts`): words that clash, and what can't stand where it stands. */

/** A number that only this type has, as `Mistake.unknown` calls it. */
export const numberOf = (type: string): string => `number of ${type}`;

/** Everything wrong that no single field can see. `fixed`: the fields of a card beside the numbers of its type. */
export function crossChecks(raw: unknown, w: Words, found: Mistake[], fixed: string[]): Mistake[] {
  const r = obj(raw), out: Mistake[] = [];
  for (const [section, what, all] of [["cards", "card", w.cards], ["decks", "deck", w.decks], ["zones", "zone", w.zones]] as const) {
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
      }
    }
  }
  // "__proto__" is no ordinary name in JavaScript: what goes by it is skipped unchecked, or not found.
  const reserved = (path: (string | number)[], what: string) => out.push({ path, message: `a ${what}'s name can't be "__proto__"` });
  for (const name of w.cards) if (name === "__proto__") reserved(["cards", name], "card");
  for (const name of w.decks) if (name === "__proto__") reserved(["decks", name], "deck");
  for (const name of w.zones) {
    if (name === "__proto__") reserved(["zones", name], "zone");
    if (w.kinds.includes(name)) out.push({ path: ["zones", name], message: `"${name}" is a resource already, so it can't name a zone` });
  }
  for (const name of w.cards) {
    const card = obj(r.cards[name]);
    if (!w.types.includes(card.type)) continue;
    const stats = list(obj(r.types[card.type]).stats);
    for (const n of w.numbers) {
      if (Object.hasOwn(card, n) && !stats.includes(n) && !fixed.includes(n)) {
        out.push({
          path: ["cards", name, n], word: true, from: "types", unknown: { noun: numberOf(card.type), name: n },
          message: `type "${card.type}" has no number "${n}"`,
        });
      }
    }
  }
  if (!found.some((m) => m.path[0] === "turn" || m.meant === "turn")) {
    const phases = list(r.turn).map(obj);
    if (!phases.some((p) => p.act)) out.push({ path: ["turn"], message: 'no phase has "act": true, so nobody could ever do anything' });
    if (!phases.some((p) => p.combat)) out.push({ path: ["combat"], message: 'no phase has "combat": "any time", so nobody could ever attack' });
  }
  for (const name of w.phases) {
    const n = list(r.turn).filter((p) => obj(p).phase === name).length;
    if (n > 1) out.push({ path: ["turn"], message: `${n} phases are called "${name}"; moves and scenarios go by the name, so each needs its own` });
  }
  // A number's name means this card's number. The rules of the game stand on no card.
  list(r.loses).forEach((condition, i) => {
    const you = obj(obj(condition).you);
    for (const what of keysOf(you)) {
      const names = [you[what], ...Object.values(obj(you[what]))].filter((v) => w.numbers.includes(v));
      for (const name of new Set(names)) {
        out.push({ path: ["loses", i, "you", what], message: `there is no card here that could have a number "${name}"` });
      }
    }
  });
  out.push(...neverPlayable(r, w), ...misplacedFilters(r));
  return out;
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
    const word = ["choose", "top"].find((w) => [picks].flat().some((pick) => Object.hasOwn(obj(pick), w)));
    if (word) out.push({ path, message: `"${word}" is settled as an effect happens, and this ability has no effects; "each" means all cards like this` });
  };
  const forCards = (path: Path, node: any) => {
    if (!Object.hasOwn(obj(node), "give")) return;
    for (const pick of new Set([node.to].flat())) {
      if (pick === "you" || pick === "opponent") out.push({ path, message: `"${pick}" is a player, and only cards have numbers and keywords` });
    }
  };
  /** `asked`: there is a moment at which the player chooses targets. */
  const effects = (path: Path, node: any, asked: boolean) => list(obj(node).do).forEach((effect, i) => {
    const at = [...path, "do", i], { type } = obj(obj(r.cards)[obj(effect).create]);
    if (obj(obj(r.types)[type]).goesTo === "discard") {
      out.push({ path: at, message: `"${effect.create}" can't come into play: cards of type "${type}" go to the discard pile` });
    }
    if (!asked) unasked(at, Object.values(obj(effect)).flat());
    const { count, ...rest } = obj(effect), chooses = Object.values(rest).flat().some((pick) => Object.hasOwn(obj(pick), "choose"));
    if (count !== undefined && !chooses && !Object.hasOwn(rest, "create")) {
      out.push({ path: at, message: '"count" says how many cards to "choose", and this effect lets nobody choose' });
    }
    forCards(at, effect);
  });
  const ability = (path: Path, node: any) => {
    effects(path, node, !Object.hasOwn(obj(node), "asSoonAs"));
    const { to } = obj(node);                                                      // of "while" and "always"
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
    if (obj(card.cost).tap === "this") {
      out.push({ path: [...path, "cost"], message: "a card is played from the hand, where it can't be tapped" });
    }
    if (obj(card.cost).sacrifice === "this") {
      out.push({ path: [...path, "cost"], message: "a card is played from the hand, where it can't be sacrificed; \"discard\" is for cards in the hand" });
    }
    const keywords = list(card.keywords);
    for (const k of new Set(keywords.filter((k, i) => keywords.indexOf(k) < i))) out.push({ path, message: `the keyword "${k}" is here twice` });
    effects(path, card, true);
    list(card.abilities).forEach((a, i) => ability([...path, "abilities", i], a));
  }
  for (const [name, keyword] of Object.entries(w.keywords)) ability(["keywords", name], keyword);
  list(r.turn).forEach((phase, i) => effects(["turn", i], phase, false));
  list(r.gameRules).forEach((rule, i) => {
    const path = ["gameRules", i], event = [obj(rule).when].flat().find(isCardEvent);
    if (event) out.push({ path, message: `"${event}" happens to a card, and a rule of the game stands on none` });
    if (Object.hasOwn(obj(rule), "pay")) out.push({ path, message: '"pay" needs a card whose player pays; a rule of the game stands on none' });
    for (const word of ["while", "always"]) {
      if (Object.hasOwn(obj(rule), word)) out.push({ path, message: `"${word}" lasts as long as its card is in play, and a rule of the game stands on none` });
    }
    ability(path, rule);
  });
  return out;
}
