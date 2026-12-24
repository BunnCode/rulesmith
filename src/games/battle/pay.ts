import type { Run } from "./blocks/block.js";
import { enoughForAll } from "./choices.js";
import type { Battle, Cost } from "./compile.js";
import type { Groups } from "./kinds.js";
import { change, type BState, type Frame, type Payer, type Payment, type Player, type Ref } from "./state.js";
import { abilitiesOf, current } from "./values.js";
import { inPlayOf, isInPlay } from "./zones.js";

/**
 * Costs: whether a player can pay one, and paying it. The cards that are chosen for it are settled in between
 * (`choices.ts`). Which cards are tapped to pay is nobody's choice: `paymentOf` settles it, always in the same way.
 */

/** Whether p can pay all of it, the choices included: they go by the same options as the choosing itself. Nobody pays with a card of the other player. */
export function canPay(b: Battle, s: BState, p: Player, cost: Cost, f: Frame): boolean {
  if ((cost.tap || cost.sacrifice) && (f.self < 0 || s.cards[f.self]!.owner !== p || !isInPlay(s, f.self))) return false;
  if (cost.tap && !s.cards[f.self]!.ready) return false;
  if (cost.discard && !s.sides[p].hand.includes(f.self)) return false;
  return isPayable(b, s, p, cost, f) && enoughForAll(b, s, cost.asks, f);
}

/** The player of `r.f` pays all of it, with the cards in `r.f.got`. `payment`: how they pay the resources, if that was settled before. */
export function pay(r: Run, cost: Cost, payment = paymentOf(r.b, r.s, r.f.you, cost, r.f)): void {
  const { b, s, f } = r;
  if (cost.resources.length) s.sides[f.you].resources = payment.left;
  for (const ref of payment.tapped) change(s, ref, { ready: false });
  if (cost.tap) change(s, f.self, { ready: false });
  if (cost.asks.length || cost.discard) r.move([...(cost.discard ? [f.self] : []), ...chosenFor(r, cost, "discard")], "discard");
  const sacrificed = [...(cost.sacrifice ? [f.self] : []), ...(cost.asks.length ? chosenFor(r, cost, "sacrifice") : [])];
  if (sacrificed.length) r.move(sacrificed, "discard", true);                    // all die at the same moment
  const returned = cost.asks.length ? chosenFor(r, cost, "return") : [];
  if (!returned.length) return;
  const attacked = s.combat?.attacks.find(({ attacker }) => returned.includes(attacker))?.target;
  r.move(returned, "hand");
  if (attacked !== undefined) r.f = { ...r.f, attacked };
}

const chosenFor = ({ b, f }: Run, { asks }: Cost, how: "discard" | "sacrifice" | "return"): Ref[] => asks.flatMap((ask, i) => (b.asks[ask].how === how ? f.got[i] : []));

// ---------------------------------------------------------------------------------------------
// Resources, and the cards that give them

/** How soon a card is tapped where several could be: first those that give only what no cost asks for by name, the smallest first. All others are alike. */
const turnToPay = (b: Battle, { gives }: Payer): number =>
  (gives.some((gain) => gain.some((n, k) => n > 0 && !b.spare[k])) ? Infinity : Math.max(...gives.map((gain) => gain.reduce((all, n) => all + n, 0))));

/** p's ready cards that can pay, in the order in which they are tapped (`turnToPay`), like ones in order of arrival. */
export function payersOf(b: Battle, s: BState, p: Player): Payer[] {
  if (!b.cardsPay) return [];
  const { payers } = current(b, s);
  return (payers[p] ??= inPlayOf(s, p).flatMap((ref): Payer[] => {
    if (!s.cards[ref]!.ready) return [];
    const all = abilitiesOf(b, s, ref).flatMap((a) => a.pays), covers = (one: number[], other: number[]) => one.every((n, k) => n >= other[k]);
    // Nobody taps a card for less than it can give.
    const gives = all.length < 2 ? all : all.filter((one, i) => !all.some((other, j) => j !== i && covers(other, one) && (j < i || !covers(one, other))));
    // One bundle is as good as several cards that give one each. So is a choice, as long as it is for one.
    return gives.length ? [{ ref, gives, single: gives.length === 1 || gives.every((gain) => gain.reduce((all, n) => all + n, 0) < 2) }] : [];
  }).sort((x, y) => { const one = turnToPay(b, x), two = turnToPay(b, y); return one === two ? 0 : one - two; }));
}

/** What could pay for a cost: what the player has, and their cards. One that is tapped for the same cost doesn't pay for it, too. */
function supply(b: Battle, s: BState, p: Player, cost: Cost, f: Frame): { pool: number[]; payers: Payer[] } {
  const { resources } = s.sides[p], payers = payersOf(b, s, p);
  return { pool: b.kinds.map((kind) => resources[kind]), payers: cost.tap ? payers.filter(({ ref }) => ref !== f.self) : payers };
}

function isPayable(b: Battle, s: BState, p: Player, cost: Cost, f: Frame): boolean {
  const { resources, groups } = cost;
  if (!resources.length) return true;
  if (groups.plain && !b.cardsPay) {                                             // nothing to settle
    const has = s.sides[p].resources;
    return resources.every(({ word, n }) => has[word] >= n);
  }
  const { pool, payers } = supply(b, s, p, cost, f);
  for (const group of groups.sets) if (slackOf(group, pool, payers) < 0) return false;
  // With `single` cards it is enough that no group of kinds falls short (Hall's theorem).
  return (groups.all && payers.every(({ single }) => single)) || plan(cost, pool, payers) !== undefined;
}

/** How p pays the resources of a cost that they can pay. */
export function paymentOf(b: Battle, s: BState, p: Player, cost: Cost, f: Frame): Payment {
  const { resources } = s.sides[p];
  if (!cost.resources.length) return { left: resources, tapped: [] };
  if (cost.groups.plain && !b.cardsPay) {
    const left = { ...resources };
    for (const { word, n } of cost.resources) left[word] -= n;
    return { left, tapped: [] };
  }
  const { pool, payers } = supply(b, s, p, cost, f), payment = plan(cost, pool, payers);
  if (!payment) throw new Error("battle: a cost that can't be paid");
  return { left: Object.fromEntries(b.kinds.map((kind, k) => [kind, payment.left[k]])), tapped: payment.tapped };
}

function within(gain: number[], kinds: number[]): number {
  let n = 0;
  for (const k of kinds) n += gain[k];
  return n;
}

function mostWithin(gives: number[][], kinds: number[]): number {
  let most = 0;
  for (const gain of gives) most = Math.max(most, within(gain, kinds));
  return most;
}

/** How much more than a cost needs there could be of a group of kinds, at the most. */
function slackOf({ kinds, n }: Groups["sets"][number], pool: number[], payers: Payer[]): number {
  let all = within(pool, kinds) - n;
  for (const { gives } of payers) all += mostWithin(gives, kinds);
  return all;
}

/** After so many attempts a cost counts as one that can't be paid. Only cards that give several, one or the other, ever take more than one. */
const ATTEMPTS = 2000;

/**
 * Pays part by part, in the order of `needsOf`: with what is there, the game's first kind first, then with the first
 * card (in the order of `payersOf`) that gives what is needed. What a later part can't do without is left for it.
 */
function plan(cost: Cost, pool: number[], payers: Payer[]): { left: number[]; tapped: Ref[] } | undefined {
  const { resources, groups: { sets } } = cost, slack = sets.map((group) => slackOf(group, pool, payers)), left = pool.slice(), used = payers.map(() => false), tapped: Ref[] = [];
  if (slack.some((n) => n < 0)) return undefined;
  const holds = sets.map(({ kinds }) => pool.map((_, k) => kinds.includes(k))), serves = resources.map(({ of }) => sets.map(({ kinds }) => of.every((k) => kinds.includes(k))));
  /** For each card and what it can give, how much less of each group there can be then than if it gave the most. */
  const less = payers.map(({ gives }): number[][] => gives.map((gain) => sets.map(({ kinds }) => mostWithin(gives, kinds) - within(gain, kinds))));
  const failed = new Set<string>();

  /** Pays `n` more of part `i`, and all after it. */
  function payFrom(i: number, n: number): boolean {
    if (!n) return i + 1 >= resources.length || payFrom(i + 1, resources[i + 1].n);
    if (failed.size && (failed.size > ATTEMPTS || failed.has(`${i} ${n} ${left} ${used}`))) return false;
    const { of } = resources[i];
    for (const k of of) {
      // As much of this kind as the other parts can spare.
      let most = Math.min(n, left[k]);
      for (let set = 0; set < sets.length && most; set++) if (holds[set][k] && !serves[i][set]) most = Math.min(most, slack[set]);
      for (; most > 0; most--) {
        take(i, k, most);
        if (payFrom(i, n - most)) return true;
        take(i, k, -most);
      }
    }
    for (let c = 0; c < payers.length; c++) {
      if (used[c]) continue;
      for (const [g, gain] of payers[c].gives.entries()) {
        if (!of.some((k) => gain[k]) || less[c][g].some((by, set) => by > slack[set])) continue;
        give(c, g, 1);
        if (payFrom(i, n)) return true;
        give(c, g, -1);
      }
    }
    failed.add(`${i} ${n} ${left} ${used}`);
    return false;
  }
  function take(i: number, k: number, n: number): void {
    left[k] -= n;
    for (let set = 0; set < sets.length; set++) if (holds[set][k] && !serves[i][set]) slack[set] -= n;
  }
  function give(c: number, g: number, by: 1 | -1): void {
    const gain = payers[c].gives[g];
    used[c] = by > 0;
    if (by > 0) tapped.push(payers[c].ref);
    else tapped.pop();
    for (let k = 0; k < gain.length; k++) left[k] += by * gain[k];
    for (let set = 0; set < sets.length; set++) slack[set] -= by * less[c][g][set];
  }

  return payFrom(0, resources[0].n) ? { left, tapped } : undefined;
}
