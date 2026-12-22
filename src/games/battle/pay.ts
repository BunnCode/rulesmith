import type { Run } from "./blocks/block.js";
import type { Battle, Cost } from "./compile.js";
import { change, type BState, type Frame, type Player } from "./state.js";
import { isInPlay } from "./values.js";

/** Costs: whether a player can pay one, and paying it. */

export function canPay(_b: Battle, s: BState, p: Player, cost: Cost, f: Frame): boolean {
  const { resources } = s.sides[p];
  if (cost.tap && !(isInPlay(s, f.self) && s.cards[f.self]!.ready)) return false;
  return cost.resources.every(({ kind, n }) => resources[kind] >= n);
}

/** The player of `r.f` pays all of it. */
export function pay(r: Run, cost: Cost): void {
  const side = r.s.sides[r.f.you];
  if (cost.resources.length) side.resources = { ...side.resources };
  for (const { kind, n } of cost.resources) side.resources[kind] -= n;
  if (cost.tap) change(r.s, r.f.self, { ready: false });
}
