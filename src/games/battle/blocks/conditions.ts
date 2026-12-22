import { z } from "zod";
import type { Block } from "./block.js";

export const conditions: Block[] = [
  {
    group: "condition", word: "count", text: "There are this many of these cards",
    value: (w) => w.schema.filter,
    fields: (w) => ({ atLeast: w.schema.amount }),
  },
  {
    group: "condition", word: "happened", text: "This happened this turn",
    value: (w) => w.schema.event,
    fields: () => ({ who: z.enum(["you", "opponent"]).optional() }),
  },
  { group: "condition", word: "you", text: "Your life or resources are like this", value: (w) => w.schema.player },
];
