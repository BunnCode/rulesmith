import { existsSync, mkdirSync, readdirSync, rmdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { checkBattle, issueText, type Issue } from "../../games/battle/check.js";
import { layOut, mergeFiles, parseText, type FileText } from "../../games/battle/files.js";
import { TEMPLATES } from "../../games/battle/templates.js";
import { readFolder } from "../rulesets.js";
import { HttpError } from "./http.js";
import { isLocalName, privateReason } from "./private-cards.js";

/**
 * A `battle` game as a folder, `rulesets/battle/<name>/`, edited in the app and by hand at the
 * same time. So a save never overwrites a change made on disk since the game was opened, checks
 * the whole game before the first write, and stays inside the game's folder.
 */

/** The built-in games' folders lie in the tool's own repo, wherever the library is. */
const BUILT_IN = fileURLToPath(new URL("../../../rulesets/battle/", import.meta.url));

const PATH = /^(rules\.json|(cards|decks|scenarios)\/[\w.-]+\.json)$/;
const FilePath = z.string().regex(PATH, "a game's files are rules.json and .json files in cards/, decks/ and scenarios/ (letters, digits, _ . - only)");
const Files = z.array(z.strictObject({ path: FilePath, text: z.string(), problem: z.string().optional() }));
const SaveSchema = z.strictObject({ files: Files, base: Files.nullable() });

/** Windows takes "Name" and "name." for the folder of "name". */
export const isBuiltIn = (name: string): boolean => Object.hasOwn(TEMPLATES, name.toLowerCase().replace(/\.+$/, ""));

function checkGameName(name: string): void {
  if (name.startsWith(".") || name.endsWith(".")) throw new HttpError(400, `invalid name "${name}": it can't start or end with a dot`);
}

export const isFolder = (path: string): boolean => !!statSync(path, { throwIfNoEntry: false })?.isDirectory();

export const builtInFiles = (name: string): FileText[] => readFolder(join(BUILT_IN, name));

/** A folder's files as one ruleset, with everything that is wrong with the files and the game. */
export function lookAt(files: FileText[]): { rules: any; problems: Issue[] } {
  const { rules, origin, problems } = mergeFiles(files);
  return { rules, problems: [...problems, ...checkBattle(rules, origin).problems] };
}

/** What the library's list shows of a folder. */
export function folderSummary(dir: string): { title?: string; mtime: number; error?: string } {
  const files = readFolder(dir), { rules, problems } = lookAt(files);
  // Scenarios aren't part of the ruleset, so the game can be played without them.
  const first = problems.find((p) => !String(p.path[0]).startsWith("scenarios/"));
  const times = files.map((f) => statSync(join(dir, f.path), { throwIfNoEntry: false })?.mtimeMs ?? 0);
  return {
    title: typeof rules.name === "string" ? rules.name : undefined,
    mtime: Math.max(statSync(dir).mtimeMs, ...times),
    error: first && issueText(first),
  };
}

/**
 * Save a game. `base` holds the files as they were opened, null for a new game. Only files whose
 * text changed are written, in the one layout; a file of `base` that `files` lacks is deleted.
 */
export function saveFolder(root: string, name: string, body: unknown): { name: string; files: FileText[] } {
  checkGameName(name);
  if (isBuiltIn(name)) throw new HttpError(409, `"${name}" is a built-in preset; save under another name`);
  const request = SaveSchema.safeParse(body);
  if (!request.success) {
    const { path, message } = request.error.issues[0];
    const [list, i] = path;
    const named = i === undefined ? undefined : (body as any)[list as string][i as number]?.path;
    throw new HttpError(400, `${named === undefined ? path.join(".") || "body" : JSON.stringify(named)}: ${message}`);
  }
  const { base } = request.data;
  const files = [...request.data.files].sort((a, b) => (a.path < b.path ? -1 : 1));
  if (new Set(files.map((f) => f.path.toLowerCase())).size < files.length) throw new HttpError(400, "a file is listed twice");

  const dir = join(root, "rulesets", "battle", name);
  if (!base && (existsSync(dir) || existsSync(`${dir}.json`))) {
    throw new HttpError(409, `there is already a battle ruleset "${name}"; save under another name`);
  }
  const disk = new Map((base ? readFolder(dir) : []).map((f) => [f.path, f.text]));
  const opened = new Map((base ?? []).map((f) => [f.path, f.text]));
  const changed = [...new Set([...disk.keys(), ...opened.keys()])].sort().find((p) => disk.get(p) !== opened.get(p));
  if (changed) throw new HttpError(409, `${changed} has changed on disk since you opened it. Reload it, or save your version under another name.`);

  const { rules, problems } = lookAt(files);
  if (problems.length) throw new HttpError(422, ["the game has problems:", ...problems.map(issueText)].join("\n"));
  // Every file parses, or it would be a problem.
  const values = files.map((f) => (parseText(f.text) as { value: unknown }).value);
  if (!isLocalName(name)) {
    // The merged rules hold the cards under "cards"; the files also have the scenarios.
    const why = privateReason(root, [rules, values]);
    if (why) throw new HttpError(422, `${why} Start the copy's name with "local-".`);
  }

  const writes = files.flatMap((f, i) => {
    if (f.text === opened.get(f.path)) return [];
    const text = layOut(f.path, values[i]);
    return text === disk.get(f.path) ? [] : [{ path: f.path, text }];
  });
  const kept = new Set(files.map((f) => f.path));
  // Deleted first: a file renamed only in its capitals is one file to Windows.
  for (const path of opened.keys()) if (!kept.has(path)) unlinkSync(join(dir, path));
  mkdirSync(dir, { recursive: true });
  for (const { path, text } of writes) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return { name, files: readFolder(dir) };
}

/** Delete a game's folder, unless it holds anything that isn't the game's (a repository, notes…). */
export function deleteFolder(root: string, name: string): void {
  checkGameName(name);
  if (isBuiltIn(name)) throw new HttpError(409, `"${name}" is a built-in preset and can't be deleted`);
  const dir = join(root, "rulesets", "battle", name);
  const files: string[] = [], folders: string[] = [];
  const other = (path: string) => new HttpError(409, `${name} holds more than the game's files (${path}); delete the folder yourself`);
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name === "rules.json") files.push(entry.name);
    else if (entry.isDirectory() && ["cards", "decks", "scenarios"].includes(entry.name)) {
      folders.push(entry.name);
      for (const inner of readdirSync(join(dir, entry.name), { withFileTypes: true })) {
        if (!inner.isFile() || !inner.name.endsWith(".json")) throw other(`${entry.name}/${inner.name}`);
        files.push(`${entry.name}/${inner.name}`);
      }
    } else throw other(entry.name);
  }
  for (const path of files) unlinkSync(join(dir, path));
  for (const path of folders) rmdirSync(join(dir, path));
  rmdirSync(dir);
}
