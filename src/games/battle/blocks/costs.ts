import { z } from "zod";
import type { Block } from "./block.js";

export const costs: Block[] = [
  { group: "cost", word: "a resource of the game", own: "kinds", text: "Pay this many of the resource", value: (w) => w.schema.amount },
  { group: "cost", word: "tap", text: "Tap this card; it must be ready", value: () => z.literal("this") },
];
