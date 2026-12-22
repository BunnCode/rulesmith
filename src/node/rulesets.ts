import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { FileText } from "../games/battle/files.js";

/** A game's folder on disk: `rules.json` and the files in `cards/`, `decks/` and `scenarios/`, sorted by path. */
export function readFolder(dir: string): FileText[] {
  const inFolder = (part: string) => (existsSync(join(dir, part))
    ? readdirSync(join(dir, part)).filter((f) => f.endsWith(".json")).map((f) => `${part}/${f}`) : []);
  const rules = existsSync(join(dir, "rules.json")) ? ["rules.json"] : [];
  return [...rules, ...["cards", "decks", "scenarios"].flatMap(inFolder)].sort()
    .map((path) => ({ path, text: readFileSync(join(dir, path), "utf8").replaceAll("\r\n", "\n") }));
}
