import { z } from "zod";
import { queueLook } from "../choices.js";
import { HAND } from "../compile.js";
import type { Words } from "../format.js";
import { change, EVERYONE, hurt, newCard, playerRef, putOnTable, queueDraws, type Ref } from "../state.js";
import { isInPlay, zoneOf } from "../zones.js";
import type { Block, Run, Teller } from "./block.js";
import { gets, isMany } from "./changes.js";
import { topCards } from "./words.js";

/** The cards in play among those that this field means: the others can't be dealt with. */
const cardsAt = (r: Run, field: string): Ref[] => r.at(field).filter((ref) => ref >= 0 && isInPlay(r.s, ref));

/** Beside every field with picks. */
const count = (w: Words) => ({ count: w.schema.count.optional().describe("How many cards to `choose`; if left out, one. `{ \"upTo\": 2 }` lets the player stop earlier") });

/** The cards that this field means, if they are still anywhere: a token isn't once it has left play. */
const cardsAnywhere = (r: Run, field: string): Ref[] =>
  r.at(field).filter((ref) => ref >= 0 && (zoneOf(r.s, ref) !== undefined || r.s.sides[r.s.cards[ref]!.owner].top.includes(ref)));

/** "return target figure to its owner's hand", "put the top card of your deck into exile". */
function moves({ move: pick, to, count: n }: any, t: Teller): string {
  const { top, target, each, choose } = pick, returns = to === "hand" && top === undefined;
  const yours = top !== undefined || [target, each, choose].some((filter) => filter?.of === "you");
  const whose = to !== "hand" && to !== "discard" ? "" : yours ? "your " : isMany(pick, n) ? "their owners' " : "its owner's ";
  return `${t.does(returns ? "return" : "put")} ${t.pick(pick, n)} ${returns ? "to" : "into"} ${whose}${t.zone(to)}`;
}

export const effects: Block[] = [
  {
    group: "effect", word: "damage", deals: { field: "to", players: true }, text: "Deal this much damage to something",
    value: (w) => w.schema.amount,
    fields: (w) => ({ to: w.schema.pick.describe("Which cards and players"), ...count(w) }),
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
    say: (node, t) => `${t.does("deal")} ${t.amount(node.damage)} damage to ${t.pick(node.to, node.count)}${t.each(node.damage)}`,
    compile: (node, c) => ({ damage: c.amount(node.damage), to: c.pick(node.to, { count: node.count }) }),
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
    }, {
      card: { type: "order", cost: { coin: 1 }, defence: 1, do: [{ gainLife: { count: { of: "you", type: "figure" } } }] },
      reads: "Gain 1 life for each figure you have.",
      scenarios: [
        {
          name: "As many as there are when it happens", start: { you: { coin: 1, hand: ["Example"], table: ["Scout", "Boulder"] }, opponent: { table: ["Scout"] } },
          moves: ["play Example"], expect: { you: { life: 22 } },
        },
        { name: "None", start: { you: { coin: 1, hand: ["Example"] } }, moves: ["play Example"], expect: { you: { life: 20 } } },
      ],
    }],
    say: (node, t) => `${t.does("gain")} ${t.amount(node.gainLife)} life${t.each(node.gainLife)}`,
    compile: (node, c) => ({ gainLife: c.amount(node.gainLife) }),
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
    say: (node, t) => `${t.does("draw")} ${t.amount(node.draw, "card")}${t.each(node.draw)}`,
    compile: (node, c) => ({ draw: c.amount(node.draw) }),
    // Which cards come is up to chance, after this. `it` is their number: so far, no effect can do anything to a card in a hand.
    run: (r) => {
      const n = r.num("draw");
      queueDraws(r.s, r.f.you, n, true);
      r.done(n);
    },
  },
  {
    group: "effect", word: "create", deals: "new", text: "Put a new card with this name into play", value: (w) => w.schema.card,
    fields: (w) => ({ count: w.schema.amount.optional().describe("How many; if left out, one") }),
    examples: [{
      card: { type: "order", cost: { coin: 1 }, defence: 1, do: [{ create: "Helper" }] },
      reads: "Create a Helper.",
      scenarios: [{
        name: "It has just come into play", start: { you: { coin: 1, hand: ["Example"] } },
        moves: ["play Example"], notLegal: ["attack with Helper"], expect: { you: { table: ["Helper"] } },
      }],
    }, {
      card: { type: "order", cost: { coin: 2 }, defence: 1, do: [{ create: "Helper", count: 2 }] },
      reads: "Create 2 Helpers.",
      scenarios: [{
        name: "Two of them", start: { you: { coin: 2, hand: ["Example"] } },
        moves: ["play Example"], expect: { you: { table: ["Helper", "Helper"] } },
      }],
    }],
    say: (node, t) => `${t.does("create")} ${t.amount(node.count ?? 1, node.create)}${t.each(node.count)}`,
    compile: (node, c) => ({ create: c.card(node.create), count: c.amount(node.count ?? 1) }),
    run: (r) => {
      const refs = Array.from({ length: r.num("count") }, () => newCard(r.s, r.f.you, r.node.create, EVERYONE));
      for (const ref of refs) putOnTable(r.s, ref);
      for (const ref of refs) r.emit("enters", ref);
      r.done(refs);
    },
  },
  {
    group: "effect", word: "destroy", deals: { field: "destroy", gone: "destroyed" }, together: true, text: "Destroy something in play", value: (w) => w.schema.pick,
    fields: count,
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
    say: (node, t) => `${t.does("destroy")} ${t.pick(node.destroy, node.count)}`,
    compile: (node, c) => ({ destroy: c.pick(node.destroy, { count: node.count }) }),
    run: (r) => {
      const cards = cardsAt(r, "destroy");
      r.done(cards, cards.length > 0, r.move(cards, "discard", true));
    },
  },
  {
    group: "effect", word: "move", deals: { field: "move", anywhere: true, gone: "moved" }, together: true,
    text: "Put cards into another zone of their owner. What happened to a card in play is over then, and a token is gone",
    value: (w) => w.schema.pick,
    fields: (w) => ({ to: w.schema.place.describe("The zone: `\"hand\"`, `\"discard\"` or one of the game's own `zones`"), ...count(w) }),
    examples: [{
      card: { type: "order", cost: { coin: 1 }, defence: 1, do: [{ move: { target: { type: "figure" } }, to: "hand" }] },
      reads: "Return target figure to its owner's hand.",
      scenarios: [
        {
          name: "What happened to it is over", start: { you: { coin: 3, hand: ["Example", "Shelter"], table: [{ card: "Boulder", damage: 3, ready: false }] } },
          moves: ["play Example > Boulder", "play Boulder"], expect: { you: { hand: 1, table: ["Boulder"] }, cards: { Boulder: { damage: 0, ready: true } } },
        },
        {
          name: "Changes are over, too",
          start: { you: { coin: 3, hand: ["Example", "Stronger"], table: ["Scout"] } },
          moves: ["play Stronger > Scout", "play Example > Scout", "play Scout"], expect: { cards: { Scout: { power: 2 } } },
        },
        {
          name: "To its owner, not to you", start: { you: { coin: 1, hand: ["Example"] }, opponent: { table: ["Scout"] } },
          moves: ["play Example > P2 Scout"], expect: { you: { hand: 0 }, opponent: { table: 0, hand: ["Scout"] } },
        },
        {
          name: "A token is gone", start: { you: { coin: 1, hand: ["Example"] }, opponent: { table: ["Helper"] } },
          moves: ["play Example > P2 Helper"], expect: { opponent: { table: 0, hand: 0, discard: 0 } },
        },
      ],
      cards: { Stronger: { type: "order", cost: { coin: 1 }, defence: 1, do: [{ give: { power: 2 }, to: { target: { type: "figure" } } }] } },
    }],
    say: moves,
    compile: (node, c) => ({ move: c.pick(node.move, { count: node.count, open: c.isOpen(node.to) }), to: node.to }),
    run: (r) => {
      const cards = cardsAnywhere(r, "move");
      r.done(cards, cards.length > 0, r.move(cards, r.node.to));
    },
  },
  {
    group: "effect", word: "discard", deals: "hand",
    text: "Put this many cards from your hand on your discard pile; you choose them. `{ \"upTo\": 2 }` lets you stop earlier, `{ \"downTo\": 7 }` leaves 7 in your hand, and `\"all\"` leaves none",
    value: (w) => w.schema.discard,
    examples: [{
      card: { type: "order", cost: { coin: 1 }, defence: 1, do: [{ discard: { downTo: 7 } }] },
      reads: "Discard down to 7 cards.",
      scenarios: [
        {
          name: "One of 8", start: { you: { coin: 1, hand: ["Example", "Scout", "Scout", "Scout", "Scout", "Boulder", "Boulder", "Boulder", "Shelter"] } },
          moves: ["play Example", "discard Boulder"], notLegal: ["done", "discard Boulder", "discard Shelter"],
          expect: { you: { hand: ["Scout", "Scout", "Scout", "Scout", "Boulder", "Boulder", "Shelter"], discard: ["Boulder", "Example"] } },
        },
        {
          name: "7 may stay", start: { you: { coin: 1, hand: ["Example", "Scout", "Scout", "Scout", "Scout", "Boulder", "Boulder", "Boulder"] } },
          moves: ["play Example"], legal: ["end turn"], expect: { you: { hand: 7, discard: ["Example"] } },
        },
      ],
    }, {
      card: { type: "order", cost: { coin: 1 }, defence: 1, do: [{ draw: 2 }, { discard: 1 }] },
      reads: "Draw 2 cards, then discard a card.",
      scenarios: [
        {
          name: "You choose which", start: { you: { coin: 1, hand: ["Example"], deck: ["Scout", "Boulder"] } },
          moves: ["play Example"], legal: ["discard Scout", "discard Boulder"], notLegal: ["done"],
        },
        {
          name: "A drawn one", start: { you: { coin: 1, hand: ["Example"], deck: ["Scout", "Boulder"] } },
          moves: ["play Example", "discard Scout"], expect: { you: { hand: ["Boulder"], discard: ["Scout", "Example"] } },
        },
      ],
    }],
    say: (node, t) => `${t.does("discard")} ${node.discard === "all" ? "your hand" : `${t.amount(node.discard, "card")}${t.each(node.discard)}`}`,
    compile: (node, c) => ({ discard: c.pick(HAND, { how: "discard", count: node.discard }) }),
    run: (r) => {
      const cards = r.at("discard");
      r.done(cards, cards.length > 0, r.move(cards, "discard"));
    },
  },
  {
    group: "effect", word: "look", deals: "nothing",
    text: "Look at this many cards on top of your deck, without showing them. First choose those that go to the bottom, then the order of the others",
    value: (w) => w.schema.amount,
    fields: () => ({
      of: z.enum(["deck"]).describe("Where they are"),
      put: z.enum(["any to the bottom"]).describe("What you may do with them; the rest goes back on top in any order"),
    }),
    examples: [{
      card: { type: "order", cost: { coin: 1 }, defence: 1, do: [{ look: 2, of: "deck", put: "any to the bottom" }] },
      reads: "Look at the top 2 cards of your deck; put any of them at the bottom and the rest back on top in any order.",
      scenarios: [
        {
          name: "One to the bottom", start: { you: { coin: 1, hand: ["Example"], deck: ["Scout", "Boulder"] } },
          moves: ["play Example", "P1 finds Scout on top", "P1 finds Boulder on top", "choose Scout", "done", "end turn", "end turn", "P1 draws Boulder"],
          expect: { you: { hand: ["Boulder"], deck: ["Scout"] } },
        },
        {
          name: "Both to the bottom, from left to right", start: { you: { coin: 1, hand: ["Example"], deck: ["Scout", "Boulder", "Shelter"] } },
          moves: ["play Example", "P1 finds Scout on top", "P1 finds Boulder on top", "choose Scout", "choose Boulder", "end turn", "end turn", "P1 draws Shelter"],
          expect: { you: { hand: ["Shelter"], deck: ["Scout", "Boulder"] } },
        },
        {
          name: "Both stay, and you say which is on top", start: { you: { coin: 1, hand: ["Example"], deck: ["Scout", "Boulder"] } },
          moves: ["play Example", "P1 finds Scout on top", "P1 finds Boulder on top", "done", "choose Boulder", "end turn", "end turn", "P1 draws Boulder"],
          expect: { you: { hand: ["Boulder"], deck: ["Scout"] } },
        },
        {
          name: "Only one is left", start: { you: { coin: 1, hand: ["Example"], deck: ["Scout"] } },
          moves: ["play Example", "P1 finds Scout on top"], legal: ["choose Scout", "done"], expect: { you: { deck: 1 } },
        },
      ],
    }],
    say: (node, t) => {
      const cards = topCards(node.look, t.each(node.look));
      return `${t.does("look")} at ${cards}; ${node.look === 1 ? "you may put it at the bottom" : "put any of them at the bottom and the rest back on top in any order"}`;
    },
    compile: (node, c) => ({ look: c.amount(node.look) }),
    run: (r) => r.done(queueLook(r.s, r.f.you, r.num("look"))),
  },
  {
    group: "effect", word: "give", deals: { field: "to" }, text: "Change something: its numbers or its keywords",
    value: (w) => w.schema.changes,
    fields: (w) => ({
      to: w.schema.pick.describe("Which cards"),
      ...count(w),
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
    compile: (node, c) => ({ given: { change: c.change(node.give), until: node.until }, to: c.pick(node.to, { count: node.count }) }),
    run: (r) => {
      const cards = cardsAt(r, "to");
      for (const ref of cards) change(r.s, ref, { given: [...r.s.cards[ref]!.given, r.node.given] });
      r.done(cards);
    },
  },
  {
    group: "effect", word: "ready", deals: { field: "ready" }, text: "Ready something, so that it can be used again", value: (w) => w.schema.pick,
    fields: count,
    examples: [{
      card: { type: "order", cost: { coin: 2 }, defence: 2, do: [{ ready: { target: { of: "you", type: "figure" } } }] },
      reads: "Ready target figure you have.",
      scenarios: [{
        name: "A second attack", start: { you: { coin: 2, hand: ["Example"], table: ["Scout"] } },
        moves: ["attack with Scout", "play Example > Scout", "attack with Scout"],
        expect: { opponent: { life: 16 }, cards: { Scout: { ready: false } } },
      }],
    }],
    say: (node, t) => `${t.does("ready")} ${t.pick(node.ready, node.count)}`,
    compile: (node, c) => ({ ready: c.pick(node.ready, { count: node.count }) }),
    run: (r) => turn(r, "ready", true),
  },
  {
    group: "effect", word: "tap", deals: { field: "tap" }, text: "Tap something, so that it can't attack or be tapped for a cost until it is ready again", value: (w) => w.schema.pick,
    fields: count,
    examples: [{
      card: { type: "order", cost: { coin: 1 }, defence: 1, do: [{ tap: { target: { type: "figure" } } }] },
      reads: "Tap target figure.",
      scenarios: [
        {
          name: "It can't attack any more", start: { you: { coin: 1, hand: ["Example"], table: ["Scout"] } },
          moves: ["play Example > Scout"], legal: ["end turn"], notLegal: ["attack with Scout"], expect: { cards: { Scout: { ready: false } } },
        },
        {
          name: "Too late for an attack that is under way", start: { turn: 2, you: { coin: 1, hand: ["Example"] }, opponent: { table: ["Scout"] } },
          moves: ["attack with Scout", "play Example > P2 Scout"], expect: { you: { life: 18 } },
        },
      ],
    }],
    say: (node, t) => `${t.does("tap")} ${t.pick(node.tap, node.count)}`,
    compile: (node, c) => ({ tap: c.pick(node.tap, { count: node.count }) }),
    run: (r) => turn(r, "tap", false),
  },
];

/** Readies or taps cards. It happened if one of them wasn't so already. */
function turn(r: Run, field: string, ready: boolean): void {
  const cards = cardsAt(r, field), others = cards.filter((ref) => r.s.cards[ref]!.ready !== ready);
  for (const ref of others) change(r.s, ref, { ready });
  r.done(cards, others.length > 0);
}
