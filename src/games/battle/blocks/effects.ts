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
    group: "effect", word: "damage", text: "Deal this much damage to something",
    value: (w) => w.schema.amount,
    fields: (w) => ({ to: w.schema.pick }),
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
    group: "effect", word: "gainLife", text: "Gain this much life", value: (w) => w.schema.amount,
    say: (node, t) => `${t.does("gain")} ${t.amount(node.gainLife)} life`,
    run: (r) => {
      const n = r.num("gainLife");
      r.s.sides[r.f.you].life += n;
      r.done([playerRef(r.f.you)], n > 0);
    },
  },
  {
    group: "effect", word: "draw", text: "Draw this many cards", value: (w) => w.schema.amount,
    say: (node, t) => `${t.does("draw")} ${t.amount(node.draw, "card")}`,
    // Which cards come is up to chance, after this. `it` is their number: so far, no effect can do anything to a card in a hand.
    run: (r) => {
      queueDraws(r.s, r.f.you, r.num("draw"), true);
      r.done(r.num("draw"));
    },
  },
  {
    group: "effect", word: "create", text: "Put a new card with this name into play", value: (w) => w.schema.card,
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
    group: "effect", word: "destroy", together: true, text: "Destroy something in play", value: (w) => w.schema.pick,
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
    group: "effect", word: "give", text: "Change something: its numbers or its keywords",
    value: (w) => w.schema.changes,
    fields: (w) => ({ to: w.schema.pick, until: z.enum(["endOfTurn"]).optional() }),
    say: (node, t) => `${gets(node, t)}${node.until ? " until end of turn" : ""}`,
    compile: (node, c) => ({ given: { change: c.change(node.give), until: node.until }, to: c.pick(node.to) }),
    run: (r) => {
      const cards = cardsAt(r, "to");
      for (const ref of cards) change(r.s, ref, { given: [...r.s.cards[ref]!.given, r.node.given] });
      r.done(cards);
    },
  },
  {
    group: "effect", word: "ready", text: "Ready something, so that it can be used again", value: (w) => w.schema.pick,
    say: (node, t) => `${t.does("ready")} ${t.pick(node.ready)}`,
    compile: (node, c) => ({ ready: c.pick(node.ready) }),
    run: (r) => {
      const cards = cardsAt(r, "ready"), tapped = cards.filter((ref) => !r.s.cards[ref]!.ready);
      for (const ref of tapped) change(r.s, ref, { ready: true });
      r.done(cards, tapped.length > 0);
    },
  },
];
