import { z } from "zod";
import type { Block } from "./block.js";
import { gets } from "./changes.js";
import { article } from "./words.js";

export const effects: Block[] = [
  {
    group: "effect", word: "damage", text: "Deal this much damage to something",
    value: (w) => w.schema.amount,
    fields: (w) => ({ to: w.schema.pick }),
    say: (node, t) => `${t.does("deal")} ${t.amount(node.damage)} damage to ${t.pick(node.to)}`,
  },
  {
    group: "effect", word: "gainLife", text: "Gain this much life", value: (w) => w.schema.amount,
    say: (node, t) => `${t.does("gain")} ${t.amount(node.gainLife)} life`,
  },
  {
    group: "effect", word: "draw", text: "Draw this many cards", value: (w) => w.schema.amount,
    say: (node, t) => `${t.does("draw")} ${t.amount(node.draw, "card")}`,
  },
  {
    group: "effect", word: "create", text: "Put a new card with this name into play", value: (w) => w.schema.card,
    say: (node, t) => `${t.does("create")} ${article(node.create)}`,
  },
  {
    group: "effect", word: "destroy", text: "Destroy something in play", value: (w) => w.schema.pick,
    say: (node, t) => `${t.does("destroy")} ${t.pick(node.destroy)}`,
  },
  {
    group: "effect", word: "give", text: "Change something: its numbers or its keywords",
    value: (w) => w.schema.changes,
    fields: (w) => ({ to: w.schema.pick, until: z.enum(["endOfTurn"]).optional() }),
    say: (node, t) => `${gets(node, t)}${node.until ? " until end of turn" : ""}`,
  },
  {
    group: "effect", word: "ready", text: "Ready something, so that it can be used again", value: (w) => w.schema.pick,
    say: (node, t) => `${t.does("ready")} ${t.pick(node.ready)}`,
  },
];
