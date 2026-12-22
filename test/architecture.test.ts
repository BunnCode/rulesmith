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

/** Every name that a game in rulesets/battle gives: of itself, its cards, decks, keywords and verbs. Local games too. */
function battleNames(): string[] {
  const root = "rulesets/battle";
  if (!existsSync(root)) return [];
  const keys = (v: unknown) => Object.keys(v ?? {}).filter((k) => k !== "note" && k !== "$schema");
  return [...new Set(readdirSync(root).map((f) => join(root, f)).filter((d) => statSync(d).isDirectory()).flatMap((d) => {
    const { rules } = mergeFiles(readFolder(d));
    return [...(typeof rules.name === "string" ? [rules.name] : []), ...[rules.cards, rules.decks, rules.keywords, rules.verbs].flatMap(keys)];
  }))];
}

/** A name of several words may stand nowhere; a single word is also plain English, so only quoted. */
function names(text: string, name: string): boolean {
  const exact = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(/\s/.test(name) ? `(?<![\\p{L}\\p{N}])${exact}(?![\\p{L}\\p{N}])` : `["'\`]${exact}["'\`]`, "iu").test(text);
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
    const all = battleNames();
    expect(all).toContain("Ember Arena");
    const code = files("src/games/battle").filter((f) => !f.endsWith("templates.ts")).map((f) => [f, readFileSync(f, "utf8")]);
    expect(all.flatMap((name) => code.filter(([, text]) => names(text, name)).map(([f]) => `${f}: ${name}`))).toEqual([]);
  });
});
