import { z } from "zod";
import type { Words } from "../format.js";
import type { Block, Teller } from "./block.js";
import { gets } from "./changes.js";
import { eventSays } from "./events.js";
import { article, joined, said } from "./words.js";

const gives = (w: Words) => ({ give: w.schema.changes, to: w.schema.pick.optional() });

/** Several events share the "this" that they start with: "this enters or dies". */
function happens(events: string[], t: Teller): string {
  const clauses = events.map((word) => eventSays(word, t));
  return joined(clauses.map((s, i) => (i && clauses[0].startsWith("this ") ? s.replace(/^this /, "") : s)), "or");
}

export const abilities: Block[] = [
  {
    group: "ability", word: "when", text: "When this happens, do that. A list means any of these events",
    value: (w) => z.union([w.schema.event, z.array(w.schema.event).min(1)]),
    fields: (w) => ({ do: w.schema.effects, limit: z.enum(["firstEachTurn"]).optional() }),
    say: (node, t) => {
      const events: string[] = [node.when].flat();
      const when = happens(events, t);
      const then = t.effects(node.do, when.startsWith("this "));
      return node.limit ? `the first time ${when} each turn, ${then}` : `when ${when}, ${then}`;
    },
  },
  {
    group: "ability", word: "pay", text: "Pay this to do that",
    value: (w) => w.schema.cost,
    fields: (w) => ({ do: w.schema.effects }),
    say: (node, t) => {
      const cost = t.cost(node.pay);
      const paid = said(node.pay).some((k) => t.rules.resources.kinds.includes(k));
      return `${paid ? "pay " : ""}${cost || "pay nothing"}: ${t.effects(node.do)}`;
    },
  },
  {
    group: "ability", word: "while", text: "As long as this is true, that is different (for this card, if `to` is left out)",
    value: (w) => w.schema.condition,
    fields: gives,
    say: (node, t) => `while ${t.condition(node.while)}, ${gets(node, t)}`,
  },
  {
    group: "ability", word: "always", text: "As long as this is in play, that is different (for this card, if `to` is left out)",
    value: () => z.literal(true),
    fields: gives,
    say: gets,
  },
  {
    group: "ability", word: "asSoonAs", text: "As soon as this is true of a card, do that to it",
    value: (w) => z.strictObject({ each: w.schema.filter, note: z.string().optional() }),
    fields: (w) => ({ do: w.schema.effects }),
    say: (node, t) => `as soon as there is ${article(t.filter(node.asSoonAs.each))}, ${t.effects(node.do)}`,
  },
];
