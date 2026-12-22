import { z } from "zod";
import type { Block } from "./block.js";

export const effects: Block[] = [
  {
    group: "effect", word: "damage", text: "Deal this much damage to something",
    value: (w) => w.schema.amount,
    fields: (w) => ({ to: w.schema.pick }),
  },
  { group: "effect", word: "gainLife", text: "Gain this much life", value: (w) => w.schema.amount },
  { group: "effect", word: "draw", text: "Draw this many cards", value: (w) => w.schema.amount },
  { group: "effect", word: "create", text: "Put a new card with this name into play", value: (w) => w.schema.card },
  { group: "effect", word: "destroy", text: "Destroy something in play", value: (w) => w.schema.pick },
  {
    group: "effect", word: "give", text: "Change something: its numbers or its keywords",
    value: (w) => w.schema.changes,
    fields: (w) => ({ to: w.schema.pick, until: z.enum(["endOfTurn"]).optional() }),
  },
  { group: "effect", word: "ready", text: "Ready something, so that it can be used again", value: (w) => w.schema.pick },
];
