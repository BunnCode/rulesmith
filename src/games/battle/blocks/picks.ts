import { z } from "zod";
import { playerRef, type Frame, type Player, type Ref } from "../state.js";
import { inPlay, matches } from "../values.js";
import type { Block } from "./block.js";

const alone = (word: string, text: string, refs: (f: Frame) => Ref[], english = word): Block => ({
  group: "pick", word, alone: true, text, value: () => z.literal(word), say: () => english, refs: (_, f) => refs(f),
});

export const picks: Block[] = [
  {
    group: "pick", word: "target", chosen: true, text: "One that the player chooses as the card is played or the ability is used",
    value: (w) => z.union([z.literal("any"), w.schema.filter]),
    say: (node, t) => (node.target === "any" ? "any target" : `target ${t.filter(node.target)}`),
    compile: (node, c) => ({ target: node.target === "any" ? "any" : c.filter(node.target) }),
    refs: ({ target }, f, s, b) => (target === "any"
      ? [playerRef(0), playerRef(1), ...inPlay(s).filter((ref) => b.cards[s.cards[ref]!.def].takesDamage)]
      : inPlay(s).filter((ref) => matches(b, s, ref, target, f))),
  },
  {
    group: "pick", word: "each", text: "All cards like this", value: (w) => w.schema.filter,
    say: (node, t) => `${node.each.of ? "" : "all "}${t.filter(node.each, true)}`,
    compile: (node, c) => ({ each: c.filter(node.each) }),
    refs: ({ each }, f, s, b) => inPlay(s).filter((ref) => matches(b, s, ref, each, f)),
  },
  alone("this", "The card that this stands on", (f) => (f.self >= 0 ? [f.self] : [])),
  alone("it", "What the last effect or choice dealt with", (f) => f.it),
  alone("you", "The player whose card this is", (f) => [playerRef(f.you)]),
  alone("opponent", "The other player", (f) => [playerRef(1 - f.you as Player)], "the opponent"),
];
