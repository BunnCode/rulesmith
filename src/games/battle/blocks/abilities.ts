import { z } from "zod";
import type { Words } from "../format.js";
import type { Block } from "./block.js";

const gives = (w: Words) => ({ give: w.schema.changes, to: w.schema.pick.optional() });

export const abilities: Block[] = [
  {
    group: "ability", word: "when", text: "When this happens, do that. A list means any of these events",
    value: (w) => z.union([w.schema.event, z.array(w.schema.event).min(1)]),
    fields: (w) => ({ do: w.schema.effects, limit: z.enum(["firstEachTurn"]).optional() }),
  },
  {
    group: "ability", word: "pay", text: "Pay this to do that",
    value: (w) => w.schema.cost,
    fields: (w) => ({ do: w.schema.effects }),
  },
  {
    group: "ability", word: "while", text: "As long as this is true, that is different (for this card, if `to` is left out)",
    value: (w) => w.schema.condition,
    fields: gives,
  },
  {
    group: "ability", word: "always", text: "As long as this is in play, that is different (for this card, if `to` is left out)",
    value: () => z.literal(true),
    fields: gives,
  },
  {
    group: "ability", word: "asSoonAs", text: "As soon as this is true of a card, do that to it",
    value: (w) => z.strictObject({ each: w.schema.filter, note: z.string().optional() }),
    fields: (w) => ({ do: w.schema.effects }),
  },
];
