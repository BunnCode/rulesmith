import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { mergeFiles } from "../../games/battle/files.js";
import { TEMPLATES } from "../../games/battle/templates.js";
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
  /** A local file that can't be read, so that its cards are unknown. */
  unreadable?: string;
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
/** A card's name without what scenarios add to say which card: "P2 " and " #2". */
const bare = (s: string) => s.trim().replace(/^P[12] /, "").replace(/ #\d+$/, "");

const committed = new Set(Object.values(TEMPLATES).flatMap((t) => Object.keys(t.cards)));

function localCards(root: string): LocalCards {
  const out: LocalCards = { cards: new Map() };
  const dir = join(root, "rulesets", "battle");
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    // Git on Windows ignores "Local-x" too, so it may well hold real cards.
    if (!isLocalName(entry.name.toLowerCase()) || !(entry.isDirectory() || entry.name.endsWith(".json"))) continue;
    const path = join(dir, entry.name);
    const files = entry.isDirectory() ? readFolder(path) : [{ path: "rules.json", text: readFileSync(path, "utf8") }];
    const { rules, origin } = mergeFiles(files);
    for (const name of Object.keys(rules.cards)) {
      if (!committed.has(name)) out.cards.set(name, entry.name);
    }
    const lost = origin.lost?.includes("cards") ? "rules.json" : undefined;
    const broken = lost ?? origin.unread.find((p) => (p === "rules.json" || p.startsWith("cards/")) && files.some((f) => f.path === p));
    if (broken) out.unreadable = `${entry.name}/${broken}`;
  }
  return out;
}

/** Every text in a value, keys included, and the names that stand under a "cards" key. */
function textsIn(value: unknown): { texts: string[]; cards: string[] } {
  const texts: string[] = [], cards: string[] = [];
  const walk = (v: unknown): void => {
    if (typeof v === "string") texts.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (isObject(v)) {
      for (const [key, inner] of Object.entries(v)) {
        texts.push(key);
        if (key === "cards" && isObject(inner)) cards.push(...Object.keys(inner));
        walk(inner);
      }
    }
  };
  walk(value);
  return { texts, cards };
}

/**
 * A name of several words is found anywhere in a text; a single word only where it is the whole text,
 * and in its capitals, because a card may share a word with the format ("draw").
 */
function holds(texts: string[], name: string): boolean {
  if (!name.includes(" ")) return texts.some((t) => bare(t) === name);
  const within = new RegExp(`(?<![\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u");
  return texts.some((t) => within.test(t));
}

/**
 * Why `value` must stay out of git, else null. While a local file can't be read, any card that no
 * built-in game has may be one of its cards.
 */
export function privateReason(root: string, value: unknown): string | null {
  const local = localCards(root);
  const { texts, cards } = textsIn(value);
  for (const [name, from] of local.cards) {
    if (holds(texts, name)) return `"${name}" comes from ${from}, which must stay out of git.`;
  }
  const unknown = local.unreadable && cards.find((c) => c !== "$schema" && c !== "note" && !committed.has(bare(c)));
  return unknown ? `${local.unreadable} can't be read, so "${unknown}" may be one of its cards, which must stay out of git.` : null;
}
