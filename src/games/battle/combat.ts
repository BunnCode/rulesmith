import type { Run } from "./blocks/block.js";
import type { Battle } from "./compile.js";
import { arrive, change, frame, hurt, moveTo, playerRef, takeFromHand, type Attack, type BMove, type BState, type Player, type Ref } from "./state.js";
import { distinct, matches, num } from "./values.js";
import { isInPlay } from "./zones.js";

/**
 * Attacks, one at a time: declare, defend, damage. After each of these the engine sets off what waits
 * for it and lets the players answer; then it takes the next step. Without rules for combat nothing here is reached.
 */

/** Every attack that the active player can declare. Cards that are alike are offered once. */
export function attackMoves(b: Battle, s: BState): BMove[] {
  const { who, opponent, cards } = b.combat!, you = s.active, other = 1 - you as Player, f = frame(you, playerRef(you));
  const attackers = s.sides[you].table.filter((ref) => matches(b, s, ref, who, f));
  if (!attackers.length) return [];
  const attacked = s.sides[other].table.filter((ref) => cards.some((filter) => matches(b, s, ref, filter, f)));
  const targets = [...(opponent ? [playerRef(other)] : []), ...distinct(b, s, attacked, [])];
  return distinct(b, s, attackers, []).flatMap((ref) => targets.map((target): BMove => ({ k: "attack", ref, target })));
}

/** The cards in the defender's hand that can defend, each name once: none further left than the last one chosen. */
export function defenceMoves(b: Battle, s: BState): BMove[] {
  const last = s.attack!.defenders.at(-1), from = last === undefined ? 0 : s.cards[last]!.def;
  const { hand } = s.sides[1 - s.active], defOf = (ref: Ref) => s.cards[ref]!.def;                 // in file order
  return hand.filter((ref, i) => defOf(ref) >= from && (i === 0 || defOf(hand[i - 1]) !== defOf(ref)) && b.cards[defOf(ref)].numbers.has(b.combat!.defence))
    .map((ref) => ({ k: "defend", ref }));
}

/** The card with the ability, `r.f.self`, attacks a player or a card. */
export function declareAttack(r: Run, target: Ref): void {
  const attacker = r.f.self;
  r.s.attack = { attacker, target, defenders: [], step: "declared" };
  if (r.b.combat!.tap) change(r.s, attacker, { ready: false });
  r.emit("attacks", attacker);
}

export function defendWith(s: BState, inHand: Ref): void {
  const ref = takeFromHand(s, inHand), attack = s.attack!;
  arrive(s, ref);
  s.attack = { ...attack, defenders: [...attack.defenders, ref] };
}

/** An attack is over once the attacker has left play, or what it attacks has before the damage. */
export const isUnderWay = (s: BState, { attacker, target, step }: Attack): boolean =>
  isInPlay(s, attacker) && (target < 0 || step === "dealt" || isInPlay(s, target));

/** Takes the next step of the attack: nobody has anything to answer to the last one. */
export function nextCombatStep(r: Run): void {
  const { s } = r, attack = s.attack!;
  if (attack.step === "declared") {
    s.attack = { ...attack, step: "defended" };
    s.queue.push({ t: "defend", p: 1 - s.active as Player });
  } else if (attack.step === "defended") dealDamage(r, attack);
  else endAttack(r.b, s, attack);
}

/** The attack does its power minus all defence. Only then do the defending cards leave. */
function dealDamage(r: Run, attack: Attack): void {
  const { b, s } = r, { attacker, target, defenders } = attack;
  const defence = defenders.reduce((sum, ref) => sum + num(b, s, ref, b.combat!.defence), 0);
  const damage = num(b, s, attacker, b.combat!.power) - defence;
  s.attack = { ...attack, step: "dealt" };
  if (damage > 0) {
    hurt(s, target, damage);
    r.emit("hits", attacker);
  }
  for (const ref of defenders) moveTo(b, s, ref, "discard");
}

/** Cards that still defend go to the discard pile. */
export function endAttack(b: Battle, s: BState, { defenders }: Attack): void {
  for (const ref of defenders) moveTo(b, s, ref, "discard");
  s.attack = null;
}
