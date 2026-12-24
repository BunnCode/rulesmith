import { z } from "zod";
import { isPart } from "../kinds.js";
import type { Block, Teller } from "./block.js";
import { said } from "./words.js";

/** "pay 2 and tap this", "sacrifice a figure". */
export function pays(cost: any, t: Teller): string {
  const paid = [cost].flat().some((part) => said(part).some((k) => isPart(k, t.rules.resources.kinds)));
  return `${paid ? "pay " : ""}${t.cost(cost) || "pay nothing"}`;
}

export const costs: Block[] = [
  {
    group: "cost", word: "a resource of the game", own: "kinds", value: (w) => w.schema.whole,
    text: "Pay this many of the resource. In a game with several, `any` stands for whichever you have, and a choice such as `\"coin/gem\"` for either of them. The tool picks what pays: first what you have already, and for `any` last",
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
    }, {
      card: { type: "figure", cost: { any: 1, "coin/gem": 1, gem: 1 }, power: 3, health: 1 },
      reads: "Figure, cost 1 any + 1 coin/gem + 1 gem, 3/1.",
      rules: { resources: { kinds: ["coin", "gem"], income: { gem: { first: 1 } } } }, soThat: "there is a second resource",
      scenarios: [
        { name: "A gem, then either, then anything", start: { you: { coin: 2, gem: 1, hand: ["Example"] } }, moves: ["play Example"], expect: { you: { coin: 0, gem: 0 } } },
        { name: "Only gems", start: { you: { gem: 3, hand: ["Example"] } }, moves: ["play Example"], expect: { you: { gem: 0 } } },
        { name: "Not without a gem", start: { you: { coin: 5, hand: ["Example"] } }, moves: [], notLegal: ["play Example"] },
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
  {
    group: "cost", word: "discard", text: "Discard this many cards from your hand; you choose them. A card can't pay for itself. `\"this\"` is the card itself, for an ability with `\"from\": \"hand\"`",
    value: (w) => z.union([w.schema.whole, z.literal("this")]),
    examples: [{
      card: {
        type: "figure", cost: { coin: 2 }, power: 1, health: 2,
        abilities: [{ pay: { discard: 1, sacrifice: "this" }, do: [{ draw: 1 }] }],
      },
      reads: "Discard a card and sacrifice this: draw a card.",
      scenarios: [
        {
          name: "Both are gone before you draw", start: { you: { hand: ["Scout", "Boulder"], table: ["Example"], deck: ["Shelter"] } },
          moves: ["use Example", "discard Scout"], expect: { you: { hand: ["Boulder", "Shelter"], table: 0, discard: ["Scout", "Example"] } },
        },
        { name: "Without a card to discard it can't be used", start: { you: { table: ["Example"] } }, moves: [], legal: ["attack with Example"], notLegal: ["use Example"] },
      ],
    }, {
      card: { type: "order", cost: { coin: 1, discard: 1 }, defence: 1, do: [{ gainLife: 4 }] },
      reads: "Order, cost 1 and discard a card, defence 1. Gain 4 life.",
      scenarios: [
        { name: "Another card", start: { you: { coin: 1, hand: ["Example", "Scout"] } }, moves: ["play Example", "discard Scout"], expect: { you: { hand: 0, life: 24 } } },
        { name: "It can't pay for itself", start: { you: { coin: 1, hand: ["Example"] } }, moves: [], notLegal: ["play Example"] },
      ],
    }, {
      card: { type: "figure", cost: { coin: 5 }, power: 5, health: 5, abilities: [{ pay: { coin: 1, discard: "this" }, from: "hand", do: [{ draw: 1 }] }] },
      reads: "From your hand, pay 1 and discard this: draw a card.",
      scenarios: [
        {
          name: "It is gone before anybody can answer", start: { you: { coin: 1, hand: ["Example"], deck: ["Scout"] }, opponent: { coin: 1, hand: ["Look"] } },
          moves: ["use Example [from hand]"], legal: ["play Look > P1 Example", "pass"], expect: { you: { coin: 0, hand: ["Scout"], discard: ["Example"] } },
        },
        {
          name: "Whatever becomes of it, you draw", start: { you: { coin: 1, hand: ["Example"], deck: ["Scout"] }, opponent: { coin: 1, hand: ["Look"] } },
          moves: ["use Example [from hand]", "play Look > P1 Example"], expect: { you: { hand: ["Scout"], exile: ["Example"] } },
        },
      ],
      cards: { Look: { type: "order", cost: { coin: 1 }, defence: 1, do: [{ move: { target: { zone: "discard" } }, to: "exile" }] } },
    }],
    say: (node, t) => `discard ${node.discard === "this" ? "this" : t.amount(node.discard, "card")}`,
  },
  {
    group: "cost", word: "sacrifice", text: "Put a card of your own from play on your discard pile: `\"this\"`, or one that you choose. It dies",
    value: (w) => z.union([z.literal("this"), z.strictObject({ choose: w.schema.filter })]),
    examples: [{
      card: {
        type: "figure", cost: { coin: 2 }, power: 1, health: 2,
        abilities: [{ pay: { sacrifice: "this" }, do: [{ damage: 2, to: { target: "any" } }] }],
      },
      reads: "Sacrifice this: deal 2 damage to any target.",
      scenarios: [{
        name: "Once", start: { you: { table: ["Example"] } },
        moves: ["use Example > P2"], notLegal: ["use Example > P2"], expect: { you: { table: 0, discard: ["Example"] }, opponent: { life: 18 } },
      }],
    }, {
      card: { type: "order", cost: { coin: 1, sacrifice: { choose: { type: "figure" } } }, defence: 1, do: [{ draw: 2 }] },
      reads: "Order, cost 1 and sacrifice a figure, defence 1. Draw 2 cards.",
      scenarios: [
        {
          name: "One of yours", start: { you: { coin: 1, hand: ["Example"], table: ["Scout", "Boulder"] }, opponent: { table: ["Helper"] } },
          moves: ["play Example"], legal: ["sacrifice Scout", "sacrifice Boulder"], notLegal: ["sacrifice P2 Helper", "done"],
        },
        {
          name: "It is gone, whatever comes of it", start: { you: { coin: 1, hand: ["Example"], table: ["Scout", "Boulder"] } },
          moves: ["play Example", "sacrifice Boulder"], expect: { you: { table: ["Scout"], hand: 2, discard: ["Boulder", "Example"] } },
        },
        { name: "Without a figure it can't be played", start: { you: { coin: 1, hand: ["Example"] }, opponent: { table: ["Scout"] } }, moves: [], notLegal: ["play Example"] },
      ],
    }],
    say: (node, t) => `sacrifice ${t.pick(node.sacrifice)}`,
  },
  {
    group: "cost", word: "return", text: "Put a card of your own that you choose from play into its owner's hand",
    value: (w) => z.strictObject({ choose: w.schema.filter }),
    examples: [{
      card: { type: "figure", cost: { coin: 3 }, power: 3, health: 1, keywords: [{ swap: { coin: 1 } }] },
      reads: "Swap 1 (pay 1 and return an undefended attacking figure you have to its owner's hand: put this from your hand onto the table, tapped and attacking).",
      scenarios: [
        {
          name: "It hits what the other attacked", start: { you: { coin: 1, hand: ["Example"], table: ["Scout"] } },
          moves: ["attack with Scout", "use Example [from hand]", "return Scout"],
          expect: { you: { coin: 0, hand: ["Scout"], table: ["Example"] }, opponent: { life: 17 }, cards: { Example: { ready: false } } },
        },
        {
          name: "Not before the opponent could defend", start: { you: { coin: 1, hand: ["Example"], table: ["Scout"] }, opponent: { hand: ["Shelter"] } },
          moves: ["attack with Scout"], legal: ["defend with Shelter", "done"], notLegal: ["use Example [from hand]"],
        },
        {
          name: "Not for one that is defended", start: { you: { coin: 1, hand: ["Example"], table: ["Boulder"] }, opponent: { hand: ["Shelter"] } },
          moves: ["attack with Boulder", "defend with Shelter"], notLegal: ["use Example [from hand]"], expect: { opponent: { life: 20 } },
        },
      ],
    }, {
      card: { type: "order", cost: { return: { choose: { type: "figure" } } }, defence: 1, do: [{ gainLife: 3 }] },
      reads: "Order, cost return a figure to its owner's hand, defence 1. Gain 3 life.",
      scenarios: [
        { name: "One of yours", start: { you: { hand: ["Example"], table: ["Scout", "Boulder"] } }, moves: ["play Example", "return Boulder"], expect: { you: { hand: ["Boulder"], table: ["Scout"], life: 23 } } },
        { name: "Without a figure it can't be played", start: { you: { hand: ["Example"] }, opponent: { table: ["Scout"] } }, moves: [], notLegal: ["play Example"] },
      ],
    }],
    say: (node, t) => `return ${t.pick(node.return)} to its owner's hand`,
  },
];
