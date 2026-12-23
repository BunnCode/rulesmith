import { accessSync, constants, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { checkBattle, issueText, type Issue } from "../../games/battle/check.js";
import { layOut, mergeFiles, parseText, type FileText } from "../../games/battle/files.js";
import { TEMPLATES } from "../../games/battle/templates.js";
import { readFolder } from "../rulesets.js";
import { isArtFile } from "./card-art.js";
import { HttpError } from "./http.js";
import { isLocalName, privateReason } from "./private-cards.js";

/**
 * A `battle` game as a folder, `rulesets/battle/<name>/`, edited in the app and by hand at the
 * same time. So a save never overwrites a change made on disk since the game was opened, checks
 * the whole game before the first write, and stays inside the game's folder. A game saved as one
 * file, `rulesets/battle/<name>.json`, is edited the same way, as its `rules.json`, and stays one file.
 */

/** The built-in games' folders lie in the tool's own repo, wherever the library is. */
const BUILT_IN = fileURLToPath(new URL("../../../rulesets/battle/", import.meta.url));

const PATH = /^(rules\.json|(cards|decks|scenarios)\/[\w.-]+\.json)$/;
const FilePath = z.string().regex(PATH, "a game's files are rules.json and .json files in cards/, decks/ and scenarios/ (letters, digits, _ . - only)");
const Files = z.array(z.strictObject({ path: FilePath, text: z.string(), problem: z.string().optional() }));
const SaveSchema = z.strictObject({ files: Files, base: Files.nullable() });

/** Windows takes "Name" and "name." for the folder of "name". */
export const isBuiltIn = (name: string): boolean => Object.hasOwn(TEMPLATES, name.toLowerCase().replace(/\.+$/, ""));

function checkDots(name: string): void {
  if (name.startsWith(".") || name.endsWith(".")) throw new HttpError(400, `invalid name "${name}": it can't start or end with a dot`);
}

/** What a game may be saved as. */
export function checkGameName(name: string): void {
  checkDots(name);
  // "x.json" would be taken for the file of a game "x".
  if (name.toLowerCase().endsWith(".json")) throw new HttpError(400, `invalid name "${name}": a game's name can't end in .json`);
}

export const isFolder = (path: string): boolean => !!statSync(path, { throwIfNoEntry: false })?.isDirectory();

export const isFile = (path: string): boolean => !!statSync(path, { throwIfNoEntry: false })?.isFile();

/** A game saved as one file, as the files of a game. */
export const singleFile = (path: string): FileText[] => [{ path: "rules.json", text: readFileSync(path, "utf8").replaceAll("\r\n", "\n") }];

/** Files that were made by hand under a name that a save refuses. */
export const misnamed = (files: FileText[]): Issue[] => files.filter((f) => !PATH.test(f.path)).map((f) => ({
  path: [f.path], place: f.path, message: "the game can't be saved while a file has this name: use letters, digits, _ . - only",
}));

export const builtInFolder = (name: string): string => join(BUILT_IN, name);

export const builtInFiles = (name: string): FileText[] => readFolder(builtInFolder(name));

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

  const dir = join(root, "rulesets", "battle", name), single = `${dir}.json`;
  if (!base && (existsSync(dir) || existsSync(single))) {
    throw new HttpError(409, `there is already a battle ruleset "${name}"; save under another name`);
  }
  const oneFile = !!base && !isFolder(dir) && isFile(single);
  const read = () => (oneFile ? singleFile(single) : readFolder(dir));
  /** Where a file of the game lies on disk. */
  const at = (path: string) => (oneFile ? single : join(dir, path));
  const disk = new Map((base ? read() : []).map((f) => [f.path, f.text]));
  const opened = new Map((base ?? []).map((f) => [f.path, f.text]));
  const changed = [...new Set([...disk.keys(), ...opened.keys()])].sort().find((p) => disk.get(p) !== opened.get(p));
  if (changed) throw new HttpError(409, `${changed} has changed on disk since you opened it. Reload it, or save your version under another name.`);

  if (oneFile && (files.length !== 1 || files[0].path !== "rules.json")) {
    throw new HttpError(422, `"${name}" is one file (${name}.json), so it holds rules.json and no other file. Saving under another name makes a folder.`);
  }
  const { rules, problems } = lookAt(files);
  if (problems.length) throw new HttpError(422, ["the game has problems:", ...problems.map(issueText)].join("\n"));
  // Every file parses, or it would be a problem.
  const values = files.map((f) => (parseText(f.text) as { value: unknown }).value);
  if (!isLocalName(name)) {
    // The merged rules hold the cards under "cards"; the files also have the scenarios.
    const why = privateReason(root, [rules, values], [name, ...files.filter((f) => f.path !== "rules.json").map((f) => basename(f.path, ".json"))]);
    if (why) throw new HttpError(422, `${why} Start the copy's name with "local-".`);
  }

  const writes = files.flatMap((f, i) => {
    if (f.text === opened.get(f.path)) return [];
    const text = layOut(f.path, values[i]);
    return text === disk.get(f.path) ? [] : [{ path: f.path, text }];
  });
  const kept = new Set(files.map((f) => f.path));
  const removed = [...opened.keys()].filter((path) => !kept.has(path));
  // A file renamed only in its capitals is one file to Windows: it is renamed, not deleted.
  const renamed = new Map(removed.flatMap((from) => {
    const to = files.find((f) => f.path.toLowerCase() === from.toLowerCase())?.path;
    return to ? [[from, to] as const] : [];
  }));
  replaceFiles(writes.map((w) => ({ ...w, target: at(w.path) })), removed.filter((p) => !renamed.has(p)).map((p) => ({ path: p, target: at(p) })),
    [...renamed].map(([from, to]) => ({ path: from, from: at(from), target: at(to) })));
  return { name, files: read() };
}

/** Beside its target until it takes its place. Not .json, so it is never read as part of a game. */
const temporary = (target: string) => `${target}.saving`;

/**
 * Write, rename and delete so that a failure leaves as little changed as possible: first what may
 * not be changed is found, then every new text is written beside its file, then the texts take
 * their places, and only then is anything deleted.
 */
function replaceFiles(
  writes: { path: string; target: string; text: string }[],
  removes: { path: string; target: string }[],
  renames: { path: string; from: string; target: string }[],
): void {
  const done: string[] = [], made: string[] = [];
  let path = "";
  try {
    for (const change of [...writes, ...removes]) {
      path = change.path;
      if (existsSync(change.target)) accessSync(change.target, constants.W_OK);
    }
    for (const w of writes) {
      path = w.path;
      makeFolder(dirname(w.target), made);
      writeFileSync(temporary(w.target), w.text);
    }
    for (const r of renames) {
      path = r.path;
      renameSync(r.from, r.target);
      done.push(r.path);
    }
    for (const w of writes) {
      path = w.path;
      renameSync(temporary(w.target), w.target);
      done.push(w.path);
    }
    for (const r of removes) {
      path = r.path;
      unlinkSync(r.target);
      done.push(r.path);
    }
  } catch (e) {
    for (const w of writes) attempt(() => rmSync(temporary(w.target), { force: true }));
    // An empty folder would stand in the way of saving a new game again.
    if (!done.length) for (const folder of made.reverse()) attempt(() => rmdirSync(folder));
    const left = done.length ? `only these were changed: ${done.join(", ")}. Reload the game before you save again` : "nothing was changed";
    throw new HttpError(500, `the game could not be saved (${(e as NodeJS.ErrnoException).code} at ${path}); ${left}.`);
  }
}

/** Makes a folder and those around it that are missing, and adds each to `made` as soon as it is there. */
function makeFolder(path: string, made: string[]): void {
  if (isFolder(path)) return;
  makeFolder(dirname(path), made);
  mkdirSync(path);
  made.push(path);
}

/** For cleaning up after an error: another one must not hide the first. */
function attempt(cleanUp: () => void): void {
  try { cleanUp(); } catch { /* what can't be removed stays */ }
}

/** Delete a game's folder, unless it holds anything that isn't the game's (a repository, notes…). */
export function deleteFolder(root: string, name: string): void {
  checkDots(name);
  if (isBuiltIn(name)) throw new HttpError(409, `"${name}" is a built-in preset and can't be deleted`);
  const dir = join(root, "rulesets", "battle", name);
  const files: string[] = [], folders: string[] = [];
  const other = (path: string) => new HttpError(409, `${name} holds more than the game's files (${path}); delete the folder yourself`);
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name === "rules.json") files.push(entry.name);
    else if (entry.isDirectory() && ["cards", "decks", "scenarios", "art"].includes(entry.name)) {
      folders.push(entry.name);
      for (const inner of readdirSync(join(dir, entry.name), { withFileTypes: true })) {
        const known = entry.name === "art" ? isArtFile(inner.name) : inner.name.endsWith(".json");
        if (!inner.isFile() || !known) throw other(`${entry.name}/${inner.name}`);
        files.push(`${entry.name}/${inner.name}`);
      }
    } else throw other(entry.name);
  }
  for (const path of files) unlinkSync(join(dir, path));
  for (const path of folders) rmdirSync(join(dir, path));
  rmdirSync(dir);
}
