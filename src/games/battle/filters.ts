import type { Mistake, Path } from "./mistakes.js";
import { BUILT_IN } from "./zones.js";

/**
 * Where filters may look, which no single field can see. Nothing may depend on cards that somebody can't
 * see: what is on the table would tell about them. And whoever chooses must know which card a move means.
 */

/** The words that filters stand after. `count` can also hold a number of cards to choose. */
const ROLES = ["target", "each", "choose", "count", "who", "not", "anyOf", "canAttack", "unless", "by", "search", "random", "forEachPlayed"];

/** What is done to the cards that are chosen for a cost, by its word. */
const PAID: Record<string, string> = { sacrifice: "sacrificed", return: "returned" };

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

/** Everything wrong with where the filters of a ruleset look. */
export function misplacedFilters(rules: Record<string, unknown>): Mistake[] {
  const out: Mistake[] = [];

  /** `inside`: a filter stands around this one. */
  function filter(f: Record<string, unknown>, path: Path, role: string, inside: boolean, paid?: string): void {
    const zones = [f.zone ?? []].flat(), hidden = zones.find((zone) => typeof zone === "string" && Object.hasOwn(BUILT_IN, zone) && BUILT_IN[zone].hidden);
    const say = (message: string) => out.push({ path: [...path, "zone"], message });
    if (role === "search" && zones.length) say('"search" looks in your deck, so there is no "zone" to name');
    else if (role === "forEachPlayed" && zones.length) say('this counts cards that were played, wherever they are now, so there is no "zone" to name');
    else if (paid && zones.length) say(`only cards in play can be ${paid}, so there is no "zone" to name${paid === "sacrificed" ? '; "discard" is for cards in the hand' : ""}`);
    else if (hidden === "deck") say('nobody can choose cards in a deck like this; { "search": … } finds some in yours, and { "top": 1, "of": "deck" } means those on top');
    else if (hidden && (role !== "choose" || f.of !== "you")) say('only their player sees the cards in a hand, so only { "choose": { "of": "you", "zone": "hand" } } can look there');
    else if ((role === "target" || role === "choose" || role === "random") && (zones.length > 1 || zones[0] === "any")) {
      say(`${role === "random" ? '"random" chooses' : `a player can "${role}"`} from one zone only; several are for "each" and "count"`);
    }
    if (paid && f.of === "opponent") out.push({ path: [...path, "of"], message: `only your own cards can be ${paid}` });
    if (inside && f.other !== undefined) {
      out.push({ path: [...path, "other"], message: '"other" can\'t stand in a filter within another; put it beside "each", "target", "choose" or "count"' });
    }
  }

  function walk(v: unknown, path: Path, inside: boolean, key = ""): void {
    if (Array.isArray(v)) v.forEach((item, i) => walk(item, [...path, i], inside, key));
    else if (isObject(v)) {
      const isFilter = ROLES.includes(key) && !("upTo" in v) && !("count" in v) && !("controllerOf" in v);
      if (isFilter) filter(v, path, key, inside, key === "choose" ? PAID[path.at(-2)!] : undefined);
      for (const [k, x] of Object.entries(v)) if (k !== "note") walk(x, [...path, k], inside || isFilter, k);
    }
  }

  for (const section of ["cards", "keywords", "verbs", "turn", "combat", "gameRules", "loses"]) walk(rules[section], [section], false);
  return out;
}
