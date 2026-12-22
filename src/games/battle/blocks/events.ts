import { z } from "zod";
import type { Block, Teller } from "./block.js";

/**
 * `say` gets the word where the event sets an ability off ("this dies"), and the condition
 * `{ happened, who }` where it asks about this turn ("this has died this turn"). Without `who`, a
 * card event means this card.
 */
const event = (word: string, text: string, now: string, past: (who?: "you" | "opponent") => string): Block => ({
  group: "event", word, alone: true, text, value: () => z.literal(word),
  say: (node) => (typeof node === "string" ? now : `${past(node.who)} this turn`),
});

const card = (word: string, text: string, done: string) => event(word, text, `this ${word}`, (who) =>
  `${who === "you" ? "one of your cards" : who === "opponent" ? "one of the opponent's cards" : "this"} has ${done}`);

export const events: Block[] = [
  card("enters", "This comes into play", "entered"),
  card("dies", "This is destroyed", "died"),
  card("attacks", "This attacks", "attacked"),
  card("hits", "This card's attack does damage to what it attacked", "hit"),
  event("emptyDraw", "You should draw a card, but your deck is empty", "you should draw from an empty deck",
    (who) => `${who === "opponent" ? "the opponent has" : "you have"} had to draw from an empty deck`),
];

/** What the event with this word says. */
export const eventSays = (word: string, t: Teller, node: unknown = word): string => events.find((e) => e.word === word)!.say(node, t);
