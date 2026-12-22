import { z } from "zod";
import type { Test } from "../compile.js";
import { cardsLike, isOwn, ownerOf, passes } from "../values.js";
import type { Block } from "./block.js";
import { eventSays } from "./events.js";
import { compared, said } from "./words.js";

export const conditions: Block[] = [
  {
    group: "condition", word: "count", text: "There are this many of these cards",
    value: (w) => w.schema.filter,
    fields: (w) => ({ atLeast: w.schema.amount.describe("How many there must be, or more") }),
    examples: [{
      card: {
        type: "figure", cost: { coin: 2 }, power: 1, health: 3,
        abilities: [{ while: { count: { of: "opponent", type: "figure" }, atLeast: 2 }, give: { power: 2 } }],
      },
      reads: "While the opponent has 2 or more figures, this gets +2 power.",
      scenarios: [
        {
          name: "Two", start: { you: { table: ["Example"] }, opponent: { table: ["Scout", "Boulder"] } },
          moves: [], expect: { cards: { Example: { power: 3 } } },
        },
        {
          name: "Yours don't count", start: { you: { table: ["Example", "Scout"] }, opponent: { table: ["Scout"] } },
          moves: [], expect: { cards: { Example: { power: 1 } } },
        },
      ],
    }],
    say: (node, t) => {
      const { of, ...filter } = node.count;                                        // whose cards: said by the verb
      const have = of === "you" ? "you have" : of === "opponent" ? "the opponent has" : "there are";
      return `${have} ${t.amount(node.atLeast)} or more ${t.filter(filter, true)}`;
    },
    compile: (node, c) => ({ count: c.filter(node.count), atLeast: node.atLeast }),
    holds: (node, f, s, b) => {
      const { refs, has } = cardsLike(b, s, node.count, f.you);
      return refs.length - (node.count.other && has[f.self] ? 1 : 0) >= node.atLeast;
    },
  },
  {
    group: "condition", word: "happened", text: "This happened this turn",
    value: (w) => w.schema.event,
    fields: () => ({
      who: z.enum(["you", "opponent"]).optional().describe("To which player, or to one of whose cards; if left out, to this card or to you"),
    }),
    examples: [{
      card: {
        type: "figure", cost: { coin: 2 }, power: 2, health: 2,
        abilities: [{ while: { happened: "attacks" }, give: { health: 2 } }],
      },
      reads: "While this has attacked this turn, this gets +2 health.",
      scenarios: [
        {
          name: "After its attack", start: { you: { table: ["Example"] } },
          moves: ["attack with Example"], expect: { cards: { Example: { health: 4 } } },
        },
        {
          name: "Not in the next turn", start: { you: { table: ["Example"] } },
          moves: ["attack with Example", "end turn"], expect: { cards: { Example: { health: 2 } } },
        },
      ],
    }, {
      card: {
        type: "figure", cost: { coin: 2 }, power: 1, health: 2,
        abilities: [{ while: { happened: "dies", who: "opponent" }, give: { power: 2 } }],
      },
      reads: "While one of the opponent's cards has died this turn, this gets +2 power.",
      scenarios: [
        {
          name: "One of theirs", start: { you: { table: ["Example", "Scout"] }, opponent: { table: ["Scout"] } },
          moves: ["attack with Scout > P2 Scout"], expect: { cards: { Example: { power: 3 } } },
        },
        {
          name: "One of yours", start: { turn: 2, you: { table: ["Example", "Scout"] }, opponent: { table: ["Scout"] } },
          moves: ["attack with Scout > P1 Scout"], expect: { cards: { Example: { power: 1 } } },
        },
      ],
    }],
    say: (node, t) => eventSays(node.happened, t, node),
    holds: (node, f, s) => s.happened.some(({ event, who }) => event === node.happened
      && (node.who ? (ownerOf(s, who) === f.you) === (node.who === "you") : isOwn(who, f))),
  },
  {
    group: "condition", word: "you", text: "Your life or resources are like this", value: (w) => w.schema.player,
    examples: [{
      card: {
        type: "figure", cost: { coin: 2 }, power: 2, health: 2,
        abilities: [{ while: { you: { life: { atMost: 5 } } }, give: { power: 2 } }],
      },
      reads: "While you have 5 or less life, this gets +2 power.",
      scenarios: [
        { name: "5 life", start: { you: { life: 5, table: ["Example"] } }, moves: [], expect: { cards: { Example: { power: 4 } } } },
        {
          name: "6 life, and the opponent has 5", start: { you: { life: 6, table: ["Example"] }, opponent: { life: 5 } },
          moves: [], expect: { cards: { Example: { power: 2 } } },
        },
      ],
    }],
    say: (node) => `you have ${said(node.you).map((what) => compared(node.you[what], what)).join(" and ")}`,
    compile: (node, c) => ({ you: c.tests(node.you) }),
    holds: (node, f, s, b) => {
      const { life, resources } = s.sides[f.you];
      return node.you.every((test: Test) => passes(b, s, f.self, test.what === "life" ? life : resources[test.what], test));
    },
  },
];
