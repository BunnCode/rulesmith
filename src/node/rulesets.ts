import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { checkBattle, issueText, nearest, type Origin } from "../games/battle/check.js";
import { mergeFiles, parseText, type FileText } from "../games/battle/files.js";
import { getFamily, resolveRules } from "../games/registry.js";

/**
 * A game's folder on disk: `rules.json` and the files in `cards/`, `decks/` and `scenarios/`, sorted by path.
 * What can't be read comes with its `problem`, for `mergeFiles` to report.
 */
export function readFolder(dir: string): FileText[] {
  const failed = (path: string, e: unknown): FileText =>
    ({ path, text: "", problem: `this can't be read (${(e as NodeJS.ErrnoException).code})` });
  const read = (path: string): FileText => {
    try { return { path, text: readFileSync(join(dir, path), "utf8").replaceAll("\r\n", "\n") }; }
    catch (e) { return failed(path, e); }
  };
  const inFolder = (part: string): FileText[] => {
    if (!existsSync(join(dir, part))) return [];
    try { return readdirSync(join(dir, part)).filter((f) => f.endsWith(".json")).map((f) => read(`${part}/${f}`)); }
    catch (e) { return [failed(`${part}/`, e)]; }
  };
  const rules = existsSync(join(dir, "rules.json")) ? [read("rules.json")] : [];
  return [...rules, ...["cards", "decks", "scenarios"].flatMap(inFolder)].sort((a, b) => (a.path < b.path ? -1 : 1));
}

export const isFolder = (path: string) => !!statSync(path, { throwIfNoEntry: false })?.isDirectory();

/**
 * Where a battle game may be that a command names, in the order to look. A name is a saved game's first, so
 * that a folder which happens to be called the same is never taken for it; anything with a slash is a path.
 */
export function placesOf(spec: string, root = "."): string[] {
  const saved = join(root, "rulesets", "battle", spec).replaceAll("\\", "/"), named = [saved, `${saved}.json`];
  return /[\\/]|^\.+$/.test(spec) ? [spec, ...named] : [...named, spec];
}

/**
 * The ruleset that a command names: a preset, a .json file, a game's folder, or a name saved under
 * rulesets/<family>/ (in `root`). Families other than `battle` have no folders and no saved names here.
 */
export function loadRules(family: string, spec: string, root = "."): any {
  // An empty name would be taken for the folder of saved rulesets itself.
  if (!spec) throw new Error("The ruleset's name is empty: give a preset, a .json file, a folder or a saved name");
  if (family !== "battle") return resolveRules(family, spec.endsWith(".json") ? JSON.parse(readFileSync(spec, "utf8")) : spec);
  const { presets } = getFamily(family);
  if (Object.hasOwn(presets, spec)) return resolveRules(family, spec);
  const saved = join(root, "rulesets", family);
  const path = placesOf(spec, root).find((p) => existsSync(p));
  if (path) return isFolder(path) ? loadFolder(path) : loadFile(path);
  const names = existsSync(saved)
    ? readdirSync(saved).filter((f) => f.endsWith(".json") || isFolder(join(saved, f))).map((f) => f.replace(/\.json$/, "")) : [];
  const known = [...new Set([...Object.keys(presets), ...names.sort()])], near = nearest(spec, known);
  throw new Error(`No battle ruleset "${spec}"${near === null ? "." : `; did you mean "${near}"?`} Known: ${known.join(", ")}`);
}

function loadFolder(dir: string) {
  const { rules, origin, problems } = mergeFiles(readFolder(dir));
  // Scenarios aren't part of the ruleset, so the game can be played without them.
  return loadBattle(dir, rules, problems.filter((p) => !String(p.path[0]).startsWith("scenarios/")).map(issueText), origin);
}

function loadFile(file: string) {
  const parsed = parseText(readFileSync(file, "utf8"));
  if (!("value" in parsed)) throw new Error(`${file}, line ${parsed.line}: ${parsed.problem}`);
  return loadBattle(file, withoutSchema(parsed.value), []);
}

/** As from a folder: "$schema" is about the file, not the game. */
function withoutSchema(value: unknown): unknown {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== "$schema"));
}

function loadBattle(from: string, raw: unknown, unreadable: string[], origin?: Origin) {
  const { battle, problems } = checkBattle(raw, origin);
  const all = [...unreadable, ...problems.map(issueText)];
  if (!battle || all.length) throw new Error([`${from} has problems:`, ...all].join("\n"));
  return battle;
}
