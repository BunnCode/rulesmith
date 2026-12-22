import { z } from "zod";
import type { Words } from "../format.js";
import type { Block, Teller } from "./block.js";
import { gets } from "./changes.js";
import { eventSays } from "./events.js";
import { article, joined, said } from "./words.js";

const gives = (w: Words) => ({
  give: w.schema.changes.describe("The change: numbers to add, keywords, or both"),
  to: w.schema.pick.optional().describe("Which cards it changes"),
});

/** Several events share the "this" that they start with: "this enters or dies". */
function happens(events: string[], t: Teller): string {
  const clauses = events.map((word) => eventSays(word, t));
  return joined(clauses.map((s, i) => (i && clauses[0].startsWith("this ") ? s.replace(/^this /, "") : s)), "or");
}

export const abilities: Block[] = [
  {
    group: "ability", word: "when", text: "When this happens, do that. A list means any of these events",
    value: (w) => z.union([w.schema.event, z.array(w.schema.event).min(1)]),
    fields: (w) => ({
      do: w.schema.effects.describe("The effects, in order"),
      limit: z.enum(["firstEachTurn"]).optional().describe("Only the first time in each turn"),
    }),
    examples: [{
      card: { type: "figure", cost: { coin: 2 }, power: 2, health: 2, abilities: [{ when: "attacks", do: [{ draw: 1 }] }] },
      reads: "When this attacks, draw a card.",
      scenarios: [
        {
          name: "It attacks", start: { you: { table: ["Example"] } },
          moves: ["attack with Example"], expect: { you: { hand: 1 }, opponent: { life: 18 } },
        },
        {
          name: "Another card attacks", start: { you: { table: ["Example", "Scout"] } },
          moves: ["attack with Scout"], expect: { you: { hand: 0 } },
        },
      ],
    }, {
      card: {
        type: "figure", cost: { coin: 2 }, power: 2, health: 2,
        abilities: [{ when: ["attacks", "hits"], limit: "firstEachTurn", do: [{ gainLife: 1 }] }],
      },
      reads: "The first time this attacks or hits each turn, gain 1 life.",
      scenarios: [
        {
          name: "Only the first of the two counts", start: { you: { table: ["Example"] } },
          moves: ["attack with Example"], expect: { you: { life: 21 }, opponent: { life: 18 } },
        },
        {
          name: "It counts again in your next turn", start: { you: { table: ["Example"] } },
          moves: ["attack with Example", "end turn", "end turn", "attack with Example"], expect: { you: { life: 22 } },
        },
      ],
    }],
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
    fields: (w) => ({ do: w.schema.effects.describe("The effects, in order") }),
    examples: [{
      card: { type: "figure", cost: { coin: 2 }, power: 1, health: 2, abilities: [{ pay: { coin: 1, tap: "this" }, do: [{ draw: 1 }] }] },
      reads: "Pay 1 and tap this: draw a card.",
      scenarios: [
        {
          name: "Pay both parts", start: { you: { coin: 2, table: ["Example"] } }, moves: ["use Example"], notLegal: ["use Example"],
          expect: { you: { coin: 1, hand: 1 }, cards: { Example: { ready: false } } },
        },
        { name: "Without a coin it can't be used", start: { you: { table: ["Example"] } }, moves: [], notLegal: ["use Example"] },
      ],
    }],
    say: (node, t) => {
      const cost = t.cost(node.pay);
      const paid = said(node.pay).some((k) => t.rules.resources.kinds.includes(k));
      return `${paid ? "pay " : ""}${cost || "pay nothing"}: ${t.effects(node.do)}`;
    },
  },
  {
    group: "ability", word: "while", text: "As long as this is true, the cards in `to` are changed, or this card if `to` is left out",
    value: (w) => w.schema.condition,
    fields: gives,
    examples: [{
      card: {
        type: "figure", cost: { coin: 2 }, power: 2, health: 2,
        abilities: [{ while: { count: { of: "you", type: "figure" }, atLeast: 2 }, give: { power: 1 } }],
      },
      reads: "While you have 2 or more figures, this gets +1 power.",
      scenarios: [
        {
          name: "Two figures", start: { you: { table: ["Example", "Scout"] } },
          moves: [], expect: { cards: { Example: { power: 3 }, Scout: { power: 2 } } },
        },
        {
          name: "It ends as soon as the other one is gone", start: { turn: 2, you: { table: ["Example", "Scout"] }, opponent: { table: ["Boulder"] } },
          moves: ["attack with Boulder > P1 Scout"], expect: { cards: { Example: { power: 2 } } },
        },
      ],
    }],
    say: (node, t) => `while ${t.condition(node.while)}, ${gets(node, t)}`,
  },
  {
    group: "ability", word: "always", text: "As long as this card is in play, the cards in `to` are changed, or this card if `to` is left out",
    value: () => z.literal(true),
    fields: gives,
    examples: [{
      card: {
        type: "figure", cost: { coin: 3 }, power: 1, health: 3,
        abilities: [{ always: true, give: { power: 1 }, to: { each: { of: "you", other: true } } }],
      },
      reads: "Your other cards get +1 power.",
      scenarios: [
        {
          name: "Your others, not itself or the opponent's", start: { you: { table: ["Example", "Scout"] }, opponent: { table: ["Scout"] } },
          moves: [], expect: { cards: { Example: { power: 1 }, Scout: { power: 3 }, "P2 Scout": { power: 2 } } },
        },
        {
          name: "It ends when this leaves play", start: { turn: 2, you: { table: [{ card: "Example", damage: 2 }, "Scout"] }, opponent: { table: ["Boulder"] } },
          moves: ["attack with Boulder > P1 Example"], expect: { you: { table: ["Scout"] }, cards: { Scout: { power: 2 } } },
        },
      ],
    }],
    say: gets,
  },
  {
    group: "ability", word: "asSoonAs", text: "As soon as this is true of a card, do that to it",
    value: (w) => z.strictObject({ each: w.schema.filter, note: z.string().optional() }),
    fields: (w) => ({ do: w.schema.effects.describe("The effects, in order; `it` is the card") }),
    examples: [{
      card: {
        type: "figure", cost: { coin: 4 }, power: 1, health: 3,
        abilities: [{ asSoonAs: { each: { damage: { atLeast: 1 } } }, do: [{ destroy: "it" }] }],
      },
      reads: "As soon as there is a card with 1 or more damage, destroy it.",
      scenarios: [
        {
          name: "One damage is enough", start: { you: { table: ["Example"] }, opponent: { table: ["Boulder", "Boulder"] } },
          moves: ["attack with Example > P2 Boulder"], expect: { opponent: { table: ["Boulder"], discard: ["Boulder"] } },
        },
        {
          name: "Without this, it isn't", start: { you: { table: ["Helper"] }, opponent: { table: ["Boulder"] } },
          moves: ["attack with Helper > P2 Boulder"], expect: { cards: { "P2 Boulder": { damage: 1 } } },
        },
      ],
    }],
    say: (node, t) => `as soon as there is ${article(t.filter(node.asSoonAs.each))}, ${t.effects(node.do)}`,
  },
];
