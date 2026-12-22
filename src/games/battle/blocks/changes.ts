import { z } from "zod";
import type { Block } from "./block.js";

export const changes: Block[] = [
  {
    group: "change", word: "a number of the game", own: "numbers", text: "Add this much to the number (less than 0 takes away)",
    value: () => z.number().int().min(-1000).max(1000),
  },
  { group: "change", word: "keywords", text: "It also has these keywords", value: (w) => z.array(w.schema.keyword) },
];
