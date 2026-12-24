import { z } from "zod";
import { playerRef, type Frame, type Player, type Ref } from "../state.js";
import { amountOf, found } from "../values.js";
import { inPlay } from "../zones.js";
import type { Block, Teller } from "./block.js";
import type { Example } from "./example.js";
import { article, numeral } from "./words.js";

const alone = (word: string, text: string, refs: (f: Frame) => Ref[], example: Example, english = (_: Teller) => word): Block => ({
  group: "pick", word, alone: true, text, examples: [example], value: () => z.literal(word), say: (_, t) => english(t), refs: (_, f) => refs(f),
});

/** "the top card of your deck", "the top 2 cards of your deck". */
export function topCards(n: any, t: Teller): string {
  const each = t.each(n);
  return `the top ${n.if ? "cards" : typeof n !== "number" || n === 1 ? "card" : `${numeral(n)} cards`} of ${t.voice.your} deck${each.startsWith(": ") ? ` (${each.slice(2)})` : each}`;
}

export const picks: Block[] = [
  {
    group: "pick", word: "target", chosen: true,
    text: "One that the player chooses. `\"any\"` offers both players and every card that damage can destroy. "
      + "For a card in hand or an ability with `pay`, the player chooses first: if there is nothing to choose, the card can't be played or the ability used. "
      + "An ability with `when` asks once it is set off: an effect for which there is nothing to choose is left out, and if that is so for all that ask, the ability does nothing. "
      + "A card that isn't in play can be chosen for one effect only",
    value: (w) => z.union([z.literal("any"), w.schema.filter]),
    examples: [{
      card: { type: "order", cost: { coin: 2 }, defence: 2, do: [{ destroy: { target: { type: "figure", power: { atMost: 1 } } } }] },
      reads: "Destroy target figure with 1 or less power.",
      scenarios: [{
        name: "Only cards like this", start: { you: { coin: 2, hand: ["Example"] }, opponent: { table: ["Scout", "Boulder"] } },
        moves: [], legal: ["play Example > P2 Boulder"], notLegal: ["play Example > P2 Scout", "play Example > P2"],
      }],
    }, {
      card: {
        type: "figure", cost: { coin: 3 }, power: 2, health: 2,
        abilities: [{ when: "enters", do: [{ damage: 1, to: { target: "any" } }] }],
      },
      reads: "When this enters, deal 1 damage to any target.",
      scenarios: [{
        name: "A player or a figure", start: { you: { coin: 3, hand: ["Example"] }, opponent: { table: ["Scout"] } },
        moves: ["play Example"], legal: ["choose P1", "choose P2", "choose Example", "choose P2 Scout"],
      }, {
        name: "The one that was chosen", start: { you: { coin: 3, hand: ["Example"] }, opponent: { table: ["Scout"] } },
        moves: ["play Example", "choose P2 Scout"], expect: { opponent: { life: 20, table: 0 } },
      }],
    }],
    say: (node, t) => (node.target === "any" ? "any target" : `target ${t.filter(node.target)}`),
    compile: (node, c) => ({ target: node.target === "any" ? "any" : c.filter(node.target) }),
    refs: ({ target }, f, s, b) => (target === "any"
      ? [playerRef(0), playerRef(1), ...inPlay(s).filter((ref) => b.cards[s.cards[ref]!.def].takesDamage)]
      : found(b, s, target, f)),
  },
  {
    group: "pick", word: "each", text: "All cards like this", value: (w) => w.schema.filter,
    examples: [{
      card: { type: "order", cost: { coin: 3 }, defence: 1, do: [{ damage: 1, to: { each: { of: "opponent", type: "figure" } } }] },
      reads: "Deal 1 damage to the opponent's figures.",
      scenarios: [{
        name: "All of theirs, none of yours", start: { you: { coin: 3, hand: ["Example"], table: ["Scout"] }, opponent: { table: ["Scout", "Boulder"] } },
        moves: ["play Example"],
        expect: { you: { table: ["Scout"] }, opponent: { life: 20, table: ["Boulder"] }, cards: { "P2 Boulder": { damage: 1 } } },
      }],
    }],
    say: (node, t) => {
      const cards = t.filter(node.each, true);
      return node.each.of ? cards : `all ${cards}`;
    },
    compile: (node, c) => ({ each: c.filter(node.each) }),
    refs: ({ each }, f, s, b) => found(b, s, each, f),
  },
  {
    group: "pick", word: "choose", settled: "choose",
    text: "Cards that the player chooses as the effect happens, one after another from left to right: `count` beside it says how many. "
      + "Unlike a `target`, they are chosen last, and if there are none, the rest still happens. "
      + "Only this can look in your own hand: `{ \"of\": \"you\", \"zone\": \"hand\" }`",
    value: (w) => w.schema.filter,
    examples: [{
      card: { type: "order", cost: { coin: 1 }, defence: 1, do: [{ ready: { choose: { type: "figure" } }, count: { upTo: 2 } }, { gainLife: 1 }] },
      reads: "Ready up to 2 figures, then gain 1 life.",
      scenarios: [
        {
          name: "None", start: { you: { coin: 1, hand: ["Example"], table: [{ card: "Scout", ready: false }] } },
          moves: ["play Example", "done"], legal: ["end turn"], expect: { you: { life: 21 }, cards: { Scout: { ready: false } } },
        },
        {
          name: "One of two", start: { you: { coin: 1, hand: ["Example"], table: [{ card: "Scout", ready: false }, { card: "Boulder", ready: false }] } },
          moves: ["play Example", "choose Scout", "done"], legal: ["end turn"], expect: { cards: { Scout: { ready: true }, Boulder: { ready: false } } },
        },
        {
          name: "After two it ends by itself",
          start: { you: { coin: 1, hand: ["Example"], table: ["Scout", "Boulder", "Helper"].map((card) => ({ card, ready: false })) } },
          moves: ["play Example", "choose Scout", "choose Boulder"], legal: ["end turn"], notLegal: ["choose Helper", "done"],
          expect: { you: { life: 21 }, cards: { Scout: { ready: true }, Boulder: { ready: true }, Helper: { ready: false } } },
        },
        {
          name: "Without a figure the rest still happens", start: { you: { coin: 1, hand: ["Example"] } },
          moves: ["play Example"], legal: ["end turn"], expect: { you: { life: 21, discard: ["Example"] } },
        },
      ],
    }, {
      card: { type: "order", cost: { coin: 1 }, defence: 1, do: [{ move: { choose: { of: "you", zone: "hand" } }, to: "exile" }] },
      reads: "Put a card in your hand into exile.",
      scenarios: [{
        name: "One must go", start: { you: { coin: 1, hand: ["Example", "Scout", "Boulder"] } },
        moves: ["play Example", "choose Scout"], expect: { you: { hand: ["Boulder"], exile: ["Scout"] } },
      }],
    }],
    say: ({ choose, count = 1 }, t) => (count === 1 || count.count ? `${article(t.filter(choose))}${t.each(count)}`
      : `${t.amount(count)} ${t.filter(choose, count.upTo === 1 ? false : "some")}`),
    compile: (node, c) => ({ choose: c.filter(node.choose) }),
    refs: ({ choose }, f, s, b) => found(b, s, choose, f),
  },
  {
    group: "pick", word: "random", settled: "random",
    text: "A card like this that chance chooses as the effect happens, or as many as `count` beside it says. Each has the same chance. If there are none, the rest still happens",
    value: (w) => w.schema.filter,
    examples: [{
      card: { type: "order", cost: { coin: 1 }, defence: 1, do: [{ move: { random: { of: "you", zone: "discard", type: "figure" } }, to: "hand" }, { gainLife: 1 }] },
      reads: "Return a random figure in your discard pile to your hand, then gain 1 life.",
      scenarios: [
        {
          name: "Chance chooses", start: { you: { coin: 1, hand: ["Example"], discard: ["Scout", "Shelter", "Boulder"] } },
          moves: ["play Example", "P1 Boulder is chosen at random"], expect: { you: { hand: ["Boulder"], discard: ["Scout", "Shelter", "Example"] } },
        },
        { name: "The only one", start: { you: { coin: 1, hand: ["Example"], discard: ["Scout", "Shelter"] } }, moves: ["play Example"], expect: { you: { hand: ["Scout"], life: 21 } } },
        { name: "None", start: { you: { coin: 1, hand: ["Example"], discard: ["Shelter"] } }, moves: ["play Example"], expect: { you: { hand: 0, life: 21 } } },
      ],
    }, {
      card: { type: "order", cost: { coin: 2 }, defence: 1, do: [{ destroy: { random: { type: "figure" } }, count: 2 }] },
      reads: "Destroy 2 random figures.",
      scenarios: [{
        name: "Two different ones", start: { you: { coin: 2, hand: ["Example"], table: ["Scout"] }, opponent: { table: ["Boulder", "Boulder"] } },
        moves: ["play Example", "P2 Boulder #2 is chosen at random", "P1 Scout is chosen at random"], expect: { you: { table: 0 }, opponent: { table: ["Boulder"] } },
      }],
    }],
    say: ({ random, count = 1 }, t) => (count === 1 || count.count ? `${article(`random ${t.filter(random)}`)}${t.each(count)}` : `${t.amount(count)} random ${t.filter(random, count.upTo === 1 ? false : "some")}`),
    compile: (node, c) => ({ random: c.filter(node.random) }),
    refs: ({ random }, f, s, b) => found(b, s, random, f),
  },
  {
    group: "pick", word: "top", settled: "find", text: "This many cards from the top of your deck; if it holds fewer, all of them",
    value: (w) => w.schema.amount,
    fields: () => ({ of: z.enum(["deck"]).describe("Where they are") }),
    examples: [{
      card: { type: "order", cost: { coin: 2 }, defence: 1, do: [{ move: { top: 2, of: "deck" }, to: "exile" }] },
      reads: "Put the top 2 cards of your deck into exile.",
      scenarios: [
        {
          name: "Both can be seen there", start: { you: { coin: 2, hand: ["Example"], deck: ["Scout", "Boulder", "Shelter"] } },
          moves: ["play Example", "P1 finds Boulder on top", "P1 finds Scout on top"], expect: { you: { exile: ["Boulder", "Scout"], deck: ["Shelter"] } },
        },
        {
          name: "Only one is left", start: { you: { coin: 2, hand: ["Example"], deck: ["Scout"] } },
          moves: ["play Example"], expect: { you: { exile: ["Scout"], deck: 0 } },
        },
      ],
    }],
    say: (node, t) => topCards(node.top, t),
    compile: (node, c) => ({ top: c.amount(node.top) }),
    refs: ({ top }, f, s, b) => s.sides[f.you].top.slice(0, amountOf(top, f, s, b)),
  },
  {
    group: "pick", word: "search", settled: "search",
    text: "Cards like this that you look for in your deck: `count` beside it says how many at the most, and you may find fewer. Everybody sees what you take. Then the deck is shuffled, so nobody knows any more what lies where",
    value: (w) => w.schema.filter,
    examples: [{
      card: { type: "order", cost: { coin: 1 }, defence: 1, do: [{ move: { search: { type: "figure" } }, to: "hand" }] },
      reads: "Search your deck for a figure, put it into your hand and shuffle.",
      scenarios: [
        {
          name: "You take the one you want", start: { you: { coin: 1, hand: ["Example"], deck: ["Scout", "Boulder", "Shelter"] } },
          moves: ["play Example", "find Boulder"], notLegal: ["find Scout"], expect: { you: { hand: ["Boulder"], deck: ["Scout", "Shelter"] } },
        },
        {
          name: "Only cards like this", start: { you: { coin: 1, hand: ["Example"], deck: ["Scout", "Shelter"] } },
          moves: ["play Example", "done"], notLegal: ["find Shelter"], expect: { you: { hand: 0, deck: 2 } },
        },
        {
          name: "You are asked even if there is none: nobody else learns that", start: { you: { coin: 1, hand: ["Example"], deck: ["Shelter"] } },
          moves: ["play Example", "done"], expect: { you: { deck: ["Shelter"] } },
        },
        {
          name: "What was known of the deck is over", start: { you: { coin: 2, hand: ["Example", "Glance"], deck: ["Scout", "Shelter"] } },
          moves: ["play Glance", "P1 finds Shelter on top", "done", "play Example", "done", "end turn", "end turn", "P1 draws Scout"], expect: { you: { hand: ["Scout"] } },
        },
      ],
      cards: { Glance: { type: "order", cost: { coin: 1 }, defence: 1, do: [{ look: 1, of: "deck", put: "any to the bottom" }] } },
    }, {
      card: { type: "order", cost: { coin: 2 }, defence: 1, do: [{ move: { search: { name: "Scout" } }, count: 2, to: "table", tapped: true }] },
      reads: "Search your deck for up to 2 cards named Scout, put them onto the table, tapped, and shuffle.",
      scenarios: [{
        name: "Two of three", start: { you: { coin: 2, hand: ["Example"], deck: ["Scout", "Scout", "Scout"] } },
        moves: ["play Example", "find Scout", "find Scout"], expect: { you: { table: ["Scout", "Scout"], deck: 1 }, cards: { Scout: { ready: false } } },
      }],
    }],
    say: ({ search, count = 1 }, t) => `${count === 1 ? article(t.filter(search)) : count === "all" ? `any number of ${t.filter(search, "some")}` : `${t.amount(typeof count === "number" ? { upTo: count } : count)} ${t.filter(search, "some")}${t.each(count)}`} from ${t.voice.your} deck`,
    compile: (node, c) => ({ filter: c.filter(node.search) }),
    refs: () => [],
  },
  alone("this", "The card that this stands on", (f) => (f.self >= 0 ? [f.self] : []), {
    card: {
      type: "figure", cost: { coin: 2 }, power: 1, health: 3,
      abilities: [{ pay: { coin: 1 }, do: [{ give: { power: 1 }, to: "this", until: "endOfTurn" }] }],
    },
    reads: "Pay 1: this gets +1 power until end of turn.",
    scenarios: [{
      name: "Only the one that you pay for", start: { you: { coin: 2, table: ["Example", "Example"] } },
      moves: ["use Example", "use Example"], expect: { cards: { Example: { power: 3 }, "Example #2": { power: 1 } } },
    }],
  }),
  alone("it", "What the last effect or choice dealt with", (f) => f.it, {
    card: { type: "order", cost: { coin: 2 }, defence: 1, do: [{ create: "Helper" }, { give: { power: 1 }, to: "it" }] },
    reads: "Create a Helper, then it gets +1 power.",
    scenarios: [{
      name: "Only the new one", start: { you: { coin: 2, hand: ["Example"], table: ["Helper"] } }, moves: ["play Example"],
      expect: { cards: { Helper: { power: 1 }, "Helper #2": { power: 2 } } },
    }],
  }),
  alone("you", "The player whose card this is", (f) => [playerRef(f.you)], {
    card: { type: "order", cost: { coin: 1 }, defence: 1, do: [{ draw: 2 }, { damage: 2, to: "you" }] },
    reads: "Draw 2 cards, then deal 2 damage to you.",
    scenarios: [{
      name: "Cards for life", start: { you: { coin: 1, hand: ["Example"] } },
      moves: ["play Example"], expect: { you: { hand: 2, life: 18 }, opponent: { life: 20 } },
    }],
  }, (t) => t.voice.them),
  alone("opponent", "The other player", (f) => [playerRef(1 - f.you as Player)], {
    card: { type: "order", cost: { coin: 1 }, defence: 1, do: [{ damage: 2, to: "opponent" }] },
    reads: "Deal 2 damage to the opponent.",
    scenarios: [{
      name: "Without choosing", start: { you: { coin: 1, hand: ["Example"] } },
      moves: ["play Example"], expect: { you: { life: 20 }, opponent: { life: 18 } },
    }],
  }, (t) => t.voice.opponent),
];
