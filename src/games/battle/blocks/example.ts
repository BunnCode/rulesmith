import { mergePatch } from "../../../core/patch.js";
import { checkBattle, issueText } from "../check.js";
import { createBattle, type BattleGame } from "../engine.js";
import type { Scenario } from "../format.js";

/** The small game in which the examples of all blocks are played: with words of its own, so that they show what belongs to the format. */

export interface Example {
  /** The card that shows the block. It is called "Example". */
  card: object;
  /** What the sentence of the card says, at least. */
  reads: string;
  scenarios: Scenario[];
  /** More cards that the example needs. */
  cards?: Record<string, object>;
  /** What is different in the rules: a merge patch for `EXAMPLE_RULES`. */
  rules?: object;
  /** What that is for: "this example changes the rules, so that …". */
  soThat?: string;
}

export const EXAMPLE_RULES: object = {
  format: 1,
  name: "Example Game",
  players: { life: 20 },
  resources: { kinds: ["coin"], income: { coin: { first: 1, growsBy: 1, max: 8 } }, emptyAt: "yourTurnStarts" },
  types: {
    figure: { play: "main", goesTo: "table", stats: ["power", "health"] },
    order: { play: "anytime", goesTo: "discard", stats: ["defence"] },
  },
  zones: { exile: { label: "Exile", seenBy: "everyone" } },
  setup: { openingHand: 5, mulligan: "redraw once", secondPlayerExtraCards: 1 },
  turn: [
    { phase: "start", do: [{ ready: { each: { of: "you" } } }, { draw: 1 }] },
    { phase: "main", act: true, combat: "any time" },
    { phase: "end" },
  ],
  responses: true,
  combat: {
    attackers: "one at a time",
    who: { type: "figure", ready: true, here: "since your turn began" },
    tapToAttack: true,
    canAttack: ["opponent", { type: "figure" }],
    defence: { style: "add up", stat: "defence", from: ["hand"] },
    damage: { style: "difference", power: "power" },
  },
  keywords: {
    tireless: { when: "attacks", limit: "firstEachTurn", do: [{ ready: "this" }] },
    extra: { takes: "cost", alsoPay: "$cost", optional: true },
    swap: {
      takes: "cost", from: "hand", timing: "anytime",
      pay: ["$cost", { return: { choose: { of: "you", type: "figure", attacking: true, defended: false } } }],
      do: [{ move: "this", to: "table", tapped: true, attacking: "same" }],
    },
  },
  gameRules: [{ asSoonAs: { each: { type: "figure", damage: { atLeast: "health" } } }, do: [{ destroy: "it" }] }],
  loses: [{ you: { life: { atMost: 0 } } }, { happened: "emptyDraw", who: "you" }],
  maxTurns: 50,
  cards: {
    Scout: { type: "figure", cost: { coin: 1 }, power: 2, health: 1 },
    Boulder: { type: "figure", cost: { coin: 2 }, power: 1, health: 4 },
    Helper: { type: "figure", power: 1, health: 1, token: true },
    Shelter: { type: "order", cost: { coin: 1 }, defence: 2, do: [{ gainLife: 1 }] },
  },
  decks: {
    "First Deck": { cards: { Scout: 10, Boulder: 10, Shelter: 10 } },
    "Second Deck": { cards: { Scout: 10, Boulder: 10, Shelter: 10 } },
  },
  seats: ["First Deck", "Second Deck"],
};

/** The game with an example's cards in it, but not in the decks. Throws all problems. */
export function exampleGame({ card, cards, rules = {} }: Example): BattleGame {
  const { battle, problems } = checkBattle(mergePatch(mergePatch(EXAMPLE_RULES, rules), { cards: { ...cards, Example: card } }));
  if (!battle) throw new Error(problems.map(issueText).join("\n"));
  return createBattle(battle);
}
