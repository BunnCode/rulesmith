import type { Run } from "./blocks/block.js";
import type { Battle } from "./compile.js";
import { arrive, change, frame, hurt, moveTo, playerRef, takeFromHand, type Attack, type BMove, type BState, type Player, type Ref } from "./state.js";
import { current, distinct, matches, num } from "./values.js";
import { isInPlay } from "./zones.js";

/**
 * Attacks, one at a time or all together: declare, defend, damage. After each of these the engine sets off what waits
 * for it and lets the players answer; then it takes the next step. Without rules for combat nothing here is reached.
 */

/** Every attack that the active player can declare: together with others, by none further left than the last. Cards that are alike are offered once. */
export function attackMoves(b: Battle, s: BState): BMove[] {
  const { together, who, opponent, cards } = b.combat!, you = s.active, other = 1 - you as Player, f = frame(you, playerRef(you));
  const { table } = s.sides[you], more = s.queue[0]?.t === "attack";
  if (together && s.attacked && !more) return [];
  const from = more ? table.indexOf(s.combat!.attacks.at(-1)!.attacker) + 1 : 0;
  const attackers = table.filter((ref, i) => i >= from && matches(b, s, ref, who, f));
  if (!attackers.length) return [];
  const attacked = s.sides[other].table.filter((ref) => cards.some((filter) => matches(b, s, ref, filter, f)));
  const targets = [...(opponent ? [playerRef(other)] : []), ...distinct(b, s, attacked, [])];
  return distinct(b, s, attackers, []).flatMap((ref) => targets.map((target): BMove => ({ k: "attack", ref, target })));
}

/** Whether the active player is asked in this phase for what they attack with. Attacking together, only if anything can: everybody sees that. */
export const mayAttack = (b: Battle, s: BState): boolean => b.phases[s.phase].combat && (!b.combat!.together || attackMoves(b, s).length > 0);

/** What the defender can choose next: none further left than the last. */
export const defenceMoves = (b: Battle, s: BState): BMove[] => (b.combat!.blockers ? blocks(b, s) : fromHand(b, s));

/** The cards in the hand that can defend, each name once. */
function fromHand(b: Battle, s: BState): BMove[] {
  const [{ attacker }] = s.combat!.attacks, last = s.combat!.cards.at(-1), from = last === undefined ? 0 : s.cards[last]!.def;
  const { hand } = s.sides[1 - s.active], defOf = (ref: Ref) => s.cards[ref]!.def;                 // in file order
  return hand.filter((ref, i) => defOf(ref) >= from && (i === 0 || defOf(hand[i - 1]) !== defOf(ref)) && b.cards[defOf(ref)].numbers.has(b.combat!.defence!) && canDefend(b, s, ref, attacker))
    .map((ref) => ({ k: "defend", ref }));
}

/** The cards on the table that can defend, each with every attacker that it can defend against. */
function blocks(b: Battle, s: BState): BMove[] {
  const p = 1 - s.active as Player, { table } = s.sides[p], { attacks } = s.combat!, f = frame(p, playerRef(p));
  const from = Math.max(-1, ...attacks.flatMap(({ defenders }) => defenders.map((ref) => table.indexOf(ref)))) + 1;
  const able = table.filter((ref, i) => i >= from && matches(b, s, ref, b.combat!.blockers!, f));
  if (!able.length) return [];
  const attackers = distinct(b, s, attacks.map(({ attacker }) => attacker), []);
  return distinct(b, s, able, []).flatMap((ref) => attackers.filter((attacker) => canDefend(b, s, ref, attacker)).map((target): BMove => ({ k: "defend", ref, target })));
}

/** Whether nothing says that this card can't defend against that attacker. */
function canDefend(b: Battle, s: BState, ref: Ref, attacker: Ref): boolean {
  const notBy = current(b, s).notBy?.[attacker];
  return !notBy?.some((filter) => matches(b, s, ref, filter, frame(s.active, attacker)));
}

/** A card attacks a player or a card. Where they attack together, its player is asked for the next one. */
export function attackWith(r: Run, attacker: Ref, target: Ref): void {
  const { b, s } = r, attack: Attack = { attacker, target, defenders: [], defended: false };
  if (s.combat) s.combat = { ...s.combat, attacks: [...s.combat.attacks, attack] };
  else {
    s.combat = { step: "declared", attacks: [attack], cards: [] };
    s.attacked = true;
    if (b.combat!.together) s.queue.push({ t: "attack", p: s.active });
    else attackersChosen(r);
  }
}

/** All that attack are chosen: they are tapped, and only then does anything happen because of it. */
export function attackersChosen(r: Run): void {
  const { b, s } = r, { tap, staysReady } = b.combat!, attackers = s.combat!.attacks.map(({ attacker }) => attacker);
  const tapped = tap ? attackers.filter((ref) => !staysReady || !matches(b, s, ref, staysReady, frame(s.active, playerRef(s.active)))) : [];
  for (const ref of tapped) change(s, ref, { ready: false });
  for (const ref of attackers) r.emit("attacks", ref);
}

/** A card defends: against this attacker, or it comes from the hand against the only one. */
export function defendWith(s: BState, card: Ref, against?: Ref): void {
  const { step, attacks, cards } = s.combat!, thrown = against === undefined, ref = thrown ? takeFromHand(s, card) : card;
  if (thrown) arrive(s, ref);
  s.combat = {
    step, cards: thrown ? [...cards, ref] : cards,
    attacks: attacks.map((attack) => (thrown || attack.attacker === against ? { ...attack, defenders: [...attack.defenders, ref], defended: true } : attack)),
  };
}

/** All that defend are chosen. */
export function defendersChosen(s: BState): void {
  s.combat = { ...s.combat!, step: "defended" };
}

/** A card that has come into play attacks this, with the others. It wasn't declared. */
export function joinAttack(s: BState, attacker: Ref, target: Ref): void {
  if (s.combat && (target < 0 || isInPlay(s, target))) s.combat = { ...s.combat, attacks: [...s.combat.attacks, { attacker, target, defenders: [], defended: false }] };
}

/** Whether something on the stack may still put a card into the attack, though none is left of those that attacked. */
export const isHeld = (s: BState): boolean => s.stack.some(({ f }) => f.attacked !== null);

/** Takes the next step of the attacks: nobody has anything to answer to the last one. */
export function nextCombatStep(r: Run): void {
  const { b, s } = r, { step } = s.combat!;
  if (step === "declared") s.queue.push({ t: "defend", p: 1 - s.active as Player });
  else if (step === "defended") dealDamage(r);
  else {
    endCombat(b, s);
    // Both have just passed. In a phase of attacks there is nothing else to do.
    if (b.combat!.together && !b.phases[s.phase].act) s.passes = 2;
  }
}

/** All damage is dealt at the same moment. Only then do the cards leave that defended from the hand. */
function dealDamage(r: Run): void {
  const { b, s } = r, { attacks } = s.combat!, { power, defence, blockers } = b.combat!, dealt: [to: Ref, n: number][] = [], hit: Ref[] = [];
  for (const { attacker, target, defenders, defended } of attacks) {
    const attack = num(b, s, attacker, power), left = defence === undefined ? attack : attack - defenders.reduce((sum, ref) => sum + num(b, s, ref, defence), 0);
    if (blockers && defended) dealt.push(...shared(b, s, attack, defenders), ...defenders.map((ref): [Ref, number] => [attacker, num(b, s, ref, power)]));
    else if (left > 0) {
      dealt.push([target, left]);
      hit.push(attacker);
    }
  }
  s.combat = { ...s.combat!, step: "dealt" };
  for (const [to, n] of dealt) if (n > 0) hurt(s, to, n);
  for (const ref of hit) r.emit("hits", ref);
  for (const ref of s.combat.cards) moveTo(b, s, ref, "discard");
}

/** How an attacker's damage goes to those that defend, in order: as much to each as destroys it, and what is left to the last. */
function shared(b: Battle, s: BState, n: number, defenders: Ref[]): [to: Ref, n: number][] {
  let left = n;
  return defenders.map((ref, i) => {
    const { def, damage } = s.cards[ref]!, limit = b.cards[def].damageLimit, most = typeof limit === "string" ? num(b, s, ref, limit) : limit ?? Infinity;
    const part = i === defenders.length - 1 ? left : Math.min(left, Math.max(0, most - damage));
    left -= part;
    return [ref, part];
  });
}

/** Cards that still defend from the hand go to the discard pile. */
export function endCombat(b: Battle, s: BState): void {
  for (const ref of s.combat!.cards) moveTo(b, s, ref, "discard");
  s.combat = null;
}
