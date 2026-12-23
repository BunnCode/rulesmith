import type { Declaration } from "../../core/game.js";
import { attackMoves, defenceMoves } from "./combat.js";
import type { Battle } from "./compile.js";
import { legalMoves } from "./moves.js";
import { type BMove, type BState, type Ref } from "./state.js";
import { othersLike } from "./values.js";

/**
 * All attackers are one decision, and so are all cards that block. The moves ask for them one after another from
 * left to right, and for cards that are alike once, so that bots don't search the same attack in every order.
 * A person chooses them in any order, and the whole group is declared at once.
 */

type Part = Extract<BMove, { k: "attack" | "defend" }>;

const isPart = (m: BMove): m is Part => m.k === "attack" || m.k === "defend";
const asked = (s: BState): BState["queue"][number]["t"] | undefined => s.queue[0]?.t;

/** The group that can be declared now, or null: also where a part of it has already been declared. */
export function declaration(b: Battle, s: BState): Declaration<BMove> | null {
  if (s.outcome || !b.combat) return null;
  if (asked(s) === "defend") {
    if (!b.combat.blockers || s.combat!.attacks.some(({ defenders }) => defenders.length)) return null;
    return { verb: "block", parts: defenceMoves(b, s, true), none: { k: "done" } };
  }
  if (!b.combat.together || s.queue.length || !legalMoves(b, s).some(isPart)) return null;
  return { verb: "attack", parts: attackMoves(b, s, true) };
}

/** Whether the moves are in the middle of such a group. */
export const declaring = (b: Battle, s: BState): boolean =>
  (asked(s) === "attack" && !!b.combat?.together) || (asked(s) === "defend" && !!b.combat?.blockers && s.combat!.attacks.some(({ defenders }) => defenders.length > 0));

/** The legal moves, in order, that declare exactly these parts. */
export function declare(b: Battle, before: BState, parts: BMove[], apply: (s: BState, m: BMove) => BState): BMove[] {
  let s = before, left = parts.filter(isPart);
  const { table } = s.sides[left[0]?.k === "defend" ? 1 - s.active : s.active], place = ({ ref }: Part) => table.indexOf(ref), out: BMove[] = [];
  const play = (m: BMove) => { out.push(m); s = apply(s, m); };
  while (left.length) {
    left.sort((x, y) => place(x) - place(y));
    const want = left[0], legal = legalMoves(b, s).filter(isPart);
    const fits = (ref: Ref | undefined, wanted: Ref | undefined) => ref === wanted || (ref !== undefined && wanted !== undefined && othersLike(b, s, wanted).includes(ref));
    const m = legal.find((l) => l.ref === want.ref && l.target === want.target) ?? legal.find((l) => fits(l.ref, want.ref) && fits(l.target, want.target));
    if (!m) throw new Error("these cards can't be declared together");
    // The move takes a card that is like the wanted one: from here on, each stands for the other.
    const swapped = <R extends Ref | undefined>(ref: R): R => {
      for (const [x, y] of [[m.ref, want.ref], [m.target, want.target]]) if (ref === x) return y as R; else if (ref === y) return x as R;
      return ref;
    };
    left = left.slice(1).map((part) => ({ ...part, ref: swapped(part.ref), target: swapped(part.target) } as Part));
    play(m);
  }
  if (!out.length || declaring(b, s)) play({ k: "done" });
  return out;
}
