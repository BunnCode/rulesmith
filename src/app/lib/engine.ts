import { z } from "zod";
import { DEFAULT_MAX_PLIES, sampleChance, type AnyGame } from "../../core/game.js";
import { deriveSeed, makeRng } from "../../core/rng.js";
import { randomAgent } from "../../agents/agents.js";
import { FAMILIES, getFamily } from "../../games/registry.js";
import { playGame } from "../../sim/runner.js";
import { moveTextCollisions } from "../../sim/replay.js";

/**
 * The engine, used directly in the browser (it is browser-safe by design): validation
 * with the family's Zod schema, building games, and quick conformance checks for the
 * ruleset editor. Statistics for reports still come from the server's sweeps.
 */

const jsonSchemas = new Map<string, any>();

/**
 * The family's ruleset schema as JSON Schema (input form: fields with defaults are optional).
 * A family with `jsonSchemas` offers the words of `rules` as choices.
 */
export function jsonSchemaOf(family: string, rules?: unknown): any {
  const own = getFamily(family).jsonSchemas;
  if (own) return own(rules).rules;
  if (!jsonSchemas.has(family)) jsonSchemas.set(family, z.toJSONSchema(getFamily(family).schema, { io: "input", unrepresentable: "any" }));
  return jsonSchemas.get(family);
}

export const familyIds = () => Object.keys(FAMILIES);

export interface Validation {
  /** Schema problems with their paths. */
  issues: { path: (string | number)[]; message: string }[];
  /** The engine refused the (schema-valid) ruleset. */
  engineError?: string;
  game?: AnyGame;
  /** The ruleset with defaults filled in. */
  parsed?: unknown;
}

export function validateRules(family: string, rules: unknown): Validation {
  const r = getFamily(family).schema.safeParse(rules);
  if (!r.success) return { issues: r.error.issues.map((i) => ({ path: i.path as (string | number)[], message: i.message })) };
  try {
    return { issues: [], game: getFamily(family).create(r.data), parsed: r.data };
  } catch (e) {
    return { issues: [], engineError: (e as Error).message, parsed: r.data };
  }
}

/** The start position after any opening chance (deals, trump draw), from a fixed seed. */
export function sampleStart(game: AnyGame, seed = 1): { state: unknown; chancePlies: number } {
  const rng = makeRng(deriveSeed(seed, 0));
  let s = game.initialState(), n = 0;
  while (game.actor(s) === "chance" && n < 2000) { s = game.applyMove(s, sampleChance(game, s, rng)); n++; }
  return { state: s, chancePlies: n };
}

export interface Sanity {
  games: { plies: number; reason: string; winner: number | null }[];
  /** Games stopped by a limit on their steps: the rules may not always end. */
  capped: number;
  /** Those of them that a game stopped itself, because a turn didn't end. */
  endless: number;
  /** Duplicate move texts (saved games could not be replayed). */
  collisions: string[];
  ms: number;
}

/** A few random playouts: do games end, and are move texts unique? (A conformance check, not a metric.) */
export function sanityCheck(game: AnyGame, games = 8, maxPlies = game.maxPlies ?? DEFAULT_MAX_PLIES): Sanity {
  const t0 = performance.now();
  const agents = new Array(game.numPlayers).fill(randomAgent);
  const out = Array.from({ length: games }, (_, g) => {
    const r = playGame(game, agents, 9000 + g, { maxPlies });
    return { plies: r.plies, reason: r.reason, winner: r.winner };
  });
  const ended = (reason: string) => out.filter((g) => g.reason === reason).length, endless = ended("step-limit");
  return {
    games: out, capped: ended("safety-cap") + endless, endless,
    collisions: moveTextCollisions(game, 77, 3, 300), ms: performance.now() - t0,
  };
}
