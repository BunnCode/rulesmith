import { readdirSync, readFileSync } from "node:fs";
import { mergePatch } from "../src/experiments/experiment.js";
import { BattleSchema, type BattleRules } from "../src/games/battle/format.js";

const EMBER = "rulesets/battle/ember-arena";
const json = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const inFolder = (part: string) => readdirSync(`${EMBER}/${part}`).sort().map((f) => json(`${EMBER}/${part}/${f}`));

/** Ember Arena's files as one ruleset, unchecked. */
export function ember(): any {
  const decks = inFolder("decks").map(({ name, ...deck }) => [name, deck]);
  return { ...json(`${EMBER}/rules.json`), cards: Object.assign({}, ...inFolder("cards")), decks: Object.fromEntries(decks) };
}

/** Ember Arena with a JSON merge patch, parsed. */
export function withRules(patch: object): BattleRules {
  return BattleSchema.parse(mergePatch(ember(), patch));
}
