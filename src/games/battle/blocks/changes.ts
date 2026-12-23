import { z } from "zod";
import type { Block, Teller } from "./block.js";
import { joined, numeral } from "./words.js";

/** Whether a sentence speaks of several cards. `count`: how many the player chooses. */
export const isMany = (pick: any, count: any = 1): boolean => (Array.isArray(pick)
  ? pick.length > 1 || isMany(pick[0], count)
  : typeof pick === "object" && (Object.hasOwn(pick, "each") || (Object.hasOwn(pick, "choose") && count !== 1)));

/** Who is changed, and how: "your other fighters get +1 power". Left out, `to` is this card. */
export function gets(node: { give: object; to?: any; count?: any }, t: Teller): string {
  const to = node.to ?? "this";
  return `${t.pick(to, node.count)} ${isMany(to, node.count) ? "get" : "gets"} ${t.changes(node.give) || "nothing"}`;
}

export const changes: Block[] = [
  {
    group: "change", word: "a number of the game", own: "numbers", text: "Add this much to the number (less than 0 takes away). A card's number never goes below 0",
    value: () => z.number().int().min(-1000).max(1000),
    examples: [{
      card: {
        type: "order", cost: { coin: 1 }, defence: 3,
        do: [{ give: { power: -2 }, to: { target: { type: "figure" } }, until: "endOfTurn" }],
      },
      reads: "Target figure gets −2 power until end of turn.",
      scenarios: [{
        name: "Never below 0", start: { you: { coin: 1, hand: ["Example"] }, opponent: { table: ["Boulder"] } },
        moves: ["play Example > P2 Boulder"], expect: { cards: { "P2 Boulder": { power: 0, health: 4 } } },
      }],
    }],
    say: (node) => {
      const [[number, by]] = Object.entries(node as Record<string, number>);
      return `${by < 0 ? "" : "+"}${numeral(by)} ${number}`;
    },
  },
  {
    group: "change", word: "keywords", text: "It also has these keywords", value: (w) => z.array(w.schema.keyword),
    examples: [{
      card: {
        type: "order", cost: { coin: 1 }, defence: 2,
        do: [{ give: { keywords: ["tireless"] }, to: { target: { of: "you", type: "figure" } }, until: "endOfTurn" }],
      },
      reads: "Target figure you have gets tireless until end of turn.",
      scenarios: [{
        name: "Two attacks", start: { you: { coin: 1, hand: ["Example"], table: ["Scout"] } },
        moves: ["play Example > Scout", "attack with Scout", "attack with Scout"],
        notLegal: ["attack with Scout"], expect: { opponent: { life: 16 } },
      }],
    }],
    say: (node) => joined(node.keywords),
  },
];
