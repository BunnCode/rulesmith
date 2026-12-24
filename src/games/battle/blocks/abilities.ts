import { z } from "zod";
import type { Words } from "../format.js";
import type { Block, Teller } from "./block.js";
import { gets } from "./changes.js";
import { pays } from "./costs.js";
import { eventSays } from "./events.js";
import { article, joined } from "./words.js";

const gives = (w: Words) => ({
  give: w.schema.changes.describe("The change: numbers to add, `keywords`, `cannot`, or several of these. For this card itself also `cost` and `timing`"),
  to: w.schema.pick.optional().describe("Which cards it changes"),
});

/** Several events share the "this" that they start with: "this enters or dies". */
function happens(events: string[], t: Teller, who?: object): string {
  const clauses = events.map((word) => eventSays(word, t)), said = joined(clauses.map((s, i) => (i && clauses[0].startsWith("this ") ? s.replace(/^this /, "") : s)), "or");
  return who ? said.replace(/^this /, () => `${article(t.filter(who))} `) : said;
}

export const abilities: Block[] = [
  {
    group: "ability", word: "when", text: "When this happens, do that. A list means any of these events",
    value: (w) => z.union([w.schema.event, z.array(w.schema.event).min(1)]),
    fields: (w) => ({
      do: w.schema.effects.describe("The effects, in order"),
      who: w.schema.filter.optional().describe("Cards like these set it off while this card is in play; if left out, only this card"),
      limit: z.enum(["firstEachTurn"]).optional().describe("Only the first time in each turn"),
      if: w.schema.condition.optional().describe("Only if this is true: as it is set off, and still as its effects happen"),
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
    }, {
      card: { type: "figure", cost: { coin: 2 }, power: 1, health: 3, abilities: [{ when: "enters", who: { of: "you", type: "figure", other: true }, do: [{ damage: 1, to: "opponent" }] }] },
      reads: "When another figure you have enters, deal 1 damage to the opponent.",
      cards: { Muster: { type: "order", cost: { coin: 1 }, defence: 1, do: [{ create: "Helper", count: 2 }] } },
      scenarios: [
        { name: "Not itself", start: { you: { coin: 2, hand: ["Example"] } }, moves: ["play Example"], expect: { opponent: { life: 20 } } },
        { name: "Once for each card that enters", start: { you: { coin: 1, hand: ["Muster"], table: ["Example"] } }, moves: ["play Muster"], expect: { opponent: { life: 18 } } },
        { name: "Each card with this", start: { you: { coin: 1, hand: ["Scout"], table: ["Example", "Example"] } }, moves: ["play Scout"], expect: { opponent: { life: 18 } } },
        { name: "None of the opponent's", start: { turn: 2, you: { table: ["Example"] }, opponent: { coin: 1, hand: ["Scout"] } }, moves: ["play Scout"], expect: { opponent: { life: 20 } } },
      ],
    }],
    say: (node, t) => {
      const events: string[] = [node.when].flat();
      const when = happens(events, t, node.who);
      const then = node.if ? `if ${t.condition(node.if)}, ${t.effects(node.do)}` : t.effects(node.do, { afterThis: when.startsWith("this ") });
      return node.limit ? `the first time ${when} each turn, ${then}` : `when ${when}, ${then}`;
    },
  },
  {
    group: "ability", word: "pay", text: "Pay this to do that",
    value: (w) => w.schema.cost,
    fields: (w) => ({
      do: w.schema.effects.describe("The effects, in order"),
      timing: z.enum(["main", "anytime"]).optional().describe("When you can: on your own turn with nothing waiting, or at any time, as if left out"),
      from: z.enum(["hand", "discard"]).optional().describe("Where the card must be; if left out, in play. Whoever uses a card in their hand shows it, and nothing happens if it has left that zone by then"),
      respond: z.literal(false).optional().describe("false: nobody can answer it. It happens at once"),
      whilePaying: z.literal(true).optional().describe("Whenever its player pays for something, the card is tapped for it if it is needed. It is never a move of its own. Only for `{ \"tap\": \"this\" }` and `gain`, in a game whose `resources` say `\"paying\": \"automatic\"`"),
    }),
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
    }, {
      card: { type: "figure", cost: { coin: 2 }, power: 1, health: 2, abilities: [{ pay: { coin: 1 }, timing: "main", do: [{ damage: 1, to: "opponent" }] }] },
      reads: "On your own turn with nothing waiting, pay 1: deal 1 damage to the opponent.",
      scenarios: [
        { name: "Your turn", start: { you: { coin: 1, table: ["Example"] } }, moves: ["use Example"], expect: { opponent: { life: 19 } } },
        {
          name: "Not as an answer", start: { turn: 2, you: { coin: 2, hand: ["Shelter"], table: ["Example"] }, opponent: { table: ["Scout"] } },
          moves: ["attack with Scout"], legal: ["play Shelter"], notLegal: ["use Example"],
        },
      ],
    }, {
      card: { type: "figure", cost: { coin: 5 }, power: 5, health: 5, abilities: [{ pay: { coin: 1 }, from: "hand", timing: "main", do: [{ move: "this", to: "discard" }, { draw: 1 }] }] },
      reads: "From your hand, on your own turn with nothing waiting, pay 1: put this into its owner's discard pile, then draw a card.",
      scenarios: [
        { name: "In your hand", start: { you: { coin: 1, hand: ["Example"], deck: ["Scout"] } }, moves: ["use Example [from hand]"], expect: { you: { coin: 0, hand: ["Scout"], discard: ["Example"] } } },
        {
          name: "Not a second time before it happens", start: { you: { coin: 2, hand: ["Example"] }, opponent: { coin: 1, hand: ["Shelter"] } },
          moves: ["use Example [from hand]", "pass"], notLegal: ["use Example [from hand]"], expect: { you: { coin: 1, discard: ["Example"] } },
        },
        { name: "Not in play", start: { you: { coin: 1, table: ["Example"] } }, moves: [], legal: ["attack with Example"], notLegal: ["use Example", "use Example [from hand]"] },
      ],
    }, {
      card: { type: "figure", cost: { coin: 3 }, power: 2, health: 1, abilities: [{ pay: { coin: 2 }, from: "discard", timing: "main", do: [{ move: "this", to: "table" }] }] },
      reads: "On your own turn with nothing waiting, pay 2: put this from your discard pile onto the table.",
      scenarios: [
        { name: "Back from the discard pile", start: { you: { coin: 2, discard: ["Example", "Scout"] } }, moves: ["use Example [from discard]"], expect: { you: { coin: 0, table: ["Example"], discard: ["Scout"] } } },
        { name: "Not from the hand or in play", start: { you: { coin: 2, hand: ["Example"], table: ["Example"] } }, moves: [], notLegal: ["use Example", "use Example [from hand]", "use Example [from discard]"] },
        {
          name: "Nothing happens if it is gone by then", start: { you: { coin: 2, discard: ["Example"] }, opponent: { coin: 1, hand: ["Sweep"] } },
          moves: ["use Example [from discard]", "play Sweep > P1 Example"], expect: { you: { table: 0, discard: 0, exile: ["Example"] } },
        },
      ],
      cards: { Sweep: { type: "order", cost: { coin: 1 }, defence: 1, do: [{ move: { target: { zone: "discard" } }, to: "exile" }] } },
    }, {
      card: { type: "figure", cost: { coin: 2 }, power: 1, health: 1, abilities: [{ pay: { sacrifice: "this" }, respond: false, do: [{ gain: { coin: 2 } }] }] },
      reads: "Sacrifice this: gain 2 coin (nobody can answer).",
      scenarios: [
        {
          name: "At once, though the opponent could answer", start: { you: { table: ["Example"], hand: ["Boulder"] }, opponent: { coin: 1, hand: ["Shelter"] } },
          moves: ["use Example"], legal: ["play Boulder"], notLegal: ["pass"], expect: { you: { coin: 2 } },
        },
        {
          name: "While you answer, you go on answering", start: { turn: 2, you: { table: ["Example"], hand: ["Shelter"] }, opponent: { table: ["Boulder"] } },
          moves: ["attack with Boulder", "use Example"], legal: ["play Shelter", "pass"],
        },
      ],
    }, {
      card: { type: "figure", cost: { coin: 2 }, power: 1, health: 1, abilities: [{ pay: { tap: "this" }, whilePaying: true, do: [{ gain: { coin: 1 } }] }] },
      reads: "Tap this: gain 1 coin.",
      rules: { resources: { paying: "automatic" } }, soThat: "cards can pay for others",
      scenarios: [
        {
          name: "It pays by itself what is missing", start: { you: { coin: 1, hand: ["Boulder"], table: ["Example"] } }, moves: ["play Boulder"], notLegal: ["attack with Example"],
          expect: { you: { coin: 0, table: ["Example", "Boulder"] }, cards: { Example: { ready: false } } },
        },
        { name: "It isn't tapped if it isn't needed", start: { you: { coin: 2, hand: ["Boulder"], table: ["Example"] } }, moves: ["play Boulder"], expect: { cards: { Example: { ready: true } } } },
        { name: "It is no move", start: { you: { table: ["Example"] } }, moves: [], legal: ["attack with Example"], notLegal: ["use Example"] },
        { name: "Tapped, it can't pay", start: { you: { coin: 1, hand: ["Boulder"], table: [{ card: "Example", ready: false }] } }, moves: [], notLegal: ["play Boulder"] },
      ],
    }],
    say: (node, t) => {
      const [first] = node.do, comes = !!node.from && first?.move === "this" && first.to === "table";       // then that says where it is
      return `${node.from && !comes ? `from your ${t.zone(node.from)}, ` : ""}${node.timing === "main" ? "on your own turn with nothing waiting, " : ""}${pays(node.pay, t)}: ${t.effects(node.do, { from: comes ? node.from : undefined })}${node.respond === false ? " (nobody can answer)" : ""}`;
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
    group: "ability", word: "always", text: "As long as this card is in play, the cards in `to` are changed, or this card if `to` is left out. `cost` and `timing` work before that: wherever the card can be played from",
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
  {
    group: "ability", word: "enters", text: "How this card comes into play, from wherever: `\"tapped\"`, so it was never ready there",
    value: () => z.literal("tapped"),
    examples: [{
      card: { type: "figure", cost: { coin: 1 }, power: 3, health: 3, abilities: [{ enters: "tapped" }, { pay: { tap: "this" }, do: [{ gainLife: 1 }] }] },
      reads: "This enters tapped. Tap this: gain 1 life.",
      scenarios: [
        {
          name: "Not ready for a moment", start: { you: { coin: 1, hand: ["Example"] } }, moves: ["play Example"], notLegal: ["use Example"],
          expect: { cards: { Example: { ready: false } } },
        },
        { name: "Ready in your next turn", start: { you: { coin: 1, hand: ["Example"] } }, moves: ["play Example", "end turn", "end turn"], legal: ["use Example"] },
      ],
    }],
    say: () => "this enters tapped",
  },
  {
    group: "ability", word: "leavesTo", text: "Whatever would put this card from the table into another zone puts it into this one instead. So it doesn't die, though it does leave",
    value: (w) => w.schema.ownZone,
    examples: [{
      card: { type: "figure", cost: { coin: 1 }, power: 2, health: 1, abilities: [{ leavesTo: "exile" }, { when: "dies", do: [{ draw: 1 }] }, { when: "leaves", do: [{ gainLife: 1 }] }] },
      reads: "If this would leave the table, it goes to exile instead.",
      scenarios: [
        {
          name: "Destroyed", start: { turn: 2, you: { table: ["Example"] }, opponent: { table: ["Boulder"] } }, moves: ["attack with Boulder > P1 Example"],
          expect: { you: { table: 0, discard: 0, exile: ["Example"], hand: 0, life: 21 } },
        },
        {
          name: "Returned to the hand", start: { you: { coin: 1, hand: ["Recall"], table: ["Example"] } }, moves: ["play Recall > Example"],
          expect: { you: { hand: 0, exile: ["Example"] } },
        },
      ],
      cards: { Recall: { type: "order", cost: { coin: 1 }, defence: 1, do: [{ move: { target: { type: "figure" } }, to: "hand" }] } },
    }],
    say: (node, t) => `if this would leave the table, it goes to ${t.zone(node.leavesTo)} instead`,
  },
  {
    group: "play", word: "alsoPay", text: "An extra cost of the card. If it is `optional`, playing the card with it is a move of its own, and `paid` tells later whether it was paid",
    value: (w) => w.schema.cost,
    fields: () => ({ optional: z.literal(true).describe("The player needn't pay it") }),
    examples: [{
      card: {
        type: "figure", cost: { coin: 2 }, power: 2, health: 2, keywords: [{ extra: { coin: 1 } }],
        abilities: [{ when: "enters", if: { paid: "extra" }, do: [{ draw: 1 }] }],
      },
      reads: "Extra 1 (you may also pay 1). When this enters, if extra was paid, draw a card.",
      scenarios: [
        { name: "Two moves", start: { you: { coin: 3, hand: ["Example"] } }, moves: [], legal: ["play Example", "play Example [extra]"] },
        { name: "Paid", start: { you: { coin: 3, hand: ["Example"] } }, moves: ["play Example [extra]"], expect: { you: { coin: 0, hand: 1, table: ["Example"] } } },
        { name: "Not paid", start: { you: { coin: 3, hand: ["Example"] } }, moves: ["play Example"], expect: { you: { coin: 1, hand: 0, table: ["Example"] } } },
        { name: "Only as much as you can pay", start: { you: { coin: 2, hand: ["Example"] } }, moves: [], legal: ["play Example"], notLegal: ["play Example [extra]"] },
      ],
    }],
    say: (node, t) => `you may also ${pays(node.alsoPay, t)}`,
  },
];
