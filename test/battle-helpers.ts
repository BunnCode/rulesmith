import { expect } from "vitest";
import type { Agent } from "../src/agents/agents.js";
import { sampleChance, type AnyGame } from "../src/core/game.js";
import { deriveSeed, keyedStreams, makeRng, pick } from "../src/core/rng.js";
import { mergePatch } from "../src/experiments/experiment.js";
import { checkBattle, issueText } from "../src/games/battle/check.js";
import { createBattle, type BattleGame } from "../src/games/battle/engine.js";
import { mergeFiles } from "../src/games/battle/files.js";
import type { BattleRules, Scenario } from "../src/games/battle/format.js";
import { runScenario } from "../src/games/battle/scenario.js";
import type { BState } from "../src/games/battle/state.js";
import { namesIn, type Zone } from "../src/games/battle/values.js";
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

/** Ember Arena without the cards that need what Task 7 builds. */
export function withoutUnbuilt(): BattleRules {
  const cards = { "Torch Bearer": null, "Pack Howler": null, "Smoke Screen": null, "Flare Up": null };
  return withRules({ decks: { "Quick Sparks": { cards }, "Slow Burn": { cards } } });
}

const textsOf = (game: AnyGame, s: any): string[] => game.legalMoves(s).map((m) => game.moveToString(s, m));

/**
 * Plays these moves; a RegExp takes the first legal move that fits. A chance step plays itself (as
 * in `playGame` with this seed) unless the next text names an outcome. Stops at the decision after
 * the last text.
 */
export function playTexts(game: AnyGame, texts: (string | RegExp)[], seed = 1, from = game.initialState()): { state: any; log: string[]; legal: string[] } {
  const chance = keyedStreams(deriveSeed(seed, 0)), log: string[] = [];
  let s = from;
  for (let i = 0; i < texts.length || game.actor(s) === "chance";) {
    const legal = textsOf(game, s), text = texts[i];
    let at = text === undefined ? -1 : legal.findIndex((t) => (typeof text === "string" ? t === text : text.test(t)));
    if (at >= 0) i++;
    else if (game.actor(s) === "chance") at = game.legalMoves(s).indexOf(sampleChance(game, s, chance(game.chanceKey?.(s) ?? "")));
    else throw new Error(`"${text}" isn't legal; legal: ${legal.join(", ")}`);
    log.push(legal[at]);
    s = game.applyMove(s, game.legalMoves(s)[at]);
  }
  return { state: s, log, legal: textsOf(game, s) };
}

/** The names of the cards in a player's zone, in order. */
export function cardsIn(game: BattleGame, s: BState, player: 0 | 1, zone: string): string[] {
  return namesIn(game.battle, s, player, zone as Zone);
}

export function expectScenarios(rules: BattleRules, list: Scenario[]): void {
  const game = createBattle(rules);
  for (const s of list) expect(runScenario(game, s), s.name).toEqual([]);
}

/** Every state of a few random games. */
export function statesOf(game: AnyGame, games: number, plies: number): any[] {
  const out: any[] = [];
  for (let g = 0; g < games; g++) {
    const rng = makeRng(g + 1);
    let s = game.initialState();
    out.push(s);
    for (let i = 0; i < plies && game.actor(s) !== null; i++) {
      s = game.applyMove(s, game.actor(s) === "chance" ? sampleChance(game, s, rng) : pick(rng, game.legalMoves(s)));
      out.push(s);
    }
  }
  return out;
}

/** The legal move with this text. */
export function move(game: AnyGame, s: any, text: string): any {
  const found = game.legalMoves(s).find((m) => game.moveToString(s, m) === text);
  if (!found) throw new Error(`"${text}" isn't legal; legal: ${textsOf(game, s).join(", ")}`);
  return found;
}

/** A state as text, without its caches (the fields that start with "_"). */
export const plain = (s: unknown) => JSON.stringify(s, (k, v) => (k.startsWith("_") ? undefined : v));

/** Does as little as possible. */
export const passer: Agent = {
  name: "passer",
  createPlayer: (game, seat, rng) => ({
    decide(view) {
      const s = game.determinize!(view as any, seat, rng), legal = textsOf(game, s);
      const text = ["keep", "no", "pass", "done", "end turn"].find((t) => legal.includes(t));
      if (!text) throw new Error(`the passer has no move here; legal: ${legal.join(", ")}`);
      return { move: game.legalMoves(s)[legal.indexOf(text)] };
    },
  }),
};
