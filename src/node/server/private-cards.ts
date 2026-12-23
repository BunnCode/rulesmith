import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { mergeFiles, type FileText } from "../../games/battle/files.js";
import { schemaFiles } from "../../experiments/json-schemas.js";
import { FAMILIES } from "../../games/registry.js";
import { readFolder } from "../rulesets.js";

/**
 * Real cards are local test data: they live in `rulesets/battle/local-*`, which git ignores, and
 * nothing that git sees may hold one (CLAUDE.md, "Content rule"). This finds such a card in what
 * is about to be written. A card that a built-in game also has is no secret.
 */

export const isLocalName = (name: string): boolean => name.startsWith("local-");

interface LocalCards {
  /** Card name → the folder or file it comes from. */
  cards: Map<string, string>;
  /** A local file or folder that can't be read, so that its cards are unknown. */
  unreadable?: string;
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const tidy = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim();
/** How two names are compared: without regard to capitals and repeated spaces. */
const key = (s: string) => tidy(s).toLowerCase();
/** A name of a file, a game, an experiment…: there "-", "_" and "." stand for spaces. */
const spaced = (s: string) => tidy(s.replace(/[-_.]+/g, " "));
/** A card's name without what scenarios add to say which card: "P2 " and " #2". */
const bare = (s: string) => tidy(s).replace(/^P[12] /, "").replace(/ #\d+$/, "");

const builtIn = Object.values(FAMILIES).flatMap((f) => Object.values(f.presets)) as { name?: unknown; cards?: unknown; decks?: unknown }[];
const namesUnder = (v: unknown): string[] => (isObject(v) ? Object.keys(v) : []);
const committed = new Set(builtIn.flatMap((game) => namesUnder(game.cards)).map(key));

/** A letter or a digit: what a name may not run into to count as a word of its own. */
const WORD = "[\\p{L}\\p{M}\\p{N}]";

function asWords(name: string): string {
  const inWord = new RegExp(WORD, "u");
  const before = inWord.test(name[0]) ? `(?<!${WORD})` : "", after = inWord.test(name.at(-1)!) ? `(?!${WORD})` : "";
  return `${before}${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}${after}`;
}

/**
 * The built-in games' names of several words. A one-word name is not looked for inside them: a local
 * card "Guard" is not meant by a built-in "Ash Guard".
 */
const builtInPhrases = new RegExp(
  builtIn.flatMap((game) => [String(game.name ?? ""), ...namesUnder(game.cards), ...namesUnder(game.decks)])
    .map(tidy).filter((n) => n.includes(" ")).map(asWords).join("|"), "giu");

/**
 * Whether a text holds a card's name. The whole text, and a name of several words anywhere, in any
 * capitals; a one-word name within a longer text only in its own, because a card may share a word
 * with ordinary text ("draw").
 */
function finder(name: string): (text: string) => boolean {
  const several = name.includes(" "), whole = key(name);
  const within = new RegExp(asWords(name), several ? "iu" : "u");
  return (text) => key(text) === whole || within.test(several ? text : text.replace(builtInPhrases, "|"));
}

/** A `local-*` entry's files, or null for a file that isn't a ruleset. */
function filesOf(path: string): FileText[] | null {
  const stat = statSync(path);                       // follows a link, as the library does
  if (stat.isDirectory()) return readFolder(path);
  return path.endsWith(".json") ? [{ path: "rules.json", text: readFileSync(path, "utf8") }] : null;
}

function localCards(root: string): LocalCards {
  const out: LocalCards = { cards: new Map() };
  const dir = join(root, "rulesets", "battle");
  if (!statSync(dir, { throwIfNoEntry: false })) return out;
  for (const entry of readdirSync(dir)) {
    // Git on Windows ignores "Local-x" too, so it may well hold real cards.
    if (!isLocalName(entry.toLowerCase())) continue;
    let files: FileText[] | null;
    try { files = filesOf(join(dir, entry)); }
    catch { out.unreadable = entry; continue; }      // e.g. a link that leads nowhere
    if (!files) continue;
    const { rules, origin } = mergeFiles(files);
    for (const name of Object.keys(rules.cards)) {
      if (tidy(name) && !committed.has(key(name))) out.cards.set(tidy(name), entry);
    }
    const lost = origin.lost?.includes("cards") ? "rules.json" : undefined;
    const broken = lost ?? origin.unread.find((p) => (p === "rules.json" || p.startsWith("cards/")) && files.some((f) => f.path === p));
    if (broken) out.unreadable = `${entry}/${broken}`;
  }
  return out;
}

/** Every text in a value, keys included, and the names that stand under a "cards" key. */
function textsIn(value: unknown): { texts: string[]; cards: string[] } {
  const texts: string[] = [], cards: string[] = [];
  const walk = (v: unknown): void => {
    if (typeof v === "string") texts.push(tidy(v));
    else if (Array.isArray(v)) v.forEach(walk);
    else if (isObject(v)) {
      for (const [name, inner] of Object.entries(v)) {
        texts.push(tidy(name));
        if (name === "cards") cards.push(...namesUnder(inner));
        walk(inner);
      }
    }
  };
  walk(value);
  return { texts, cards };
}

let words: Set<string> | undefined;
/**
 * The words that our own files are written with, in small letters as they stand there: those of the schemas, and what the
 * built-in games call their types, numbers and so on. A local card "Draw" isn't meant by them.
 */
function ownWords(): Set<string> {
  if (words) return words;
  const out: string[] = builtIn.flatMap((game) => textsIn(game).texts);
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (!isObject(v)) return;
    out.push(...namesUnder(v.properties), ...[v.enum, v.const].flat().filter((x) => typeof x === "string"));
    Object.values(v).forEach(walk);
  };
  Object.values(schemaFiles()).forEach((text) => walk(JSON.parse(text)));
  return words = new Set(out.filter((word) => /^\p{Ll}/u.test(word)));
}

/**
 * Why `value`, written under `names`, must stay out of git, else null. While a local file can't be
 * read, any card that no built-in game has may be one of its cards.
 */
export function privateReason(root: string, value: unknown, names: string[]): string | null {
  const local = localCards(root);
  const { texts, cards } = textsIn(value), known = ownWords();
  // "draw" is the effect, unless it stands where a card does.
  const telling = [...texts.filter((text) => !known.has(text)), ...cards.map(tidy)];
  const written = names.map(spaced);
  for (const [name, from] of local.cards) {
    const inName = spaced(name);
    if (telling.some(finder(name)) || (inName && written.some(finder(inName)))) return `"${name}" comes from ${from}, which must stay out of git.`;
  }
  const unknown = local.unreadable && cards.find((c) => c !== "$schema" && c !== "note" && !committed.has(key(bare(c))));
  return unknown ? `${local.unreadable} can't be read, so "${unknown}" may be one of its cards, which must stay out of git.` : null;
}
