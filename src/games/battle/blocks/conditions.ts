import { z } from "zod";
import type { Block } from "./block.js";
import { eventSays } from "./events.js";
import { compared, said } from "./words.js";

export const conditions: Block[] = [
  {
    group: "condition", word: "count", text: "There are this many of these cards",
    value: (w) => w.schema.filter,
    fields: (w) => ({ atLeast: w.schema.amount }),
    say: (node, t) => {
      const { of, ...filter } = node.count;                                        // whose cards: said by the verb
      const have = of === "you" ? "you have" : of === "opponent" ? "the opponent has" : "there are";
      return `${have} ${t.amount(node.atLeast)} or more ${t.filter(filter, true)}`;
    },
  },
  {
    group: "condition", word: "happened", text: "This happened this turn",
    value: (w) => w.schema.event,
    fields: () => ({ who: z.enum(["you", "opponent"]).optional() }),
    say: (node, t) => eventSays(node.happened, t, node),
  },
  {
    group: "condition", word: "you", text: "Your life or resources are like this", value: (w) => w.schema.player,
    say: (node) => `you have ${said(node.you).map((what) => compared(node.you[what], what)).join(" and ")}`,
  },
];
