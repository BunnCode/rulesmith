import { results } from "../../core/game.js";
import type { Battle } from "./compile.js";
import { mayStop } from "./choices.js";
import { applyMove } from "./engine.js";
import { mayRefuse } from "./offers.js";
import type { BMove, BState, Player, Ref } from "./state.js";
import { payersOf } from "./pay.js";
import { num } from "./values.js";
import { inPlayOf } from "./zones.js";

/** Who is ahead, for the bots: what each player has, in points of life. */

/** A card in hand, or one in play that neither attacks nor takes damage. */
const CARD = 2;
const RESOURCE = 0.5;
/** A lead of this many points makes a win 73% likely. */
const SCALE = 8;
/** What is under way after this many moves may never end. */
const MOVES = 20;

/** Each player's chance to win, from 0 to 1, adding up to 1. */
export function estimate(b: Battle, s: BState): [number, number] {
  const end = finish(b, s);
  if (end.outcome) return results(end.outcome) as [number, number];
  const first = 1 / (1 + Math.exp((pointsOf(b, end, 1) - pointsOf(b, end, 0)) / SCALE));
  return [first, 1 - first];
}

/** Lets what is on the stack and the attacks happen: nobody answers, joins the attack, defends or chooses more than they have to. It stops where they do, or chance. */
const finish = (b: Battle, s: BState): BState => finishUnasked(b, s) ?? finishAsking(b, s);

/** Works out nowhere who could answer, only to have them pass. Undefined if asking them might take more than `MOVES`: two for each time. */
function finishUnasked(b: Battle, s: BState): BState | undefined {
  for (let left = MOVES; left >= 0;) {
    const move = goOn(s);
    if (!move) return s;
    if (move.k !== "pass") left--;
    const before = left >> 1, unanswered = { left: before };
    s = applyMove(b, s, move, unanswered);
    if (unanswered.left < 0) return undefined;
    left -= 2 * (before - unanswered.left);
  }
  return undefined;
}

function finishAsking(b: Battle, s: BState): BState {
  for (let i = 0; i < MOVES; i++) {
    const move = goOn(s);
    if (!move) break;
    s = applyMove(b, s, move);
  }
  return s;
}

/** The move that lets what is under way go on, if there is one. */
function goOn(s: BState): BMove | undefined {
  if (s.outcome) return undefined;
  if (s.queue.length && mayRefuse(s.queue[0])) return { k: "no" };
  if (s.queue.length) return s.queue[0].t === "attack" || s.queue[0].t === "defend" || mayStop(s.queue[0]) ? { k: "done" } : undefined;
  return s.stack.length || s.combat ? { k: "pass" } : undefined;
}

function pointsOf(b: Battle, s: BState, p: Player): number {
  const { life, hand, resources } = s.sides[p];
  let points = life + CARD * hand.length;
  for (const kind in resources) points += RESOURCE * resources[kind];
  for (const ref of inPlayOf(s, p)) points += worth(b, s, ref);
  for (const { gives } of payersOf(b, s, p)) points += RESOURCE * Math.max(...gives.map((gain) => gain.reduce((sum, n) => sum + n, 0)));
  return points;
}

/** What a card in play is worth: its attack, if anything attacks, and the damage that it can still take. */
function worth(b: Battle, s: BState, ref: Ref): number {
  const { def, damage } = s.cards[ref]!, { numbers, damageLimit } = b.cards[def], power = b.combat?.power;
  const attack = power !== undefined && numbers.has(power) ? num(b, s, ref, power) : undefined;
  if (damageLimit === undefined && attack === undefined) return CARD;
  const most = typeof damageLimit === "string" ? num(b, s, ref, damageLimit) : damageLimit ?? 0;
  return (attack ?? 0) + Math.max(0, most - damage);
}
