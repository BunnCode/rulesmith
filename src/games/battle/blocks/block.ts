import type { z } from "zod";
import type { Words } from "../format.js";
import { abilities } from "./abilities.js";
import { changes } from "./changes.js";
import { conditions } from "./conditions.js";
import { costs } from "./costs.js";
import { effects } from "./effects.js";
import { events } from "./events.js";
import { picks } from "./picks.js";

/**
 * The building blocks of the `battle` format. Every word that cards, keywords, phases and game
 * rules are written with is one `Block`; schemas, messages and the help page are made from them.
 */
export type Group = "ability" | "play" | "effect" | "event" | "change" | "condition" | "cost" | "pick";

export interface Block {
  group: Group;
  /** The JSON key, or the text itself if it stands `alone`; for a block with `own`, a description. */
  word: string;
  /** The key isn't `word` but any of these words of the game (a field of `Words`). */
  own?: "kinds" | "numbers";
  /** The word is the whole value, as in `"to": "this"`. */
  alone?: true;
  /** One line for the help page and the editor. */
  text: string;
  /** What stands after the word; the word itself if it stands alone. */
  value(w: Words): z.ZodType;
  /** The other keys beside it. */
  fields?(w: Words): Record<string, z.ZodType>;
}

/** In the order of the spec's appendix. */
export const BLOCKS: Block[] = [...abilities, ...effects, ...events, ...changes, ...conditions, ...costs, ...picks];

export function blocksOf(group: Group): Block[] {
  return BLOCKS.filter((b) => b.group === group);
}
