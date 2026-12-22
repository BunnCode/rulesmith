import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { mergeFiles } from "../src/games/battle/files.js";
import { readFolder } from "../src/node/rulesets.js";

/**
 * The engine must run unchanged in the browser (the app plays, validates and replays
 * games with it). Only src/node (worker pool, app server) and src/cli may use Node APIs.
 * The app (src/app) is browser code too, and reaches the server only over HTTP.
 */
const BROWSER_SAFE = ["src/core", "src/agents", "src/sim", "src/games", "src/experiments", "src/analysis", "src/app"];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx|mjs|js)$/.test(p) ? [p] : [];
  });
}

/** A game of rulesets/battle and the names it gives. Local games (`local-*`) hold real cards, whose names are never printed. */
interface NamedGame { folder: string; local: boolean; unreadable: boolean; cards: string[]; keywords: string[]; names: string[] }

function battleGames(): NamedGame[] {
  const root = "rulesets/battle";
  if (!existsSync(root)) return [];
  const keys = (v: unknown) => Object.keys(v ?? {}).filter((k) => k !== "note" && k !== "$schema");
  return readdirSync(root).filter((folder) => statSync(join(root, folder)).isDirectory()).map((folder) => {
    const { rules, problems } = mergeFiles(readFolder(join(root, folder)));
    const cards = keys(rules.cards), keywords = keys(rules.keywords);
    const names = [...(typeof rules.name === "string" ? [rules.name] : []), ...cards, ...keys(rules.decks), ...keywords, ...keys(rules.verbs)];
    return { folder, local: folder.startsWith("local-"), unreadable: problems.length > 0, cards, keywords, names };
  });
}

/** A name of several words may stand nowhere; a single word is also plain English, so only quoted. */
function names(text: string, name: string): boolean {
  const exact = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(/\s/.test(name) ? `(?<![\\p{L}\\p{N}])${exact}(?![\\p{L}\\p{N}])` : `["'\`]${exact}["'\`]`, "iu").test(text);
}

/** Where code (file, text) names something of a game. A local game's name is given by its place in the list only. */
function offendersIn(games: NamedGame[], code: [string, string][]): string[] {
  return games.flatMap((game) => game.names.flatMap((name, i) => code.filter(([, text]) => names(text, name))
    .map(([file]) => `${file}: ${game.local ? `${game.folder} #${i}` : name}`)));
}

describe("architecture", () => {
  it("engine code does not import Node APIs", () => {
    const offenders = BROWSER_SAFE.flatMap(files).filter((f) =>
      /from\s+["']node:|require\(|from\s+["'](fs|path|os|child_process|worker_threads)["']|\bprocess\./.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });

  it("engine code never uses Math.random (all randomness must be seeded)", () => {
    const offenders = BROWSER_SAFE.flatMap(files).filter((f) => /Math\.random\s*\(/.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });

  it("the app imports server code only as types", () => {
    const offenders = files("src/app").filter((f) =>
      /^import\s+(?!type\b)[^;]*from\s+["'][./]*\/(node|cli)\//m.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });

  it("the battle engine names no card, deck, game, keyword or verb", () => {
    const games = battleGames(), committed = games.filter((g) => !g.local);
    expect(games.filter((g) => g.unreadable).map((g) => `${g.folder} has files with problems`)).toEqual([]);
    // Without these the test could pass for lack of names.
    expect(committed.some((g) => g.cards.includes("Fire Dart"))).toBe(true);
    expect(committed.some((g) => g.keywords.includes("swift"))).toBe(true);
    const code = files("src/games/battle").filter((f) => !f.endsWith("templates.ts")).map((f): [string, string] => [f, readFileSync(f, "utf8")]);
    expect(offendersIn(games, code)).toEqual([]);
  });

  it("the name test gives a local game's names by folder and number only", () => {
    const game = (folder: string, name: string): NamedGame =>
      ({ folder, local: folder.startsWith("local-"), unreadable: false, cards: [name], keywords: [], names: ["Unused Name", name] });
    const code: [string, string][] = [["a.ts", "// the Made Up Card"], ["b.ts", 'const x = "madeword";'], ["c.ts", "madeword"]];
    expect(offendersIn([game("local-x", "Made Up Card"), game("open", "madeword")], code)).toEqual(["a.ts: local-x #1", "b.ts: madeword"]);
  });
});
