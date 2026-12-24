import { z } from "zod";
import type { Block, Teller } from "./block.js";
import { ANY } from "../kinds.js";
import { joined, numeral, said } from "./words.js";

/** Whether a sentence speaks of several cards. `count`: how many the player chooses. */
export const isMany = (pick: any, count: any = 1): boolean => (Array.isArray(pick)
  ? pick.length > 1 || isMany(pick[0], count)
  : typeof pick === "object" && pick !== null && (Object.hasOwn(pick, "each") || ((Object.hasOwn(pick, "choose") || Object.hasOwn(pick, "search") || Object.hasOwn(pick, "random")) && count !== 1)));

/** What sentences call "it" if that is several cards. */
export const THEM = "them";

/** Who is changed, and how: "your other fighters get +1 power", "this costs 2 less". Left out, `to` is this card. */
export function gets(node: { give: any; to?: any; count?: any }, t: Teller): string {
  const { can, cannot, cost, timing, ...others } = node.give, to = node.to ?? "this", cards = t.pick(to, node.count), many = isMany(to, node.count) || cards === THEM, s = many ? "" : "s";
  if (can) return `${t.voice.you} can ${t.changes({ can })} ${cards}`;
  const got = t.changes(others) || (cannot || cost || timing ? "" : "nothing"), not = cannot && `can't ${t.changes({ cannot })}`;
  if (t.may) return joined([got && `give ${cards} ${got}`, not && `make it so that ${got ? (many ? "they" : "it") : cards} ${not}`].filter(Boolean));
  return `${cards === THEM ? "they" : cards} ${joined([got && `get${s} ${got}`, cost && `cost${s} ${t.changes({ cost })}`, timing && `can be played ${t.changes({ timing })}`, not].filter(Boolean))}`;
}

/** The example game with figures that attack together, and defend on the table. */
const BLOCKERS = {
  turn: [{ phase: "start", do: [{ ready: { each: { of: "you" } } }, { draw: 1 }] }, { phase: "main", act: true }, { phase: "fight", combat: true }, { phase: "end" }],
  combat: { attackers: "together", defence: { style: "block", stat: null, from: null, who: { type: "figure", ready: true }, perAttacker: "any" }, damage: { style: "fight" } },
};

export const changes: Block[] = [
  {
    group: "change", word: "a number of the game", own: "numbers", text: "Add this much to the number (less than 0 takes away). A card's number never goes below 0",
    value: () => z.number().int().min(-1000).max(1000),
    examples: [{
      card: {
        type: "order", cost: { coin: 1 }, defence: 3,
        do: [{ give: { power: -2 }, to: { target: { type: "figure" } }, until: "endOfTurn" }],
      },
      reads: "Target figure gets −2 power until end of turn.",
      scenarios: [{
        name: "Never below 0", start: { you: { coin: 1, hand: ["Example"] }, opponent: { table: ["Boulder"] } },
        moves: ["play Example > P2 Boulder"], expect: { cards: { "P2 Boulder": { power: 0, health: 4 } } },
      }],
    }],
    say: (node) => {
      const [[number, by]] = Object.entries(node as Record<string, number>);
      return `${by < 0 ? "" : "+"}${numeral(by)} ${number}`;
    },
  },
  {
    group: "change", word: "keywords", text: "It also has these keywords", value: (w) => z.array(w.schema.keyword),
    examples: [{
      card: {
        type: "order", cost: { coin: 1 }, defence: 2,
        do: [{ give: { keywords: ["tireless"] }, to: { target: { of: "you", type: "figure" } }, until: "endOfTurn" }],
      },
      reads: "Target figure you have gets tireless until end of turn.",
      scenarios: [{
        name: "Two attacks", start: { you: { coin: 1, hand: ["Example"], table: ["Scout"] } },
        moves: ["play Example > Scout", "attack with Scout", "attack with Scout"],
        notLegal: ["attack with Scout"], expect: { opponent: { life: 16 } },
      }],
    }],
    say: (node) => joined(node.keywords),
  },
  {
    group: "change", word: "can", text: "You can do this with it, though the rules don't allow it: play a card of yours from where it is, for its cost and when you could play it from your hand. Only an effect gives this",
    value: () => z.enum(["be played"]),
    examples: [{
      card: {
        type: "order", cost: { coin: 1 }, defence: 1,
        do: [{ move: { top: 1, of: "deck" }, to: "exile" }, { give: { can: "be played" }, to: "it", until: "endOfTurn" }],
      },
      reads: "Put the top card of your deck into exile. You can play it until end of turn.",
      scenarios: [
        {
          name: "For its cost", start: { you: { coin: 2, hand: ["Example"], deck: ["Scout", "Scout", "Scout"] } },
          moves: ["play Example", "play Scout [from exile]"], expect: { you: { coin: 0, exile: 0, table: ["Scout"] } },
        },
        { name: "Without a coin left", start: { you: { coin: 1, hand: ["Example"], deck: ["Scout"] } }, moves: ["play Example"], notLegal: ["play Scout [from exile]"], expect: { you: { exile: ["Scout"] } } },
        {
          name: "Not in your next turn", start: { you: { coin: 2, hand: ["Example"], deck: ["Scout", "Scout", "Scout"] } },
          moves: ["play Example", "end turn", "end turn"], legal: ["play Scout"], notLegal: ["play Scout [from exile]"], expect: { you: { exile: ["Scout"] } },
        },
      ],
    }],
    say: () => "play",
  },
  {
    group: "change", word: "cannot", text: "What nothing can do to it: `\"be defended\"` by cards like those after `by`. It counts as the defending cards are chosen",
    value: (w) => z.strictObject({ "be defended": z.strictObject({ by: w.schema.filter.describe("The cards that can't defend against it"), note: z.string().optional() }) }),
    examples: [{
      card: { type: "figure", cost: { coin: 2 }, power: 2, health: 2, abilities: [{ always: true, give: { cannot: { "be defended": { by: { power: { atMost: 1 } } } } } }] },
      reads: "This can't be defended by cards with 1 or less power.",
      rules: BLOCKERS, soThat: "figures attack together, and others on the table can defend",
      scenarios: [
        {
          name: "Of two, only the stronger one", start: { phase: "fight", you: { table: ["Example"] }, opponent: { table: ["Scout", "Boulder"] } },
          moves: ["attack with Example"], legal: ["block with Scout > P1 Example", "done"], notLegal: ["block with Boulder > P1 Example"], expect: { opponent: { life: 18 } },
        },
        {
          name: "Others can be defended", start: { phase: "fight", you: { table: ["Example", "Scout"] }, opponent: { table: ["Boulder"] } },
          moves: ["attack with Example", "attack with Scout"], legal: ["block with Boulder > P1 Scout", "done"], notLegal: ["block with Boulder > P1 Example"],
        },
      ],
    }],
    say: (node, t) => `be defended by ${t.filter(node.cannot["be defended"].by, true)}`,
  },
  {
    group: "change", word: "cost", text: "It costs this much more to play (less than 0: less, but never below 0). Only a card's own ability gives this, to the card itself: it works where the card can be played from",
    value: (w) => w.schema.costChange,
    examples: [{
      card: {
        type: "figure", cost: { coin: 3 }, power: 2, health: 2,
        abilities: [{ while: { count: { of: "you", type: "figure" }, atLeast: 2 }, give: { cost: { coin: -2 } } }],
      },
      reads: "While you have 2 or more figures, this costs 2 less.",
      scenarios: [
        { name: "Two figures", start: { you: { coin: 2, hand: ["Example"], table: ["Scout", "Boulder"] } }, moves: ["play Example"], expect: { you: { coin: 1 } } },
        { name: "One", start: { you: { coin: 2, hand: ["Example"], table: ["Scout"] } }, moves: [], notLegal: ["play Example"] },
      ],
    }, {
      card: { type: "figure", cost: { coin: 1, gem: 1 }, power: 2, health: 2, abilities: [{ while: { you: { life: { atMost: 5 } } }, give: { cost: { coin: -2 } } }] },
      reads: "While you have 5 or less life, this costs 2 coin less.",
      rules: { resources: { kinds: ["coin", "gem"], income: { gem: { first: 1 } } } }, soThat: "there is a second resource",
      scenarios: [
        { name: "Never below 0", start: { you: { life: 5, coin: 2, gem: 1, hand: ["Example"] } }, moves: ["play Example"], expect: { you: { coin: 2, gem: 0 } } },
        { name: "The other resource is still needed", start: { you: { life: 5, coin: 2, hand: ["Example"] } }, moves: [], notLegal: ["play Example"] },
      ],
    }],
    say: (node, t) => joined(said(node.cost).map((kind, _, all) => {
      const n = node.cost[kind];
      return `${Math.abs(n)}${t.rules.resources.kinds.length > 1 && (kind !== ANY || all.length > 1) ? ` ${kind}` : ""} ${n < 0 ? "less" : "more"}`;
    })) || "the same",
  },
  {
    group: "change", word: "timing", text: "When it can be played, instead of what its type says. Only a card's own ability gives this, to the card itself: it works where the card can be played from",
    value: () => z.enum(["anytime"]),
    examples: [{
      card: { type: "figure", cost: { coin: 1 }, power: 1, health: 3, abilities: [{ always: true, give: { timing: "anytime" } }] },
      reads: "This can be played at any time.",
      scenarios: [
        {
          name: "As an answer to an attack", start: { turn: 2, you: { coin: 1, hand: ["Example", "Scout"] }, opponent: { table: ["Scout"] } },
          moves: ["attack with Scout"], legal: ["play Example", "pass"], notLegal: ["play Scout"],
        },
        {
          name: "It comes into play before the attack goes on", start: { turn: 2, you: { coin: 1, hand: ["Example"] }, opponent: { table: ["Scout"] } },
          moves: ["attack with Scout", "play Example"], expect: { you: { life: 18, table: ["Example"] } },
        },
      ],
    }],
    say: () => "at any time",
  },
];
