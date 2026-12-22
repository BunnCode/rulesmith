import { z } from "zod";
import type { Block } from "./block.js";

export const costs: Block[] = [
  {
    group: "cost", word: "a resource of the game", own: "kinds", text: "Pay this many of the resource", value: (w) => w.schema.amount,
    // A game with one kind doesn't need to name it.
    say: (node, t) => {
      const [[kind, n]] = Object.entries(node);
      return t.amount(n) + (t.rules.resources.kinds.length > 1 ? ` ${kind}` : "");
    },
  },
  {
    group: "cost", word: "tap", text: "Tap this card; it must be ready", value: () => z.literal("this"),
    say: () => "tap this",
  },
];
