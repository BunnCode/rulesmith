import { BattleSchema, scenarioMistakes, type BattleRules } from "./format.js";
import { damageRules, fits, statsOf, typesOf } from "./fits.js";
import { inPlaces, type Mistake, type Path } from "./mistakes.js";
import { neverHappens } from "./never.js";
import { paysForOthers } from "./defined.js";
import { changesNothing } from "./unused.js";

export { nearest } from "./mistakes.js";

/** Problems and warnings in a ruleset, with their place in the words of the format. */
export interface Issue { path: (string | number)[]; place: string; message: string }

/** Which file each card and deck came from, and what couldn't be read: files, and sections of `rules.json`. */
export interface Origin { cards: Record<string, string>; decks: Record<string, string>; unread: string[]; lost?: string[] }

export const issueText = (i: Issue): string => `${i.place}: ${i.message}`;

/** What one item of a list is called. */
const ITEM: Record<string, string> = { abilities: "ability", do: "effect", gameRules: "rule", loses: "condition", seats: "seat" };

/** The card or deck file that holds this place, if one does. */
function fileOf([section, name]: Path, origin?: Origin): string | undefined {
  return (section === "cards" || section === "decks") && name !== undefined && origin && Object.hasOwn(origin[section], name)
    ? origin[section][name] : undefined;
}

function placeOf(path: (string | number)[], raw: any, origin?: Origin): string {
  const section = path[0], file = fileOf(path, origin);
  const place: (string | number)[] = file ? [file] : origin ? ["rules.json"] : path.length ? [] : ["rules"];
  path.forEach((key, i) => {
    const list = path[i - 1];
    if (file && (i === 0 || (i === 1 && section === "decks"))) return;                 // the file says it already
    if (section === "decks" && i === 2 && key === "cards") return;
    if (typeof key !== "number") place.push(...(key.trim() ? [key.trim()] : []));
    else if (list === "turn") {
      const phase = raw.turn[key]?.phase;
      place.push(typeof phase === "string" ? phase : `phase ${key + 1}`);
    } else {
      if (i > 1) place.pop();                                                          // "ability 1", not "abilities › ability 1"
      place.push(`${ITEM[list] ?? list} ${key + 1}`);
    }
  });
  return place.join(" › ");
}

/** The path to what holds a wrong word: without the field it stands in. */
function holder(path: (string | number)[]): (string | number)[] {
  const field = typeof path.at(-1) === "number" ? path.slice(0, -1) : path;
  return field.length === 1 && field !== path ? field : field.slice(0, -1);
}

/** A mistake that stands for several places, once for each file: each file needs its own edit. */
function perFile(m: Mistake, origin?: Origin): Mistake[] {
  if (!m.folded || !origin) return [m];
  const files = new Map<string | undefined, Path[]>();
  for (const path of m.folded.paths) {
    const file = fileOf(path, origin);
    files.set(file, [...(files.get(file) ?? []), path]);
  }
  return [...files.values()].map((paths) => ({ ...m, path: paths[0], message: inPlaces(m.folded!.message, paths.length) }));
}

/** Sections whose words are unknown while this file can't be read. */
const definedIn = (file: string): string[] =>
  file.startsWith("cards/") ? ["cards"] : file.startsWith("decks/") ? ["decks"] : file === "rules.json" ? ["types", "zones", "resources", "keywords", "verbs"] : [];

const lostSections = (origin?: Origin) => new Set([...(origin?.unread ?? []).flatMap(definedIn), ...(origin?.lost ?? [])]);

export function checkBattle(raw: unknown, origin?: Origin): { battle: BattleRules | null; problems: Issue[]; warnings: Issue[] } {
  const unread = origin?.unread ?? [], lost = lostSections(origin);
  const parsed = BattleSchema.safeParse(raw);
  const mistakes = (parsed.error?.issues ?? []).map((i) => ({ ...(i as unknown as { params: Mistake }).params, path: i.path as Path }));
  const problems = mistakes.flatMap((mistake) => perFile(mistake, origin)).flatMap((m) => {
    const { path } = m;
    if (m.from !== undefined && lost.has(m.from)) return [];
    if (unread.includes("rules.json") && path[0] !== "cards" && path[0] !== "decks") return [];
    return [{ path, place: placeOf(m.word ? holder(path) : path, raw, origin), message: m.message }];
  });
  const battle = parsed.success && !unread.length && !origin?.lost?.length ? parsed.data : null;
  return { battle, problems, warnings: battle ? warningsOf(battle, origin) : [] };
}

/**
 * Everything wrong with a scenario for this game, before it is played. The ruleset may have problems, too:
 * a word is not called unknown if what should define it is missing or couldn't be read.
 */
export function checkScenario(rules: BattleRules, scenario: unknown, origin?: Origin): Issue[] {
  const lost = lostSections(origin);
  return scenarioMistakes(rules, scenario).filter(({ from }) => from === undefined || (Object.hasOwn(rules, from) && !lost.has(from))).map((m) => {
    const path = m.word ? holder(m.path) : m.path;
    return { path, place: path.length ? placeOf(path, scenario) : "scenario", message: m.message };
  });
}

/** What can be played but looks wrong. */
function warningsOf(rules: BattleRules, origin?: Origin): Issue[] {
  const out: Issue[] = [];
  const warn = (path: (string | number)[], message: string) => out.push({ path, place: placeOf(path, rules, origin), message });

  // Rules such as "as soon as the damage on a card reaches this number, destroy it".
  const deadly = { ...rules, gameRules: rules.gameRules?.filter((r) => r.do.some((e: any) => e.destroy === "it")) };
  const { combat } = rules;
  for (const [name, card] of Object.entries(rules.cards)) {
    const { goesTo, perTurn, respond } = rules.types[typesOf(card)[0]], stats = statsOf(rules, card), path = ["cards", name];
    // Such as a land: only so many can be played, and that is the price.
    const free = perTurn !== undefined && (respond === false || paysForOthers(rules, card));
    if (!card.token && card.cost === undefined && !free) warn(path, 'no "cost", so it is free to play; if you mean that, write "cost": {}');
    if (goesTo !== "table") continue;                                            // it can't attack, and no damage stays on it
    const bounds = damageRules(deadly, name), vital = new Set(bounds.some((n) => typeof n !== "string" || card[n] !== undefined) ? [] : bounds);
    for (const number of vital) warn(path, `no "${number}", so damage never destroys it`);
    if (!combat || !fits(rules.cards, name, combat.who)) continue;               // it can't attack
    for (const number of stats) {
      if (card[number] !== undefined || vital.has(number)) continue;
      if (number === combat.damage.power) warn(path, `no "${number}", so its attacks do no damage`);
      // A card without the number that defends is one that can't defend: that is how a game says so.
      else if (combat.defence.style === "block" || number !== combat.defence.stat) warn(path, `no "${number}": it counts as 0, and no filter that asks for it finds this card`);
    }
  }
  for (const { path, message } of [...changesNothing(rules), ...neverHappens(rules)]) warn(path, message);
  if (combat?.attackers === "one at a time" && (combat.tapToAttack !== true || combat.who.ready !== true)) {
    warn(["combat"], 'a card can attack again and again in one turn; "tapToAttack": true and "ready": true in "who" prevent that');
  }
  const { size, copies, anyNumberOf } = rules.deckRules ?? {}, least = typeof size === "object" ? size.min : undefined;
  for (const [name, deck] of Object.entries(rules.decks)) {
    const total = Object.values(deck.cards).reduce((a, b) => a + b, 0);
    if (least === undefined ? size !== undefined && total !== size : total < least) warn(["decks", name], `${total} cards; your deck rules say ${least === undefined ? size : `${least} or more`}`);
    for (const [card, n] of Object.entries(deck.cards)) {
      if (rules.cards[card].token) warn(["decks", name], `"${card}" is a token; tokens don't belong in a deck`);
      if (copies !== undefined && n > copies && !(anyNumberOf && rules.cards[card].tag?.includes(anyNumberOf.tag))) warn(["decks", name], `${n} copies of "${card}"; your deck rules allow ${copies}`);
    }
  }
  return out;
}
