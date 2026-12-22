import { mergePatch } from "../src/experiments/experiment.js";
import { checkBattle, issueText } from "../src/games/battle/check.js";
import { mergeFiles } from "../src/games/battle/files.js";
import type { BattleRules, Scenario } from "../src/games/battle/format.js";
import { readFolder } from "../src/node/rulesets.js";

const EMBER = "rulesets/battle/ember-arena";

/** A folder as one ruleset, unchecked. */
export function raw(dir: string): any {
  return mergeFiles(readFolder(dir)).rules;
}

/** A folder's ruleset with a JSON merge patch, parsed; throws all problems. */
export function load(dir: string, patch: object = {}): BattleRules {
  const merged = mergeFiles(readFolder(dir));
  const { battle, problems } = checkBattle(mergePatch(merged.rules, patch), merged.origin);
  const all = [...merged.problems, ...problems];
  if (!battle || all.length) throw new Error(all.map(issueText).join("\n"));
  return battle;
}

/** The scenarios of dir/scenarios/file. */
export function scenariosOf(dir: string, file: string): Scenario[] {
  return mergeFiles(readFolder(dir)).scenarios.filter((s) => s.file === `scenarios/${file}`).map(({ file: _, ...scenario }) => scenario);
}

/** Ember Arena's files as one ruleset, unchecked. */
export function ember(): any {
  return raw(EMBER);
}

/** Ember Arena with a JSON merge patch, parsed. */
export function withRules(patch: object): BattleRules {
  return load(EMBER, patch);
}
