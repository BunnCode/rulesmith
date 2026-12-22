import { z } from "zod";
import type { Block } from "./block.js";

const alone = (word: string, text: string, english = word): Block => ({
  group: "pick", word, alone: true, text, value: () => z.literal(word), say: () => english,
});

export const picks: Block[] = [
  {
    group: "pick", word: "target", text: "One that the player chooses as the card is played or the ability is used",
    value: (w) => z.union([z.literal("any"), w.schema.filter]),
    say: (node, t) => (node.target === "any" ? "any target" : `target ${t.filter(node.target)}`),
  },
  {
    group: "pick", word: "each", text: "All cards like this", value: (w) => w.schema.filter,
    say: (node, t) => `${node.each.of ? "" : "all "}${t.filter(node.each, true)}`,
  },
  alone("this", "The card that this stands on"),
  alone("it", "What the last effect or choice dealt with"),
  alone("you", "The player whose card this is"),
  alone("opponent", "The other player", "the opponent"),
];
