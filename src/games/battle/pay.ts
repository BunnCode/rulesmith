import type { Run } from "./blocks/block.js";
import { canAnswer } from "./choices.js";
import type { Battle, Cost } from "./compile.js";
import { change, type BState, type Frame, type Player, type Ref } from "./state.js";
import { isInPlay } from "./zones.js";

/** Costs: whether a player can pay one, and paying it. The cards that are chosen for it are settled in between (`choices.ts`). */

/** Whether p can pay all of it, the choices included: they go by the same options as the choosing itself. */
export function canPay(b: Battle, s: BState, p: Player, cost: Cost, f: Frame): boolean {
  const { resources } = s.sides[p];
  if ((cost.tap || cost.sacrifice) && !isInPlay(s, f.self)) return false;
  if (cost.tap && !s.cards[f.self]!.ready) return false;
  return cost.resources.every(({ kind, n }) => resources[kind] >= n) && cost.asks.every((ask) => canAnswer(b, s, ask, f));
}

/** The player of `r.f` pays all of it, with the cards in `r.f.got`. */
export function pay(r: Run, cost: Cost): void {
  const { b, s, f } = r, side = s.sides[f.you];
  if (cost.resources.length) side.resources = { ...side.resources };
  for (const { kind, n } of cost.resources) side.resources[kind] -= n;
  if (cost.tap) change(s, f.self, { ready: false });
  if (cost.asks.length) r.move(chosenFor(r, cost, "discard"), "discard");
  if (cost.sacrifice) r.move([f.self], "discard", true);
  else if (cost.asks.length) r.move(chosenFor(r, cost, "sacrifice"), "discard", true);
}

const chosenFor = ({ b, f }: Run, { asks }: Cost, how: "discard" | "sacrifice"): Ref[] => asks.flatMap((ask, i) => (b.asks[ask].how === how ? f.got[i] : []));
