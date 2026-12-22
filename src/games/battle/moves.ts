import type { Battle } from "./compile.js";
import type { BMove, BState, Player, Ref } from "./state.js";

/** Who acts, what they can do, and how moves are written. All but `legalMoves` are plain reads. */

export function actorOf(s: BState): Player | "chance" | null {
  if (s.outcome) return null;
  const head = s.queue[0];
  if (!head) return s.active;
  return head.t === "mulligan" ? head.p : "chance";
}

export function legalMoves(s: BState): BMove[] {
  if (s.outcome) return [];
  return (s._legal ??= listMoves(s));
}

function listMoves(s: BState): BMove[] {
  const head = s.queue[0];
  if (!head) return [{ k: "leave" }];
  if (head.t === "mulligan") return [{ k: "keep" }, { k: "redraw" }];
  if (head.t !== "draw") throw new Error(`battle: nobody can act on "${head.t}"`);
  return s.sides[head.p].deck.flatMap((n, def): BMove[] => (n > 0 ? [{ k: "draw", def }] : []));
}

/** How often each outcome of a chance step comes up: a card as often as the deck holds it. */
export function chanceWeights(s: BState): number[] {
  const { deck } = s.sides[drawer(s)];
  return legalMoves(s).map((m) => deck[(m as { def: number }).def]);
}

/** One stream per player, so that a seed fixes each player's draws whatever the other does. */
export const chanceKey = (s: BState): string => `draw:${drawer(s)}`;

/** Who draws, at a chance step. */
const drawer = (s: BState): Player => (s.queue[0] as { p: Player }).p;

export function moveText(b: Battle, s: BState, m: BMove): string {
  switch (m.k) {
    case "keep": case "redraw": return m.k;
    case "leave": return b.phases[s.phase].leave;
    case "draw": return `P${drawer(s) + 1} draws ${b.cards[m.def].name}`;
  }
}

/** A card in play or a player, as p's moves write it: p's own cards stand bare. */
export function refText(b: Battle, s: BState, ref: Ref, p: Player): string {
  if (ref < 0) return `P${-ref}`;
  const { def, owner, nr } = s.cards[ref]!;
  return `${owner === p ? "" : `P${owner + 1} `}${b.cards[def].name}${nr > 1 ? ` #${nr}` : ""}`;
}
