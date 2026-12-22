import type { AnyGame } from "../core/game.js";
import type { Family } from "./family.js";
import { battleFamily } from "./battle/family.js";
import { chesslikeFamily } from "./chesslike/family.js";
import { duelFamily } from "./duel/family.js";
import { linesFamily } from "./lines/family.js";
import { raceFamily } from "./race/family.js";
import { tricksFamily } from "./tricks/family.js";

/** Every game family, by id. Register new families here. */
export const FAMILIES: Record<string, Family> = {
  [chesslikeFamily.id]: chesslikeFamily,
  [linesFamily.id]: linesFamily,
  [raceFamily.id]: raceFamily,
  [tricksFamily.id]: tricksFamily,
  [duelFamily.id]: duelFamily,
  [battleFamily.id]: battleFamily,
};

export function getFamily(id: string): Family {
  const f = FAMILIES[id];
  if (!f) throw new Error(`Unknown game family "${id}"; have ${Object.keys(FAMILIES).join(", ")}`);
  return f;
}

/** Validate a ruleset (filling defaults); throws a readable error listing every problem. */
export function parseRules(family: string, rules: unknown): any {
  const r = getFamily(family).schema.safeParse(rules);
  if (!r.success) {
    const issues = r.error.issues.map((i) => `  ${i.path.join(".") || "(root)"}: ${i.message}`).join("\n");
    throw new Error(`Invalid ${family} ruleset:\n${issues}`);
  }
  return r.data;
}

/** A preset name, or an inline ruleset object, validated. */
export function resolveRules(family: string, rules: string | object): any {
  if (typeof rules === "string") {
    const preset = getFamily(family).presets[rules];
    if (!preset) {
      throw new Error(`Unknown ${family} preset "${rules}"; have ${Object.keys(getFamily(family).presets).join(", ")}`);
    }
    return parseRules(family, preset);
  }
  return parseRules(family, rules);
}

/** Build a game from plain data, e.g. a job received by a worker. */
export function makeGame(spec: { family: string; rules: unknown }): AnyGame {
  return getFamily(spec.family).create(parseRules(spec.family, spec.rules));
}
