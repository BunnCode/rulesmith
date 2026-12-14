import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_BRIEF, parseBrief, type Brief } from "../analysis/brief.js";
import { parseExperiment, type Experiment } from "../experiments/experiment.js";

export const EXPERIMENTS_DIR = "experiments";
export const BRIEFS_DIR = "briefs";

/** Load an experiment by name (experiments/<name>.json) or by path. Returns it parsed and as written. */
export function loadExperiment(nameOrPath: string): { exp: Experiment; raw: unknown } {
  const path = nameOrPath.endsWith(".json") ? nameOrPath : join(EXPERIMENTS_DIR, `${nameOrPath}.json`);
  if (!existsSync(path)) throw new Error(`No experiment ${path}; have: ${listExperiments().join(", ")}`);
  const raw = JSON.parse(readFileSync(path, "utf8"));
  try {
    return { exp: parseExperiment(raw), raw };
  } catch (e) {
    throw new Error(`${path}: ${(e as Error).message}`);
  }
}

export function listExperiments(): string[] {
  return existsSync(EXPERIMENTS_DIR)
    ? readdirSync(EXPERIMENTS_DIR).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5))
    : [];
}

/** A brief by name ("default" is built in; others are briefs/<name>.json), by path, or inline. */
export function loadBrief(ref: string | object): Brief {
  if (typeof ref !== "string") return parseBrief(ref);
  if (ref === "default") return DEFAULT_BRIEF;
  const path = ref.endsWith(".json") ? ref : join(BRIEFS_DIR, `${ref}.json`);
  if (!existsSync(path)) throw new Error(`No brief ${path}`);
  try {
    return parseBrief(JSON.parse(readFileSync(path, "utf8")));
  } catch (e) {
    throw new Error(`${path}: ${(e as Error).message}`);
  }
}
