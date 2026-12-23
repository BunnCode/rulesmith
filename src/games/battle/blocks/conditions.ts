import { z } from "zod";
import type { Compiled, Test } from "../compile.js";
import { countLike, holds, isOwn, ownerOf, passes } from "../values.js";
import type { Block } from "./block.js";
import { eventSays } from "./events.js";
import { compared, said } from "./words.js";

export const conditions: Block[] = [
  {
    group: "condition", word: "count", text: "There are this many of these cards",
    value: (w) => w.schema.filter,
    fields: (w) => ({ atLeast: w.schema.whole.describe("How many there must be, or more") }),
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
    say: (node, t, not) => {
      const { of, ...filter } = node.count, { you, opponent } = t.voice;           // whose cards: said by the verb
      const have = of === "you" ? `${you} ${not ? "don't " : ""}have` : of === "opponent" ? `${opponent} ${not ? "doesn't have" : "has"}` : `there ${not ? "aren't" : "are"}`;
      return `${have} ${t.amount(node.atLeast)} or more ${t.filter(filter, true)}`;
    },
    compile: (node, c) => ({ count: c.filter(node.count), atLeast: node.atLeast }),
    holds: (node, f, s, b) => countLike(b, s, node.count, f) >= node.atLeast,
  },
  {
    group: "condition", word: "happened", text: "This happened this turn",
    value: (w) => w.schema.event,
    fields: () => ({
      who: z.enum(["you", "opponent", "this"]).optional().describe("To which player, or to one of whose cards, or only to this card; if left out, to this card or to you"),
      since: z.enum(["turnStarts"]).optional().describe("Since when: this turn, as if left out"),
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
    say: (node, t, not) => eventSays(node.happened, t, node, not),
    holds: (node, f, s) => s.happened.some(({ event, who }) => event === node.happened
      && (node.who === "this" ? who === f.self : node.who ? (ownerOf(s, who) === f.you) === (node.who === "you") : isOwn(who, f))),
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
    say: (node, t, not) => `${t.voice.you} ${not ? "don't " : ""}have ${said(node.you).map((what) => compared(node.you[what], what, (cards) => t.filter(cards, true))).join(" and ")}`,
    compile: (node, c) => ({ you: c.tests(node.you) }),
    holds: (node, f, s, b) => {
      const { life, resources } = s.sides[f.you];
      return node.you.every((test: Test) => passes(b, s, f.self, test.what === "life" ? life : resources[test.what], test, f));
    },
  },
  {
    group: "condition", word: "not", text: "This isn't true", value: (w) => w.schema.condition,
    examples: [{
      card: {
        type: "figure", cost: { coin: 1 }, power: 1, health: 2,
        abilities: [{ pay: { tap: "this" }, do: [{ gainLife: 1 }, { if: { not: { happened: "enters", who: "this" } }, then: [{ draw: 1 }] }] }],
      },
      reads: "If this didn't enter this turn, draw a card.",
      scenarios: [
        { name: "In the turn it arrives", start: { you: { coin: 1, hand: ["Example"] } }, moves: ["play Example", "use Example"], expect: { you: { life: 21, hand: 0 } } },
        { name: "Later", start: { you: { table: ["Example"] } }, moves: ["use Example"], expect: { you: { life: 21, hand: 1 } } },
      ],
    }],
    say: (node, t, not) => t.condition(node.not, !not),
    compile: (node, c) => ({ not: c.condition(node.not) }),
    holds: (node, f, s, b) => !holds(node.not, f, s, b),
  },
  {
    group: "condition", word: "allOf", text: "All of these are true", value: (w) => z.array(w.schema.condition).min(1),
    examples: [{
      card: {
        type: "order", cost: { coin: 1 }, defence: 1,
        do: [{ if: { allOf: [{ count: { of: "you", type: "figure" }, atLeast: 2 }, { you: { life: { atMost: 5 } } }] }, then: [{ draw: 1 }] }],
      },
      reads: "If you have 2 or more figures and you have 5 or less life, draw a card.",
      scenarios: [
        { name: "Both", start: { you: { coin: 1, life: 5, hand: ["Example"], table: ["Scout", "Scout"] } }, moves: ["play Example"], expect: { you: { hand: 1 } } },
        { name: "Only the figures", start: { you: { coin: 1, hand: ["Example"], table: ["Scout", "Scout"] } }, moves: ["play Example"], expect: { you: { hand: 0 } } },
        { name: "Only the life", start: { you: { coin: 1, life: 5, hand: ["Example"], table: ["Scout"] } }, moves: ["play Example"], expect: { you: { hand: 0 } } },
      ],
    }],
    say: (node, t, not) => `${not ? "it isn't true that " : ""}${node.allOf.map((one: any) => t.condition(one)).join(" and ")}`,
    compile: (node, c) => ({ allOf: node.allOf.map(c.condition) }),
    holds: (node, f, s, b) => node.allOf.every((one: Compiled) => holds(one, f, s, b)),
  },
  {
    group: "condition", word: "paid", text: "The extra cost of this keyword was paid as the card was played", value: (w) => w.schema.keyword,
    examples: [{
      card: { type: "order", cost: { coin: 1 }, defence: 1, keywords: [{ extra: { coin: 2 } }], do: [{ gainLife: { if: { paid: "extra" }, then: 5, else: 2 } }] },
      reads: "Extra 2 (you may also pay 2). Gain life: 5 if extra was paid, otherwise 2.",
      scenarios: [
        { name: "Paid", start: { you: { coin: 3, hand: ["Example"] } }, moves: ["play Example [extra]"], expect: { you: { coin: 0, life: 25 } } },
        { name: "Not paid", start: { you: { coin: 3, hand: ["Example"] } }, moves: ["play Example"], expect: { you: { coin: 2, life: 22 } } },
      ],
    }],
    say: (node, _, not) => `${node.paid} ${not ? "wasn't" : "was"} paid`,
    holds: (node, f, s) => f.paid.includes(node.paid) || (f.self >= 0 && !!s.cards[f.self]?.paid.includes(node.paid)),
  },
];
