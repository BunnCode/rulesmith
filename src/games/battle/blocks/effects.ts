import { z } from "zod";
import { change, EVERYONE, hurt, leavePlay, newCard, playerRef, putOnTable, queueDraws, type Ref } from "../state.js";
import { isInPlay } from "../values.js";
import type { Block, Run } from "./block.js";
import { gets } from "./changes.js";
import { article } from "./words.js";

/** The cards in play among those that this field means: the others can't be dealt with. */
const cardsAt = (r: Run, field: string): Ref[] => r.at(field).filter((ref) => ref >= 0 && isInPlay(r.s, ref));

export const effects: Block[] = [
  {
    group: "effect", word: "damage", deals: { field: "to", players: true }, text: "Deal this much damage to something",
    value: (w) => w.schema.amount,
    fields: (w) => ({ to: w.schema.pick.describe("Which cards and players") }),
    examples: [{
      card: { type: "order", cost: { coin: 2 }, defence: 1, do: [{ damage: 2, to: { target: "any" } }] },
      reads: "Deal 2 damage to any target.",
      scenarios: [
        {
          name: "To a player", start: { you: { coin: 2, hand: ["Example"] } },
          moves: ["play Example > P2"], expect: { opponent: { life: 18 }, you: { discard: ["Example"] } },
        },
        {
          name: "To a figure that survives it", start: { you: { coin: 2, hand: ["Example"] }, opponent: { table: ["Boulder"] } },
          moves: ["play Example > P2 Boulder"], expect: { opponent: { life: 20 }, cards: { "P2 Boulder": { damage: 2 } } },
        },
        {
          name: "To one that doesn't", start: { you: { coin: 2, hand: ["Example"] }, opponent: { table: ["Scout"] } },
          moves: ["play Example > P2 Scout"], expect: { opponent: { table: 0, discard: ["Scout"] } },
        },
      ],
    }],
    say: (node, t) => `${t.does("deal")} ${t.amount(node.damage)} damage to ${t.pick(node.to)}`,
    compile: (node, c) => ({ damage: node.damage, to: c.pick(node.to) }),
    run: (r) => {
      const n = r.num("damage"), players = r.at("to").filter((ref) => ref < 0), cards = cardsAt(r, "to");
      const hit = [...players, ...cards];
      for (const ref of hit) hurt(r.s, ref, n);
      r.done(hit, n > 0 && hit.length > 0);
    },
  },
  {
    group: "effect", word: "gainLife", deals: "you", text: "Gain this much life", value: (w) => w.schema.amount,
    examples: [{
      card: { type: "order", cost: { coin: 1 }, defence: 2, do: [{ gainLife: 3 }] },
      reads: "Gain 3 life.",
      scenarios: [{
        name: "More than at the start", start: { you: { coin: 1, hand: ["Example"] } },
        moves: ["play Example"], expect: { you: { life: 23 }, opponent: { life: 20 } },
      }],
    }],
    say: (node, t) => `${t.does("gain")} ${t.amount(node.gainLife)} life`,
    run: (r) => {
      const n = r.num("gainLife");
      r.s.sides[r.f.you].life += n;
      r.done([playerRef(r.f.you)], n > 0);
    },
  },
  {
    group: "effect", word: "draw", deals: "nothing", text: "Draw this many cards", value: (w) => w.schema.amount,
    examples: [{
      card: { type: "order", cost: { coin: 2 }, defence: 2, do: [{ draw: 2 }] },
      reads: "Draw 2 cards.",
      scenarios: [
        {
          name: "Two cards", start: { you: { coin: 2, hand: ["Example"], deck: ["Scout", "Boulder", "Shelter"] } },
          moves: ["play Example"], expect: { you: { hand: 2, deck: 1 } },
        },
        {
          name: "More than there are", start: { you: { coin: 2, hand: ["Example"], deck: ["Scout"] } },
          moves: ["play Example"], expect: { winner: "opponent", ending: "emptyDraw" },
        },
      ],
    }],
    say: (node, t) => `${t.does("draw")} ${t.amount(node.draw, "card")}`,
    // Which cards come is up to chance, after this. `it` is their number: so far, no effect can do anything to a card in a hand.
    run: (r) => {
      queueDraws(r.s, r.f.you, r.num("draw"), true);
      r.done(r.num("draw"));
    },
  },
  {
    group: "effect", word: "create", deals: "new", text: "Put a new card with this name into play", value: (w) => w.schema.card,
    examples: [{
      card: { type: "order", cost: { coin: 1 }, defence: 1, do: [{ create: "Helper" }] },
      reads: "Create a Helper.",
      scenarios: [{
        name: "It has just come into play", start: { you: { coin: 1, hand: ["Example"] } },
        moves: ["play Example"], notLegal: ["attack with Helper"], expect: { you: { table: ["Helper"] } },
      }],
    }],
    say: (node, t) => `${t.does("create")} ${article(node.create)}`,
    compile: (node, c) => ({ create: c.card(node.create) }),
    run: (r) => {
      const ref = newCard(r.s, r.f.you, r.node.create, EVERYONE);
      putOnTable(r.s, ref);
      r.emit("enters", ref);
      r.done([ref]);
    },
  },
  {
    group: "effect", word: "destroy", deals: { field: "destroy", gone: true }, together: true, text: "Destroy something in play", value: (w) => w.schema.pick,
    examples: [{
      card: { type: "order", cost: { coin: 4 }, defence: 1, do: [{ destroy: { target: { type: "figure" } } }] },
      reads: "Destroy target figure.",
      scenarios: [
        {
          name: "Whatever its health", start: { you: { coin: 4, hand: ["Example"] }, opponent: { table: ["Boulder"] } },
          moves: ["play Example > P2 Boulder"], expect: { opponent: { table: 0, discard: ["Boulder"] } },
        },
        {
          name: "Nothing to destroy", start: { you: { coin: 4, hand: ["Example"] } },
          moves: [], notLegal: ["play Example"], legal: ["end turn"],
        },
      ],
    }],
    say: (node, t) => `${t.does("destroy")} ${t.pick(node.destroy)}`,
    compile: (node, c) => ({ destroy: c.pick(node.destroy) }),
    run: (r) => {
      const cards = cardsAt(r, "destroy");
      for (const ref of cards) r.emit("dies", ref);                             // before they lose the keywords that they were given
      for (const ref of cards) leavePlay(r.b, r.s, ref);
      r.done(cards);
    },
  },
  {
    group: "effect", word: "give", deals: { field: "to" }, text: "Change something: its numbers or its keywords",
    value: (w) => w.schema.changes,
    fields: (w) => ({
      to: w.schema.pick.describe("Which cards"),
      until: z.enum(["endOfTurn"]).optional().describe("When it is over; if left out, when the card leaves play"),
    }),
    examples: [{
      card: {
        type: "order", cost: { coin: 1 }, defence: 2,
        do: [{ give: { power: 2 }, to: { target: { type: "figure" } }, until: "endOfTurn" }],
      },
      reads: "Target figure gets +2 power until end of turn.",
      scenarios: [
        {
          name: "Stronger this turn", start: { you: { coin: 1, hand: ["Example"], table: ["Scout"] } },
          moves: ["play Example > Scout", "attack with Scout"], expect: { opponent: { life: 16 } },
        },
        {
          name: "Not any more in the next", start: { you: { coin: 1, hand: ["Example"], table: ["Scout"] } },
          moves: ["play Example > Scout", "end turn"], expect: { cards: { Scout: { power: 2 } } },
        },
      ],
    }, {
      card: {
        type: "figure", cost: { coin: 2 }, power: 1, health: 2,
        abilities: [{ when: "attacks", do: [{ give: { power: 1 }, to: "this" }] }],
      },
      reads: "When this attacks, it gets +1 power.",
      scenarios: [{
        name: "It adds up", start: { you: { table: ["Example"] } },
        moves: ["attack with Example", "end turn", "end turn", "attack with Example"],
        expect: { opponent: { life: 15 }, cards: { Example: { power: 3 } } },
      }],
    }],
    say: (node, t) => `${gets(node, t)}${node.until ? " until end of turn" : ""}`,
    compile: (node, c) => ({ given: { change: c.change(node.give), until: node.until }, to: c.pick(node.to) }),
    run: (r) => {
      const cards = cardsAt(r, "to");
      for (const ref of cards) change(r.s, ref, { given: [...r.s.cards[ref]!.given, r.node.given] });
      r.done(cards);
    },
  },
  {
    group: "effect", word: "ready", deals: { field: "ready" }, text: "Ready something, so that it can be used again", value: (w) => w.schema.pick,
    examples: [{
      card: { type: "order", cost: { coin: 2 }, defence: 2, do: [{ ready: { target: { of: "you", type: "figure" } } }] },
      reads: "Ready target figure you have.",
      scenarios: [{
        name: "A second attack", start: { you: { coin: 2, hand: ["Example"], table: ["Scout"] } },
        moves: ["attack with Scout", "play Example > Scout", "attack with Scout"],
        expect: { opponent: { life: 16 }, cards: { Scout: { ready: false } } },
      }],
    }],
    say: (node, t) => `${t.does("ready")} ${t.pick(node.ready)}`,
    compile: (node, c) => ({ ready: c.pick(node.ready) }),
    run: (r) => {
      const cards = cardsAt(r, "ready"), tapped = cards.filter((ref) => !r.s.cards[ref]!.ready);
      for (const ref of tapped) change(r.s, ref, { ready: true });
      r.done(cards, tapped.length > 0);
    },
  },
];
