import type { Battle } from "./compile.js";
import { attackMoves, defenceMoves } from "./combat.js";
import { canPay } from "./pay.js";
import { frame, type BMove, type BState, type Frame, type Player, type Ref, type StackItem } from "./state.js";
import { abilitiesOf, distinct, inPlayOf, optionsOf, usesOf } from "./values.js";

/** Who acts, what they can do, and how moves are written. All but `legalMoves` are plain reads. */

export function actorOf(s: BState): Player | "chance" | null {
  if (s.outcome) return null;
  const head = s.queue[0];
  if (!head) return s.stack.length || s.attack ? answerer(s) : s.active;
  return head.t === "mulligan" || head.t === "defend" ? head.p : head.t === "target" ? head.item.f.you : "chance";
}

/** Whose turn it is to answer what is on the stack, or the attack. */
export const answerer = (s: BState): Player => (s.passes === 0 ? s.active : 1 - s.active) as Player;

export function legalMoves(b: Battle, s: BState): BMove[] {
  if (s.outcome) return [];
  return (s._legal ??= listMoves(b, s));
}

function listMoves(b: Battle, s: BState): BMove[] {
  const head = s.queue[0];
  if (!head) {
    if (s.stack.length || s.attack) return [...actions(b, s, answerer(s), true), { k: "pass" }];
    const { act, combat } = b.phases[s.phase];
    return [...(act ? actions(b, s, s.active, false) : []), ...(combat ? attackMoves(b, s) : []), { k: "leave" }];
  }
  if (head.t === "mulligan") return [{ k: "keep" }, { k: "redraw" }];
  if (head.t === "defend") return [...defenceMoves(b, s), { k: "done" }];
  if (head.t === "target") return targetsFor(b, s, head.item).map((ref) => ({ k: "choose", ref }));
  if (head.t !== "draw") throw new Error(`battle: nobody can act on "${head.t}"`);
  return s.sides[head.p].deck.flatMap((n, def): BMove[] => (n > 0 ? [{ k: "draw", def }] : []));
}

/** The cards p can play and the abilities p can use, with all their targets. Cards that are alike are offered once. */
export function actions(b: Battle, s: BState, p: Player, answering: boolean): BMove[] {
  const out: BMove[] = [], { hand } = s.sides[p];
  hand.forEach((ref, i) => {
    const { def } = s.cards[ref]!, card = b.cards[def];
    if (i > 0 && s.cards[hand[i - 1]]!.def === def) return;                         // hands are in file order
    if (answering && !card.anytime) return;
    const f = frame(p, ref);
    if (!canPay(b, s, p, card.cost, f)) return;
    for (const targets of targetChoices(b, s, card.script, f)) out.push({ k: "play", ref, targets });
  });
  for (const ref of distinct(b, s, inPlayOf(s, p).filter((r) => abilitiesOf(b, s, r).some((a) => a.uses.length)), [])) {
    const f = frame(p, ref);
    usesOf(b, s, ref).forEach(({ cost, script }, at) => {
      if (!canPay(b, s, p, cost, f)) return;
      for (const targets of targetChoices(b, s, script, f)) out.push({ k: "use", ref, at, targets });
    });
  }
  return out;
}

/** Every way to choose the targets of a script: none if one of them can't be chosen. */
function targetChoices(b: Battle, s: BState, script: number, f: Frame): Ref[][] {
  let out: Ref[][] = [[]];
  for (const pick of b.scripts[script].targets) {
    const options = optionsOf(pick, f, s, b);
    out = out.flatMap((chosen) => distinct(b, s, options, [f.self, ...chosen]).map((ref) => [...chosen, ref]));
  }
  return out;
}

/** What the next target of a trigger could be. */
function targetsFor(b: Battle, s: BState, { script, f }: StackItem): Ref[] {
  return distinct(b, s, optionsOf(b.scripts[script].targets[f.targets.length], f, s, b), []);
}

/** How often each outcome of a chance step comes up: a card as often as the deck holds it. */
export function chanceWeights(b: Battle, s: BState): number[] {
  const { deck } = s.sides[drawer(s)];
  return legalMoves(b, s).map((m) => deck[(m as { def: number }).def]);
}

/** One stream per player, so that a seed fixes each player's draws whatever the other does. */
export const chanceKey = (s: BState): string => `draw:${drawer(s)}`;

/** Who draws, at a chance step. */
const drawer = (s: BState): Player => (s.queue[0] as { p: Player }).p;

export function moveText(b: Battle, s: BState, m: BMove): string {
  const p = actorOf(s) as Player;
  switch (m.k) {
    case "keep": case "redraw": case "pass": case "done": return m.k;
    case "leave": return b.phases[s.phase].leave;
    case "play": return `play ${refText(b, s, m.ref, p)}${targetTexts(b, s, m.targets, p)}`;
    case "use": return `use ${refText(b, s, m.ref, p)}${m.at > 0 ? ` (${m.at + 1})` : ""}${targetTexts(b, s, m.targets, p)}`;
    case "attack": return `attack with ${refText(b, s, m.ref, p)}${m.target < 0 ? "" : targetTexts(b, s, [m.target], p)}`;
    case "defend": return `defend with ${refText(b, s, m.ref, p)}`;
    case "choose": return `choose ${refText(b, s, m.ref, p)}`;
    case "draw": return `P${drawer(s) + 1} draws ${b.cards[m.def].name}`;
  }
}

/** The line that this player may read about a move. */
export function logText(b: Battle, s: BState, m: BMove, viewer: number): string {
  const mover = m.k === "draw" ? drawer(s) : actorOf(s);
  if (mover === viewer) return moveText(b, s, m);
  // Players who could only pass aren't asked, so these would tell that there was something to answer or to defend with.
  if (m.k === "pass" || m.k === "done") return "";
  return m.k === "draw" ? `P${drawer(s) + 1} draws a card` : moveText(b, s, m);
}

/** Each target after its own " > ". */
function targetTexts(b: Battle, s: BState, targets: Ref[], p: Player): string {
  let out = "";
  for (const ref of targets) out += ` > ${refText(b, s, ref, p)}`;
  return out;
}

/** A card or a player, as p's moves write it: p's own cards stand bare. */
export function refText(b: Battle, s: BState, ref: Ref, p: Player): string {
  if (ref < 0) return `P${-ref}`;
  const { def, owner, nr } = s.cards[ref]!;
  return `${owner === p ? "" : `P${owner + 1} `}${b.cards[def].name}${nr > 1 ? ` #${nr}` : ""}`;
}
