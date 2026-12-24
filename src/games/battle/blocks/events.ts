import { z } from "zod";
import type { Block, Teller, Voice } from "./block.js";
import type { Example } from "./example.js";

type Whose = "you" | "opponent" | "this" | undefined;

/**
 * `say` gets the word where the event sets an ability off ("this dies"), and the condition
 * `{ happened, who }` where it asks about this turn ("this has died this turn"). Without `who`, a
 * card event means this card.
 */
const event = (word: string, text: string, now: string, past: (who: Whose, voice: Voice, not: boolean) => string, example: Example): Block => ({
  group: "event", word, alone: true, text, examples: [example], value: () => z.literal(word),
  say: (node, t, not = false) => (typeof node === "string" ? now : `${past(node.who, t.voice, not)} this turn`),
});

const card = (word: string, text: string, [verb, done]: [verb: string, done: string], example: Example) => event(word, text, `this ${word}`, (who, { your, opponent }, not) =>
  (who === "you" || who === "opponent" ? `${not ? "none" : "one"} of ${who === "you" ? your : `${opponent}'s`} cards has ${done}` : not ? `this didn't ${verb}` : `this has ${done}`), example);

const cardEvents: Block[] = [
  card("enters", "This comes into play", ["enter", "entered"], {
    card: { type: "figure", cost: { coin: 2 }, power: 1, health: 2, abilities: [{ when: "enters", do: [{ gainLife: 2 }] }] },
    reads: "When this enters, gain 2 life.",
    scenarios: [
      {
        name: "Played", start: { you: { coin: 2, hand: ["Example"] } },
        moves: ["play Example"], expect: { you: { life: 22, table: ["Example"] } },
      },
      {
        name: "Another card", start: { you: { coin: 1, hand: ["Scout"], table: ["Example"] } },
        moves: ["play Scout"], expect: { you: { life: 20 } },
      },
    ],
  }),
  event("played", "This is played: it waits to happen, and this happens before it", "this is played",
    (who, { your, opponent }, not) => (who === "you" || who === "opponent" ? `${not ? "none" : "one"} of ${who === "you" ? your : `${opponent}'s`} cards was played` : `this was${not ? "n't" : ""} played`), {
      card: { type: "figure", cost: { coin: 2 }, power: 2, health: 1, abilities: [{ when: "played", do: [{ gainLife: 1 }] }] },
      reads: "When this is played, gain 1 life.",
      cards: { Stop: { type: "order", cost: { coin: 1 }, defence: 1, do: [{ cancel: { target: { zone: "stack" } } }] } },
      scenarios: [
        { name: "Played", start: { you: { coin: 2, hand: ["Example"] } }, moves: ["play Example"], expect: { you: { life: 21, table: ["Example"] } } },
        {
          name: "Even if it is cancelled", start: { you: { coin: 2, hand: ["Example"] }, opponent: { coin: 1, hand: ["Stop"] } },
          moves: ["play Example", "play Stop > P1 Example"], expect: { you: { life: 21, table: 0 } },
        },
      ],
    }),
  card("dies", "This is destroyed or sacrificed", ["die", "died"], {
    card: { type: "figure", cost: { coin: 2 }, power: 2, health: 1, abilities: [{ when: "dies", do: [{ create: "Helper" }] }] },
    reads: "When this dies, create a Helper.",
    scenarios: [
      {
        name: "Attacked and destroyed", start: { turn: 2, you: { table: ["Example"] }, opponent: { table: ["Scout"] } },
        moves: ["attack with Scout > P1 Example"], expect: { you: { table: ["Helper"], discard: ["Example"] } },
      },
      {
        name: "Another card dies", start: { turn: 2, you: { table: ["Example", "Scout"] }, opponent: { table: ["Scout"] } },
        moves: ["attack with Scout > P1 Scout"], expect: { you: { table: ["Example"] } },
      },
    ],
  }),
  card("leaves", "This leaves the table, wherever it goes", ["leave", "left"], {
    card: { type: "figure", cost: { coin: 1 }, power: 1, health: 1, abilities: [{ when: ["enters", "leaves"], do: [{ draw: 1 }] }] },
    reads: "When this enters or leaves, draw a card.",
    cards: {
      Altar: { type: "order", cost: { sacrifice: { choose: { type: "figure" } } }, defence: 1 },
      Homeward: { type: "order", cost: {}, defence: 1, do: [{ move: { target: { type: "figure" } }, to: "hand" }] },
    },
    scenarios: [
      { name: "It enters", start: { you: { coin: 1, hand: ["Example"] } }, moves: ["play Example"], expect: { you: { hand: 1, table: ["Example"] } } },
      {
        name: "It is destroyed", start: { turn: 2, you: { table: ["Example"] }, opponent: { table: ["Scout"] } },
        moves: ["attack with Scout > P1 Example"], expect: { you: { hand: 1, discard: ["Example"] } },
      },
      { name: "It is sacrificed", start: { you: { hand: ["Altar"], table: ["Example"] } }, moves: ["play Altar", "sacrifice Example"], expect: { you: { hand: 1, table: 0 } } },
      { name: "It goes back to your hand", start: { you: { hand: ["Homeward"], table: ["Example"] } }, moves: ["play Homeward > Example"], expect: { you: { hand: 2, table: 0 } } },
    ],
  }),
  card("attacks", "This attacks", ["attack", "attacked"], {
    card: { type: "figure", cost: { coin: 3 }, power: 2, health: 2, abilities: [{ when: "attacks", do: [{ damage: 1, to: "opponent" }] }] },
    reads: "When this attacks, deal 1 damage to the opponent.",
    scenarios: [{
      name: "Even if the attack is held back", start: { you: { table: ["Example"] }, opponent: { hand: ["Shelter"] } },
      moves: ["attack with Example", "defend with Shelter"], expect: { opponent: { life: 19 } },
    }],
  }),
  card("hits", "This card's attack does damage to what it attacked", ["hit", "hit"], {
    card: { type: "figure", cost: { coin: 2 }, power: 2, health: 1, abilities: [{ when: "hits", do: [{ draw: 1 }] }] },
    reads: "When this hits, draw a card.",
    scenarios: [
      {
        name: "A player", start: { you: { table: ["Example"] } },
        moves: ["attack with Example"], expect: { you: { hand: 1 }, opponent: { life: 18 } },
      },
      {
        name: "A figure", start: { you: { table: ["Example"] }, opponent: { table: ["Boulder"] } },
        moves: ["attack with Example > P2 Boulder"], expect: { you: { hand: 1 } },
      },
      {
        name: "Not if the attack is held back", start: { you: { table: ["Example"] }, opponent: { hand: ["Shelter"] } },
        moves: ["attack with Example", "defend with Shelter"], expect: { you: { hand: 0 }, opponent: { life: 20 } },
      },
    ],
  }),
];

export const events: Block[] = [
  ...cardEvents,
  event("emptyDraw", "You should draw a card, but your deck is empty", "you should draw from an empty deck",
    (who, { you, opponent }, not) => `${who === "opponent" ? `${opponent} ${not ? "hasn't" : "has"}` : `${you} ${not ? "haven't" : "have"}`} had to draw from an empty deck`, {
      card: { type: "figure", cost: { coin: 3 }, power: 2, health: 3, abilities: [{ when: "emptyDraw", do: [{ gainLife: 3 }] }] },
      reads: "When you should draw from an empty deck, gain 3 life.",
      rules: { loses: [{ you: { life: { atMost: 0 } } }] }, soThat: "drawing from an empty deck doesn't lose the game",
      scenarios: [
        {
          name: "Your deck is empty", start: { you: { table: ["Example"], deck: [] } },
          moves: ["end turn", "end turn"], expect: { you: { life: 23, hand: 0 } },
        },
        {
          name: "The opponent's is", start: { you: { table: ["Example"] }, opponent: { deck: [] } },
          moves: ["end turn"], expect: { you: { life: 20 }, opponent: { life: 20 } },
        },
      ],
    }),
];

/** Whether it happens to a card, not to a player. */
export const isCardEvent = (word: string): boolean => cardEvents.some((e) => e.word === word);

/** Whether it can happen to a card that is in play already, or to its player. */
export const canStillHappen = (word: string): boolean => word !== "enters" && word !== "played";

/** What the event with this word says. */
export const eventSays = (word: string, t: Teller, node: unknown = word, not = false): string => events.find((e) => e.word === word)!.say(node, t, not);
