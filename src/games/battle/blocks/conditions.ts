import { z } from "zod";
import type { Test } from "../compile.js";
import { playerRef } from "../state.js";
import { inPlay, matches, ownerOf, passes } from "../values.js";
import type { Block } from "./block.js";
import { eventSays } from "./events.js";
import { compared, said } from "./words.js";

export const conditions: Block[] = [
  {
    group: "condition", word: "count", text: "There are this many of these cards",
    value: (w) => w.schema.filter,
    fields: (w) => ({ atLeast: w.schema.amount }),
    say: (node, t) => {
      const { of, ...filter } = node.count;                                        // whose cards: said by the verb
      const have = of === "you" ? "you have" : of === "opponent" ? "the opponent has" : "there are";
      return `${have} ${t.amount(node.atLeast)} or more ${t.filter(filter, true)}`;
    },
    compile: (node, c) => ({ count: c.filter(node.count), atLeast: node.atLeast }),
    holds: (node, f, s, b) => inPlay(s).filter((ref) => matches(b, s, ref, node.count, f)).length >= node.atLeast,
  },
  {
    group: "condition", word: "happened", text: "This happened this turn",
    value: (w) => w.schema.event,
    fields: () => ({ who: z.enum(["you", "opponent"]).optional() }),
    say: (node, t) => eventSays(node.happened, t, node),
    // Without `who`, a card event means this card, and a player's event means you.
    holds: (node, f, s) => s.happened.some(({ event, who }) => event === node.happened
      && (node.who ? (ownerOf(s, who) === f.you) === (node.who === "you") : who === f.self || who === playerRef(f.you))),
  },
  {
    group: "condition", word: "you", text: "Your life or resources are like this", value: (w) => w.schema.player,
    say: (node) => `you have ${said(node.you).map((what) => compared(node.you[what], what)).join(" and ")}`,
    compile: (node, c) => ({ you: c.tests(node.you) }),
    holds: (node, f, s, b) => {
      const { life, resources } = s.sides[f.you];
      return node.you.every((test: Test) => passes(b, s, f.self, test.what === "life" ? life : resources[test.what], test));
    },
  },
];
