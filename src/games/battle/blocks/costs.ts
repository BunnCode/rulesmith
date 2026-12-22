import { z } from "zod";
import type { Block } from "./block.js";

export const costs: Block[] = [
  {
    group: "cost", word: "a resource of the game", own: "kinds", text: "Pay this many of the resource", value: (w) => w.schema.amount,
    examples: [{
      card: { type: "figure", cost: { coin: 2 }, power: 3, health: 1 },
      reads: "Figure, cost 2, 3/1.",
      scenarios: [
        {
          name: "Enough coins", start: { you: { coin: 3, hand: ["Example"] } },
          moves: ["play Example"], expect: { you: { coin: 1, table: ["Example"] } },
        },
        { name: "Not enough", start: { you: { coin: 1, hand: ["Example"] } }, moves: [], notLegal: ["play Example"] },
      ],
    }],
    // A game with one kind doesn't need to name it.
    say: (node, t) => {
      const [[kind, n]] = Object.entries(node);
      return t.amount(n) + (t.rules.resources.kinds.length > 1 ? ` ${kind}` : "");
    },
  },
  {
    group: "cost", word: "tap", text: "Tap this card; it must be ready", value: () => z.literal("this"),
    examples: [{
      card: { type: "figure", cost: { coin: 2 }, power: 1, health: 2, abilities: [{ pay: { tap: "this" }, do: [{ gainLife: 1 }] }] },
      reads: "Tap this: gain 1 life.",
      scenarios: [
        {
          name: "Tapped, it can't attack", start: { you: { table: ["Example"] } },
          moves: ["use Example"], notLegal: ["use Example", "attack with Example"], expect: { you: { life: 21 } },
        },
        { name: "Tapped already", start: { you: { table: [{ card: "Example", ready: false }] } }, moves: [], notLegal: ["use Example"] },
      ],
    }],
    say: () => "tap this",
  },
];
