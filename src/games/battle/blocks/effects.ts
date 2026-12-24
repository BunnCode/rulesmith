import { z } from "zod";
import { queueLook } from "../choices.js";
import { joinAttack } from "../combat.js";
import { HAND, type Battle, type Filter } from "../compile.js";
import type { Words } from "../format.js";
import { mayDo } from "../offers.js";
import { canPay, pay } from "../pay.js";
import { change, enter, EVERYONE, frame, hurt, newCard, playerRef, queueDraws, type BState, type Frame, type Ref } from "../state.js";
import { holds, matches } from "../values.js";
import { playedFrom } from "../ways.js";
import { isAnywhere, isInPlay, seenByAll, zoneOf } from "../zones.js";
import type { Block, Run, Teller, Voice } from "./block.js";
import { gets, isMany, THEM } from "./changes.js";
import { pays } from "./costs.js";
import { topCards } from "./picks.js";
import { joined, said, spaced } from "./words.js";

/** Whether this is a draw of the first player that the rules leave out in the first turn. If the other player does it, they draw. */
const drawsNone = (node: any, f: Frame, s: BState): boolean => !!node.noDraw && f.you === s.active;

/** The cards in play among those that this field means: the others can't be dealt with. */
const cardsAt = (r: Run, field: string): Ref[] => r.at(field).filter((ref) => ref >= 0 && isInPlay(r.s, ref));

/** Beside every field with picks. */
const count = (w: Words) => ({ count: w.schema.count.optional().describe("How many cards to `choose`; if left out, one. `{ \"upTo\": 2 }` lets the player stop earlier") });

const cardsAnywhere = (r: Run, field: string): Ref[] => r.at(field).filter((ref) => ref >= 0 && isAnywhere(r.s, ref));

/** "return target figure to its owner's hand", "put the top card of your deck into exile". */
function moves({ move: pick, to, count: n, tapped, attacking }: any, t: Teller): string {
  const { top, target, each, choose, random } = pick, search = typeof pick === "object" && Object.hasOwn(pick, "search"), returns = to === "hand" && top === undefined;
  const { your } = t.voice, yours = top !== undefined || [target, each, choose, random].some((filter) => filter?.of === "you");
  if (search) {
    const many = isMany(pick, n), how = tapped || attacking ? `, ${joined([...(tapped ? ["tapped"] : []), ...(attacking ? ["attacking"] : [])])},` : "";
    return `${t.does("search")} ${your} deck for ${t.pick(pick, n).replace(/ from \S+ deck$/, "")}, put ${many ? THEM : "it"} ${to === "table" ? "onto the" : to === "hand" || to === "discard" ? `into ${your}` : "into"} ${t.zone(to)}${how} and shuffle`;
  }
  const whose = to !== "hand" && to !== "discard" ? "" : yours ? `${your} ` : isMany(pick, n) || t.pick(pick, n) === THEM ? "their owners' " : "its owner's ";
  if (to === "table") return `${t.does("put")} ${t.pick(pick, n)} onto the ${t.zone(to)}${tapped || attacking ? `, ${joined([...(tapped ? ["tapped"] : []), ...(attacking ? ["attacking"] : [])])}` : ""}`;
  return `${t.does(returns ? "return" : "put")} ${t.pick(pick, n)} ${returns ? "to" : "into"} ${whose}${t.zone(to)}`;
}

/** Whether this card can come onto the table: it isn't in play, and played it would go there. */
const canArrive = (b: Battle, s: BState, ref: Ref): boolean => isAnywhere(s, ref) && !isInPlay(s, ref) && b.cards[s.cards[ref]!.def].goesTo === "table";

/** How many other cards like this were played this turn before the one that this frame is about. */
function playedBefore(b: Battle, s: BState, f: Frame, filter: Filter): number {
  const played = s.happened.flatMap(({ event, who }) => (event === "played" ? [who] : [])), at = played.indexOf(f.self);
  return (at < 0 ? played : played.slice(0, at)).filter((ref) => s.cards[ref] && matches(b, s, ref, filter, f)).length;
}

/** Whoever has the card, and another player who is asked. */
export const YOU: Voice = { you: "you", them: "you", your: "your", yours: "yours", opponent: "the opponent" };
const THEY: Voice = { you: "they", them: "them", your: "their", yours: "theirs", opponent: "their opponent" };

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
    }, {
      card: {
        type: "order", cost: { coin: 2 }, defence: 1,
        do: [{ damage: { if: { count: { of: "you", type: "figure" }, atLeast: 2 }, then: 4, else: 2 }, to: { target: "any" } }],
      },
      reads: "Deal damage to any target: 4 if you have 2 or more figures, otherwise 2.",
      scenarios: [
        { name: "Two figures", start: { you: { coin: 2, hand: ["Example"], table: ["Scout", "Boulder"] } }, moves: ["play Example > P2"], expect: { opponent: { life: 16 } } },
        { name: "One", start: { you: { coin: 2, hand: ["Example"], table: ["Scout"] } }, moves: ["play Example > P2"], expect: { opponent: { life: 18 } } },
      ],
    }],
    say: (node, t) => `${spaced(t.does("deal"), t.amount(node.damage), "damage to", t.pick(node.to, node.count))}${t.each(node.damage)}`,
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
    say: (node, t) => `${spaced(t.does("gain"), t.amount(node.gainLife), "life")}${t.each(node.gainLife)}`,
    compile: (node, c) => ({ gainLife: c.amount(node.gainLife) }),
    run: (r) => {
      const n = r.num("gainLife");
      r.s.sides[r.f.you].life += n;
      r.done([playerRef(r.f.you)], n > 0);
    },
  },
  {
    group: "effect", word: "gain", deals: "you", text: "Gain this much of a resource, or of several", value: (w) => w.schema.gain,
    examples: [{
      card: { type: "order", cost: { coin: 1 }, defence: 1, do: [{ gain: { coin: 3 } }] },
      reads: "Gain 3 coin.",
      scenarios: [{
        name: "To pay for other cards", start: { you: { coin: 1, hand: ["Example", "Boulder"] } },
        moves: ["play Example", "play Boulder"], expect: { you: { coin: 1, table: ["Boulder"] } },
      }],
    }],
    say: (node, t) => `${t.does("gain")} ${joined(said(node.gain).map((kind) => `${node.gain[kind]} ${kind}`)) || "nothing"}`,
    run: (r) => {
      const { s, f, node } = r, side = s.sides[f.you], got = Object.entries<number>(node.gain);
      side.resources = { ...side.resources };
      for (const [kind, n] of got) side.resources[kind] += n;
      r.done([playerRef(f.you)], got.some(([, n]) => n > 0));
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
      const n = drawsNone(r.node, r.f, r.s) ? 0 : r.num("draw");
      queueDraws(r.s, r.f.you, n, true);
      r.done(n);
    },
    can: (node, f, s) => !drawsNone(node, f, s),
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
      for (const ref of refs) enter(r.b, r.s, ref);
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
    text: "Put cards into another zone of their owner. What happened to a card in play is over then, and a token is gone. Onto the `table` go only cards that belong there; each comes into play, unless it is there already",
    arrives: (node) => node.to === "table",
    value: (w) => w.schema.pick,
    fields: (w) => ({ to: w.schema.place.describe("The zone: `\"hand\"`, `\"table\"`, `\"discard\"` or one of the game's own `zones`"), ...count(w),
      tapped: z.literal(true).optional().describe("Onto the table: tapped"),
      attacking: z.enum(["same"]).optional().describe("Onto the table: it attacks what the card attacked that was returned to pay for this, and nothing has defended against it"),
    }),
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
    compile: (node, c) => ({ move: c.pick(node.move, { count: node.count, open: c.isOpen(node.to) }), to: node.to, tapped: node.tapped, attacking: node.attacking }),
    reaches: ({ to }, ref, _f, s, b) => (to === "table" ? canArrive(b, s, ref) : isAnywhere(s, ref)),
    run: (r) => {
      const { to, tapped, attacking } = r.node, { b, s, f } = r, there = cardsAnywhere(r, "move"), cards = to === "table" ? there.filter((ref) => canArrive(b, s, ref)) : there;
      const now = r.move(cards, to);
      r.done(cards, cards.length > 0, now);
      if (to !== "table") return;
      const arrived = now.filter((ref) => ref !== null);
      for (const ref of arrived) {
        if (tapped) change(s, ref, { ready: false });
        if (attacking && f.attacked !== null) joinAttack(s, ref, f.attacked);
      }
      for (const ref of arrived) r.emit("enters", ref);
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
    say: (node, t) => `${t.does("discard")} ${node.discard === "all" ? `${t.voice.your} hand` : `${t.amount(node.discard, "card")}${t.each(node.discard)}`}`,
    compile: (node, c) => ({ discard: c.pick(HAND, { how: "discard", count: node.discard }) }),
    run: (r) => {
      const cards = r.at("discard");
      r.done(cards, cards.length > 0, r.move(cards, "discard"));
    },
  },
  {
    group: "effect", word: "look", deals: "nothing",
    text: "Look at this many cards on top of your deck, without showing them. First choose those that go to the bottom, each under the one before, or to the discard pile, then the order of the others",
    value: (w) => w.schema.amount,
    fields: () => ({
      of: z.enum(["deck"]).describe("Where they are"),
      put: z.enum(["any to the bottom", "any to the discard"]).describe("What you may do with them; the rest goes back on top in any order"),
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
          name: "Both to the bottom, in the order in which you choose them", start: { you: { coin: 1, hand: ["Example"], deck: ["Scout", "Boulder", "Shelter"] } },
          moves: ["play Example", "P1 finds Scout on top", "P1 finds Boulder on top", "choose Boulder", "choose Scout", ...["Shelter", "Boulder", "Scout"].flatMap((card) => ["end turn", "end turn", `P1 draws ${card}`])],
          expect: { you: { hand: ["Shelter", "Boulder", "Scout"], deck: 0 } },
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
    }, {
      card: { type: "order", cost: { coin: 1 }, defence: 1, do: [{ look: 2, of: "deck", put: "any to the discard" }] },
      reads: "Look at the top 2 cards of your deck; put any of them into your discard pile and the rest back on top in any order.",
      scenarios: [
        {
          name: "One goes, one stays on top", start: { you: { coin: 1, hand: ["Example"], deck: ["Scout", "Boulder"] } },
          moves: ["play Example", "P1 finds Scout on top", "P1 finds Boulder on top", "choose Scout", "done", "end turn", "end turn", "P1 draws Boulder"],
          expect: { you: { hand: ["Boulder"], deck: 0, discard: ["Example", "Scout"] } },
        },
        {
          name: "Both go", start: { you: { coin: 1, hand: ["Example"], deck: ["Scout", "Boulder"] } },
          moves: ["play Example", "P1 finds Scout on top", "P1 finds Boulder on top", "choose Boulder", "choose Scout"],
          expect: { you: { deck: 0, discard: ["Example", "Scout", "Boulder"] } },
        },
      ],
    }],
    say: (node, t) => {
      const cards = topCards(node.look, t), where = node.put === "any to the discard" ? `into ${t.voice.your} ${t.zone("discard")}` : "at the bottom";
      return `${t.does("look")} at ${cards}; ${node.look === 1 ? `${t.voice.you} may put it ${where}` : `put any of them ${where} and the rest back on top in any order`}`;
    },
    compile: (node, c) => ({ look: c.amount(node.look), discards: node.put === "any to the discard" }),
    run: (r) => r.done(queueLook(r.s, r.f.you, r.num("look"), r.node.discards)),
  },
  {
    group: "effect", word: "give", deals: { field: "to" }, text: "Change cards: numbers to add, `keywords`, `cannot`, or several of these, for cards in play. Or `can` alone, for cards of yours that are neither in play nor in your hand",
    value: (w) => w.schema.changes,
    fields: (w) => ({
      to: w.schema.pick.describe("Which cards"),
      ...count(w),
      until: z.enum(["endOfTurn", "endOfYourNextTurn"]).optional().describe("When it is over: with this turn, or with the next one of the player whose effect it is. If left out, when the card goes to another zone"),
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
    }, {
      card: { type: "order", cost: { coin: 1 }, defence: 1, do: [{ give: { power: 2 }, to: { target: { type: "figure" } }, until: "endOfYourNextTurn" }] },
      reads: "Target figure gets +2 power until the end of your next turn.",
      scenarios: [
        {
          name: "Still in your next turn", start: { you: { coin: 1, hand: ["Example"], table: ["Scout"] } },
          moves: ["play Example > Scout", "end turn", "end turn", "attack with Scout"], expect: { opponent: { life: 16 } },
        },
        {
          name: "Not any more after it", start: { you: { coin: 1, hand: ["Example"], table: ["Scout"] } },
          moves: ["play Example > Scout", "end turn", "end turn", "end turn"], expect: { cards: { Scout: { power: 2 } } },
        },
        {
          name: "Played in the opponent's turn, it ends with the turn after that", start: { turn: 2, you: { coin: 1, hand: ["Example"], table: ["Scout"] }, opponent: { table: ["Scout"] } },
          moves: ["attack with Scout > P1 Scout", "play Example > Scout", "end turn", "end turn"], expect: { you: { table: 0 } },
        },
      ],
    }],
    say: (node, t) => `${gets(node, t)}${node.until ? ` until ${node.until === "endOfTurn" ? "end of turn" : `the end of ${t.voice.your} next turn`}` : ""}`,
    sentence: (node) => !!node.give.can,
    compile: (node, c) => ({ change: c.change(node.give), until: node.until, to: c.pick(node.to, { count: node.count }) }),
    reaches: canGet,
    run: (r) => {
      const { b, s, f, node } = r, { change: place, until } = node, cards = r.at("to").filter((ref) => ref >= 0 && canGet(node, ref, f, s, b));
      for (const ref of cards) change(s, ref, { given: [...s.cards[ref]!.given, { change: place, ...(until && { until: until === "endOfTurn" ? s.turn : s.turn + (f.you === s.active ? 2 : 1) }) }] });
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
    reaches: (_, ref, __, s) => isInPlay(s, ref) && !s.cards[ref]!.ready,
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
    reaches: (_, ref, __, s) => isInPlay(s, ref) && s.cards[ref]!.ready,
  },
  {
    group: "effect", word: "removeCounters", deals: { field: "from" }, text: "Take what has gathered on cards off them. The damage on a card counts like that", value: () => z.enum(["damage"]),
    fields: (w) => ({
      count: z.enum(["all"]).describe("How much of it"),
      from: w.schema.pick.describe("Which cards"),
    }),
    examples: [{
      card: { type: "order", cost: { coin: 1 }, defence: 1, do: [{ removeCounters: "damage", count: "all", from: { each: { type: "figure" } } }] },
      reads: "Remove all damage from each figure.",
      scenarios: [{
        name: "On both sides", start: { you: { coin: 1, hand: ["Example"], table: [{ card: "Boulder", damage: 3 }] }, opponent: { table: [{ card: "Boulder", damage: 1 }] } },
        moves: ["play Example"], expect: { cards: { Boulder: { damage: 0 }, "P2 Boulder": { damage: 0 } } },
      }],
    }],
    say: (node, t) => `${t.does("remove")} all damage from ${joined([node.from].flat().map((pick) => (pick.each ? `each ${t.filter(pick.each)}` : t.pick(pick))))}`,
    compile: (node, c) => ({ from: c.pick(node.from) }),
    run: (r) => {
      const cards = cardsAt(r, "from"), hurtOnes = cards.filter((ref) => r.s.cards[ref]!.damage > 0);
      for (const ref of hurtOnes) change(r.s, ref, { damage: 0 });
      r.done(cards, hurtOnes.length > 0);
    },
    reaches: (_, ref, __, s) => isInPlay(s, ref) && s.cards[ref]!.damage > 0,
  },
  {
    group: "effect", word: "may", deals: "inside",
    text: "The player may do this: they are asked `yes` or `no`, or if the first effect chooses a card, for a card or `no`. If it can't be done or paid, nobody is asked, and it counts as `no`. What happens inside doesn't change what `it` means afterwards",
    value: (w) => w.schema.effects,
    fields: (w) => ({
      who: z.strictObject({ controllerOf: w.schema.onePick }).optional()
        .describe("Who may, if it isn't you: `{ \"controllerOf\": … }` with a card or a player is that card's player, or that player. Then `it` is that card, and inside `may` and `then`, \"you\" is that player"),
      then: w.schema.effects.optional().describe("What happens next if they do it"),
      else: w.schema.effects.optional().describe("What happens instead if they don't"),
    }),
    examples: [{
      card: { type: "order", cost: { coin: 1 }, defence: 1, do: [{ may: [{ draw: 1 }], then: [{ discard: 1 }] }] },
      reads: "You may draw a card. If you do, discard a card.",
      scenarios: [
        {
          name: "Yes", start: { you: { coin: 1, hand: ["Example", "Scout"], deck: ["Boulder"] } },
          moves: ["play Example", "yes", "discard Scout"], expect: { you: { hand: ["Boulder"], discard: ["Scout", "Example"] } },
        },
        {
          name: "No to both", start: { you: { coin: 1, hand: ["Example", "Scout"], deck: ["Boulder"] } },
          moves: ["play Example", "no"], legal: ["end turn"], expect: { you: { hand: ["Scout"], deck: 1 } },
        },
      ],
    }, {
      card: { type: "order", cost: { coin: 1 }, defence: 1, do: [{ may: [{ discard: 1 }], then: [{ draw: 2 }] }] },
      reads: "You may discard a card. If you do, draw 2 cards.",
      scenarios: [
        {
          name: "The card is the answer", start: { you: { coin: 1, hand: ["Example", "Scout"], deck: ["Boulder", "Shelter"] } },
          moves: ["play Example"], legal: ["discard Scout", "no"], notLegal: ["yes", "done"],
        },
        {
          name: "One card for two", start: { you: { coin: 1, hand: ["Example", "Scout"], deck: ["Boulder", "Shelter"] } },
          moves: ["play Example", "discard Scout"], expect: { you: { hand: ["Boulder", "Shelter"] } },
        },
        {
          name: "Without a card nobody is asked", start: { you: { coin: 1, hand: ["Example"], deck: ["Boulder", "Shelter"] } },
          moves: ["play Example"], legal: ["end turn"], expect: { you: { hand: 0 } },
        },
      ],
    }],
    say: (node, t) => {
      const { who, may } = node, about = who?.controllerOf, voice = about === undefined ? t.voice : about === "you" ? YOU : THEY;
      const asked = about === undefined ? t.voice.you : about === "it" ? "its player" : about === "you" || about === "opponent" ? t.pick(about) : `the player of ${t.pick(about)}`;
      const plain = may.length > 0 && !may.some((effect: any) => ["may", "if"].some((word) => Object.hasOwn(effect, word)) || effect.give?.can);
      return [
        `${asked} may ${plain ? t.inner(may, { voice, may: true }) : `do this: ${t.inner(may, { voice })}`}`,
        ...(node.then ? [`If ${voice.you} do, ${t.inner(node.then, { voice })}`] : []),
        ...(node.else ? [`If ${voice.you} don't, ${t.inner(node.else)}`] : []),
      ].join(". ");
    },
    sentence: () => true,
    compile: (node, c) => {
      const may = c.effects(node.may), then = c.effects(node.then ?? []);
      return { who: node.who && c.pick(node.who.controllerOf), offer: { may: may.length ? [...may, ...then] : [], else: c.effects(node.else ?? []), written: node } };
    },
    run: mayDo,
  },
  {
    group: "effect", word: "pay", deals: "same", text: "Pay this. It stands first in a `may`, so that the player can refuse",
    value: (w) => w.schema.cost,
    examples: [{
      card: {
        type: "order", cost: { coin: 1 }, defence: 1,
        do: [{ may: [{ pay: { coin: 2 } }], who: { controllerOf: { target: { zone: "stack" } } }, else: [{ cancel: "it" }] }],
      },
      reads: "The player of target card being played may pay 2. If they don't, cancel it.",
      scenarios: [
        {
          name: "Paid, so it happens", start: { you: { coin: 3, hand: ["Shelter"] }, opponent: { coin: 1, hand: ["Example"] } },
          moves: ["play Shelter", "play Example > P1 Shelter", "yes"], expect: { you: { coin: 0, life: 21 } },
        },
        {
          name: "Not paid", start: { you: { coin: 3, hand: ["Shelter"] }, opponent: { coin: 1, hand: ["Example"] } },
          moves: ["play Shelter", "play Example > P1 Shelter", "no"], expect: { you: { coin: 2, life: 20, discard: ["Shelter"] } },
        },
        {
          name: "Who can't pay isn't asked", start: { you: { coin: 2, hand: ["Shelter"] }, opponent: { coin: 1, hand: ["Example"] } },
          moves: ["play Shelter", "play Example > P1 Shelter"], legal: ["end turn"], expect: { you: { coin: 1, life: 20, discard: ["Shelter"] } },
        },
      ],
    }],
    say: (node, t) => pays(node.pay, t),
    compile: (node, c) => ({ pay: c.cost(node.pay) }),
    run: (r) => {
      pay(r, r.node.pay);
      r.done(r.f.it, true);
    },
    can: (node, f, s, b) => canPay(b, s, f.you, node.pay, f),
  },
  {
    group: "effect", word: "if", deals: "inside", text: "If this is true as the effect happens, do that", value: (w) => w.schema.condition,
    fields: (w) => ({
      then: w.schema.effects.describe("What happens then"),
      else: w.schema.effects.optional().describe("What happens otherwise"),
    }),
    examples: [{
      card: { type: "order", cost: { coin: 1 }, defence: 1, do: [{ if: { count: { of: "you", type: "figure" }, atLeast: 2 }, then: [{ draw: 1 }] }] },
      reads: "If you have 2 or more figures, draw a card.",
      cards: { Blast: { type: "order", cost: { coin: 1 }, defence: 1, do: [{ destroy: { target: { type: "figure" } } }] } },
      scenarios: [
        { name: "Two", start: { you: { coin: 1, hand: ["Example"], table: ["Scout", "Boulder"] } }, moves: ["play Example"], expect: { you: { hand: 1 } } },
        { name: "One", start: { you: { coin: 1, hand: ["Example"], table: ["Scout"] } }, moves: ["play Example"], expect: { you: { hand: 0 } } },
        {
          name: "Counted when it happens, not when it is played",
          start: { you: { coin: 1, hand: ["Example"], table: ["Scout", "Boulder"] }, opponent: { coin: 1, hand: ["Blast"] } },
          moves: ["play Example", "play Blast > P1 Scout"], expect: { you: { hand: 0, table: ["Boulder"] } },
        },
      ],
    }],
    say: (node, t) => `if ${t.condition(node.if)}, ${t.inner(node.then)}${node.else ? `. Otherwise, ${t.inner(node.else)}` : ""}`,
    sentence: () => true,
    compile: (node, c) => ({ if: c.condition(node.if), then: c.effects(node.then), else: c.effects(node.else ?? []) }),
    run: (r) => {
      const { node, f, s, b } = r;
      r.next(holds(node.if, f, s, b) ? node.then : node.else);
      r.done(f.it, false);
    },
  },
  {
    group: "effect", word: "chooseOne", deals: "inside",
    text: "The player chooses one of these by its name as the effect happens, and only that happens. A `target` within is chosen beforehand, whichever of them it is for",
    value: (w) => z.record(z.string(), w.schema.effects).superRefine((v, ctx) => {
      if (Object.keys(v).length < 2) ctx.addIssue({ code: "custom", message: "needs two or more to choose from, each a name and its list of effects" });
    }),
    examples: [{
      card: { type: "order", cost: { coin: 1 }, defence: 1, do: [{ chooseOne: { life: [{ gainLife: 3 }], cards: [{ draw: 1 }] } }] },
      reads: "Choose one: life (gain 3 life) or cards (draw a card).",
      scenarios: [
        { name: "Life", start: { you: { coin: 1, hand: ["Example"] } }, moves: ["play Example", "choose life"], expect: { you: { life: 23, hand: 0 } } },
        { name: "Cards", start: { you: { coin: 1, hand: ["Example"] } }, moves: ["play Example"], legal: ["choose life", "choose cards"], notLegal: ["done", "no"] },
      ],
    }],
    say: (node, t) => `${t.does("choose")} one: ${joined(Object.entries<any[]>(node.chooseOne).filter(([name]) => name !== "note").map(([name, list]) => `${name} (${t.effects(list)})`), "or")}`,
    sentence: () => true,
    compile: (node, c) => ({ options: Object.entries<any[]>(node.chooseOne).map(([name, list]) => ({ name, effects: c.effects(list) })) }),
    run: (r) => {
      r.s.queue.unshift({ t: "option", f: { ...r.f, got: [] }, options: r.node.options });
      r.done(r.f.it, false);
    },
  },
  {
    group: "effect", word: "atNext", deals: "inside",
    text: "Put this off until this phase starts next. Then it is an ability that players can answer, though its card may be gone. `it` means the same cards as now, without those that have left their zone by then; `this` is its card, wherever that is then",
    value: (w) => w.schema.phase,
    fields: (w) => ({ do: w.schema.effects.describe("What happens then, in order") }),
    examples: [{
      card: { type: "order", cost: { coin: 1 }, defence: 1, do: [{ create: "Helper" }, { atNext: "end", do: [{ destroy: "it" }] }] },
      reads: "Create a Helper. As the next phase \"end\" starts, destroy it.",
      scenarios: [
        { name: "Not yet", start: { you: { coin: 1, hand: ["Example"] } }, moves: ["play Example"], expect: { you: { table: ["Helper"] } } },
        { name: "At the end of the turn", start: { you: { coin: 1, hand: ["Example"], table: ["Helper"] } }, moves: ["play Example", "end turn"], expect: { you: { table: ["Helper"] } } },
      ],
    }, {
      card: {
        type: "order", cost: { coin: 1 }, defence: 1,
        do: [{ move: { top: 2, of: "deck" }, to: "exile" }, { give: { can: "be played" }, to: "it", until: "endOfTurn" }, { atNext: "end", do: [{ move: "it", to: "discard" }, { create: "Helper", count: { count: "it" } }] }],
      },
      reads: "Put the top 2 cards of your deck into exile. You can play them until end of turn. As the next phase \"end\" starts, put them into their owners' discard pile, then create a Helper for each of them.",
      scenarios: [
        {
          name: "One was played, one is left", start: { you: { coin: 2, hand: ["Example"], deck: ["Scout", "Boulder", "Shelter"] } },
          moves: ["play Example", "P1 finds Scout on top", "P1 finds Boulder on top", "play Scout [from exile]", "end turn"],
          expect: { you: { table: ["Scout", "Helper"], discard: ["Example", "Boulder"], exile: 0 } },
        },
        {
          name: "Only those cards", start: { you: { coin: 1, hand: ["Example"], deck: ["Scout", "Boulder", "Shelter"], exile: ["Shelter"] } },
          moves: ["play Example", "P1 finds Scout on top", "P1 finds Boulder on top", "end turn"], expect: { you: { table: ["Helper", "Helper"], exile: ["Shelter"] } },
        },
      ],
    }],
    say: (node, t) => `as the next phase "${node.atNext}" starts, ${t.effects(node.do)}`,
    sentence: () => true,
    compile: (node, c) => ({ phase: c.phase(node.atNext), script: c.script(node.do) }),
    run: (r) => {
      const { b, s, f, node: { phase, script } } = r, inSight = seenByAll(b.zones), seen = (ref: Ref) => ref < 0 || inSight.includes(zoneOf(s, ref) ?? "");
      s.later = [...s.later, { phase, script, f: { ...f, it: f.it.filter(seen), that: f.that !== null && seen(f.that) ? f.that : null, targets: [], got: [] } }];
      r.done(f.it, true);
    },
  },
  {
    group: "effect", word: "cancel", deals: { field: "cancel", on: "stack", gone: "cancelled" },
    text: "Put a card that is being played into its owner's discard pile before it happens. The ability of a card can't be cancelled", value: (w) => w.schema.pick,
    fields: count,
    examples: [{
      card: { type: "order", cost: { coin: 1 }, defence: 1, do: [{ cancel: { target: { zone: "stack", type: "order" } } }] },
      reads: "Cancel target order being played.",
      cards: { Healer: { type: "figure", cost: { coin: 1 }, power: 1, health: 1, abilities: [{ pay: { tap: "this" }, do: [{ gainLife: 1 }] }] } },
      scenarios: [
        {
          name: "It never happens", start: { you: { coin: 1, hand: ["Shelter"] }, opponent: { coin: 1, hand: ["Example"] } },
          moves: ["play Shelter", "play Example > P1 Shelter"], expect: { you: { life: 20, discard: ["Shelter"] }, opponent: { discard: ["Example"] } },
        },
        {
          name: "Not a figure", start: { you: { coin: 1, hand: ["Scout"] }, opponent: { coin: 1, hand: ["Example"] } },
          moves: ["play Scout"], legal: ["end turn"], expect: { you: { table: ["Scout"] }, opponent: { hand: ["Example"] } },
        },
        {
          name: "Nor an ability", start: { you: { table: ["Healer"] }, opponent: { coin: 1, hand: ["Example"] } },
          moves: ["use Healer"], legal: ["end turn"], expect: { you: { life: 21 }, opponent: { hand: ["Example"] } },
        },
      ],
    }],
    say: (node, t) => `${t.does("cancel")} ${t.pick(node.cancel, node.count)}`,
    compile: (node, c) => ({ cancel: c.pick(node.cancel, { count: node.count }) }),
    run: (r) => {
      const cards = r.at("cancel").filter((ref) => ref >= 0 && zoneOf(r.s, ref) === "stack");
      r.done(cards, cards.length > 0, r.move(cards, "discard"));
    },
  },
  {
    group: "effect", word: "copy", deals: "stack",
    text: "Make a second one of this card while it happens. The copy happens next, unless somebody answers. It is yours, costs nothing and is gone afterwards: it never goes to a hand, a pile or the table",
    value: () => z.literal("this"),
    fields: (w) => ({
      newTargets: z.boolean().optional().describe("true: you choose new targets for the copy; if left out, it has the same"),
      forEachPlayed: w.schema.filter.optional().describe("As many copies as other cards like this were played before it this turn, by either player; if left out, one"),
    }),
    examples: [{
      card: {
        type: "order", cost: { coin: 1 }, defence: 1,
        do: [{ damage: 1, to: { target: "any" } }, { may: [{ pay: { coin: 1 } }], then: [{ copy: "this", newTargets: true }] }],
      },
      reads: "Deal 1 damage to any target. You may pay 1. If you do, copy this and choose new targets.",
      cards: { Stop: { type: "order", cost: { coin: 1 }, defence: 1, do: [{ cancel: { target: { zone: "stack" } } }] } },
      scenarios: [
        {
          name: "The copy asks again, and is no card afterwards", start: { you: { coin: 3, hand: ["Example"] }, opponent: { table: ["Scout"] } },
          moves: ["play Example > P2", "yes", "choose P2 Scout", "yes", "choose P2"],
          expect: { you: { coin: 0, hand: 0, table: 0, discard: ["Example"] }, opponent: { life: 18, table: 0 } },
        },
        {
          name: "It can be cancelled", start: { you: { coin: 2, hand: ["Example"] }, opponent: { coin: 1, hand: ["Stop"] } },
          moves: ["play Example > P2", "yes", "choose P2", "play Stop > P1 Example #2"], expect: { you: { discard: ["Example"] }, opponent: { life: 19, discard: ["Stop"] } },
        },
      ],
    }, {
      card: {
        type: "order", cost: { coin: 1 }, defence: 1, do: [{ damage: 1, to: { target: "any" } }],
        abilities: [{ when: "played", do: [{ copy: "this", forEachPlayed: { type: "order" } }] }],
      },
      reads: "When this is played, copy this for each other order played before it this turn.",
      scenarios: [
        {
          name: "Two orders before it", start: { you: { coin: 3, hand: ["Example", "Shelter", "Shelter"] } },
          moves: ["play Shelter", "play Shelter", "play Example > P2"], expect: { you: { life: 22, discard: ["Example", "Shelter", "Shelter"] }, opponent: { life: 17 } },
        },
        {
          name: "Only cards like this count, and copies aren't played", start: { you: { coin: 5, hand: ["Example", "Example", "Scout", "Shelter"] } },
          moves: ["play Scout", "play Shelter", "play Example > P2", "play Example > P2"], expect: { opponent: { life: 15 } },
        },
      ],
    }],
    say: (node, t) => `${t.does("copy")} this${node.forEachPlayed ? ` for each other ${t.filter(node.forEachPlayed)} played before it this turn` : ""}${node.newTargets ? " and choose new targets" : ""}`,
    compile: (node, c) => ({ newTargets: node.newTargets, forEachPlayed: node.forEachPlayed && c.filter(node.forEachPlayed) }),
    run: (r) => {
      const { b, s, f, node } = r, { def } = s.cards[f.self]!, { paid } = f, { script } = b.cards[def];
      // An ability can copy its card, too: the card's targets are those that count.
      const targets = node.newTargets ? [] : s.stack.find(({ card, f: { self } }) => card && self === f.self)?.f.targets ?? f.targets;
      const refs = Array.from({ length: node.forEachPlayed ? playedBefore(b, s, f, node.forEachPlayed) : 1 }, () => newCard(s, f.you, def, EVERYONE));
      for (const ref of refs) {
        change(s, ref, { copy: true, paid });
        r.stack({ script, f: { ...frame(f.you, ref), paid, targets }, card: true });
      }
      r.done(refs);
    },
  },
];

/** Being played is for your own cards that are neither in your hand nor in play; all other changes are for cards in play. */
function canGet({ change: place }: any, ref: Ref, f: Frame, s: BState, b: Battle): boolean {
  return b.changes[place].playable ? s.cards[ref]!.owner === f.you && playedFrom(s, f.you, ref) !== undefined : isInPlay(s, ref);
}

/** Readies or taps cards. It happened if one of them wasn't so already. */
function turn(r: Run, field: string, ready: boolean): void {
  const cards = cardsAt(r, field), others = cards.filter((ref) => r.s.cards[ref]!.ready !== ready);
  for (const ref of others) change(r.s, ref, { ready });
  r.done(cards, others.length > 0);
}
