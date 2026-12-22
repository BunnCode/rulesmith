import { z } from "zod";
import type { Block } from "./block.js";

const event = (word: string, text: string): Block => ({ group: "event", word, alone: true, text, value: () => z.literal(word) });

export const events: Block[] = [
  event("enters", "This comes into play"),
  event("dies", "This is destroyed"),
  event("attacks", "This attacks"),
  event("hits", "This card's attack does damage to what it attacked"),
  event("emptyDraw", "You should draw a card, but your deck is empty"),
];
