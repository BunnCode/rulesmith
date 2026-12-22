import { z } from "zod";
import type { Block, Teller } from "./block.js";
import { joined, numeral } from "./words.js";

/** Who is changed, and how: "your other fighters get +1 power". Left out, `to` is this card. */
export function gets(node: { give: object; to?: any }, t: Teller): string {
  const to = node.to ?? "this";
  const several = (pick: any): boolean => (Array.isArray(pick) ? pick.length > 1 || several(pick[0]) : pick === "you" || Object.hasOwn(pick, "each"));
  const many = several(to);
  return `${t.pick(to)} ${many ? "get" : "gets"} ${t.changes(node.give) || "nothing"}`;
}

export const changes: Block[] = [
  {
    group: "change", word: "a number of the game", own: "numbers", text: "Add this much to the number (less than 0 takes away)",
    value: () => z.number().int().min(-1000).max(1000),
    say: (node) => {
      const [[number, by]] = Object.entries(node as Record<string, number>);
      return `${by < 0 ? "" : "+"}${numeral(by)} ${number}`;
    },
  },
  {
    group: "change", word: "keywords", text: "It also has these keywords", value: (w) => z.array(w.schema.keyword),
    say: (node) => joined(node.keywords),
  },
];
