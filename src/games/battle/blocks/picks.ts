import { z } from "zod";
import type { Block } from "./block.js";

export const picks: Block[] = [
  {
    group: "pick", word: "target", text: "One that the player chooses as the card is played or the ability is used",
    value: (w) => z.union([z.literal("any"), w.schema.filter]),
  },
  { group: "pick", word: "each", text: "All cards like this", value: (w) => w.schema.filter },
];
