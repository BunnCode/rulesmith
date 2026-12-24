import type { Battle } from "./compile.js";
import { attackMoves, defenceMoves } from "./combat.js";
import { choosable, hittable, lookable, mayStop, isSecret, takeable } from "./choices.js";
import { mayRefuse } from "./offers.js";
import { canPay } from "./pay.js";
import { frame, isAwaited, settledAt, type BMove, type BState, type Frame, type Player, type Ref, type StackItem, type Step, type UsedFrom } from "./state.js";
import { abilitiesOf, distinct, optionsOf } from "./values.js";
import { isFirst, playable, playedFrom } from "./ways.js";
import { inPlayOf, isInPlay, refsIn } from "./zones.js";

/** Who acts, what they can do, and how moves are written. All but `legalMoves` are plain reads. */

export function actorOf(s: BState): Player | "chance" | null {
  if (s.outcome) return null;
  const head = s.queue[0];
  if (!head) return answerer(s);
  switch (head.t) {
    case "mulligan": case "putBack": case "attack": case "defend": case "look": return head.p;
    case "target": return head.item.f.you;
    case "choose": case "offer": case "search": case "option": return head.f.you;
    default: return "chance";
  }
}

/** Who acts while nothing has to be settled: the active player, or the other once that one has passed or left the phase. */
export const answerer = (s: BState): Player => (s.passes === 0 ? s.active : 1 - s.active) as Player;

export function legalMoves(b: Battle, s: BState): BMove[] {
  if (s.outcome) return [];
  return (s._legal ??= listMoves(b, s));
}

function listMoves(b: Battle, s: BState): BMove[] {
  const head = s.queue[0];
  if (!head) {
    const { act, combat, respond } = b.phases[s.phase];
    const answering = s.stack.length > 0 || !!s.combat || s.passes > 0, attacks = !answering && combat ? s._attacks ?? attackMoves(b, s) : [];
    // Who attacks with all cards together is asked only if any can: everybody sees that.
    if (answering || !(act || attacks.length || (combat && !b.combat!.together))) return [...actions(b, s, answerer(s), true), { k: "pass" }];
    return [...(act || respond ? actions(b, s, s.active, !act) : []), ...attacks, { k: "leave" }];
  }
  if (head.t === "putBack") return puttable(s, head).map((ref) => ({ k: "choose", ref }));
  if (head.t === "mulligan") return [{ k: "keep" }, { k: "redraw" }];
  if (head.t === "target") return targetsFor(b, s, head.item).map((ref) => ({ k: "choose", ref }));
  if (head.t === "offer") return [{ k: "yes" }, { k: "no" }];
  if (head.t === "option") return head.options.map((_, at) => ({ k: "option", at }));
  if (head.t === "random") return hits(b, s, head).map(({ ref }) => ({ k: "hit", ref }));
  if (head.t === "search") return [...takeable(b, s, head).map((def): BMove => ({ k: "take", def })), { k: "done" }];
  if (head.t === "choose" || head.t === "look" || head.t === "attack" || head.t === "defend") return [...picksOf(b, s, head), ...endsOf(head)];
  if (head.t !== "draw" && head.t !== "find") throw new Error(`battle: nobody can act on "${head.t}"`);
  const { t: k } = head, settled = settledCard(s, head);
  if (settled !== undefined) return [{ k, def: settled }];
  return s.sides[head.p].deck.flatMap((n, def): BMove[] => (n > 0 ? [{ k, def }] : []));
}

type Picking = Extract<Step, { t: "choose" | "look" | "attack" | "defend" }>;

/** The cards that somebody can choose next, for the queue's head. If there is none, nobody is asked. */
export function picksOf(b: Battle, s: BState, head: Picking): BMove[] {
  if (head.t === "attack") return attackMoves(b, s);
  if (head.t === "defend") return defenceMoves(b, s);
  return (head.t === "choose" ? choosable(b, s, head) : lookable(b, s)).map((ref) => ({ k: "choose", ref }));
}

/** What they can do instead: refuse, or stop there. */
export const endsOf = (head: Picking): BMove[] =>
  (mayRefuse(head) ? [{ k: "no" }] : head.t === "attack" || head.t === "defend" || mayStop(head) ? [{ k: "done" }] : []);

/** The cards that the queue's head can put back next, each name once, so that enough are left for the others. */
function puttable(s: BState, { p, n, from }: Extract<Step, { t: "putBack" }>): Ref[] {
  const { hand } = s.sides[p];
  return hand.slice(from, hand.length - n + 1).filter((_, i) => i === 0 || isFirst(s, hand, from + i));
}

/** Which card comes next, if that is settled: chance has one outcome then. */
function settledCard(s: BState, head: Extract<Step, { t: "draw" | "find" }>): number | undefined {
  const ref = settledAt(s.sides[head.p], head.t === "find" ? head.at : 0);
  return ref === undefined ? undefined : s.cards[ref]!.def;
}

/** The cards p can play and the abilities p can use, with all their targets. Cards that are alike are offered once. */
export function actions(b: Battle, s: BState, p: Player, answering: boolean): BMove[] {
  const out: BMove[] = [], { hand, discard } = s.sides[p], usedFrom = (ref: Ref, zone: UsedFrom) => b.cards[s.cards[ref]!.def].usedFrom.includes(zone);
  for (const { ref, way: { paid } } of playable(b, s, p, answering)) {
    for (const targets of targetChoices(b, s, b.cards[s.cards[ref]!.def].script, frame(p, ref))) out.push({ k: "play", ref, targets, ...(paid.length && { paid }) });
  }
  for (let i = 0; i < hand.length; i++) if (usedFrom(hand[i], "hand") && isFirst(s, hand, i)) addUses(b, s, p, notWaiting(s, hand, i), answering, "hand", out);
  for (const ref of distinct(b, s, discard.filter((r) => usedFrom(r, "discard")), [])) addUses(b, s, p, notWaiting(s, discard, discard.indexOf(ref)), answering, "discard", out);
  for (const ref of distinct(b, s, inPlayOf(s, p).filter((r) => abilitiesOf(b, s, r).some((a) => a.uses.length)), [])) addUses(b, s, p, ref, answering, undefined, out);
  return out;
}

/**
 * Which of the cards with one name in a hand or a discard pile is used, the first of them being at this place: the first that no ability on
 * the stack came from, because that may still need its card. If all have been used, the first again.
 */
function notWaiting(s: BState, cards: Ref[], first: number): Ref {
  if (!s.stack.length) return cards[first];
  const { def } = s.cards[cards[first]]!, waits = (ref: Ref) => s.stack.some(({ f, from }) => from && f.self === ref);
  return cards.find((ref, i) => i >= first && s.cards[ref]!.def === def && !waits(ref)) ?? cards[first];
}

/** The abilities of a card that p can pay for where it is. A move names each by its place among all that the card has. */
function addUses(b: Battle, s: BState, p: Player, ref: Ref, answering: boolean, from: UsedFrom | undefined, out: BMove[]): void {
  const f = frame(p, ref);
  let at = -1;
  for (const { uses } of abilitiesOf(b, s, ref)) for (const use of uses) {
    at++;
    if (use.from !== from || (answering && use.main) || !canPay(b, s, p, use.cost, f)) continue;
    for (const targets of targetChoices(b, s, use.script, f)) out.push({ k: "use", ref, at, targets });
  }
}

/** Every way to choose the targets of a script: none if one of them can't be chosen. */
function targetChoices(b: Battle, s: BState, script: number, f: Frame): Ref[][] {
  let out: Ref[][] = [[]];
  for (const pick of b.scripts[script].targets) {
    const options = optionsOf(pick, f, s, b);
    out = out.flatMap((chosen) => stillFree(b, s, options, f, chosen).map((ref) => [...chosen, ref]));
  }
  return out;
}

/** What the next target could be after these. A card in play can be chosen again for the next effect, one that isn't is taken once. */
const stillFree = (b: Battle, s: BState, options: Ref[], { self }: Frame, chosen: Ref[]): Ref[] =>
  distinct(b, s, chosen.length ? options.filter((ref) => ref < 0 || !chosen.includes(ref) || isInPlay(s, ref)) : options, [self, ...chosen]);

/** What the next target of a trigger could be. */
export function targetsFor(b: Battle, s: BState, { script, f }: StackItem): Ref[] {
  return stillFree(b, s, optionsOf(b.scripts[script].targets[f.targets.length], f, s, b), f, f.targets.flat());
}

/** What chance can choose next: cards that no text could tell apart come once, with how many they are. */
function hits(b: Battle, s: BState, head: Extract<Step, { t: "random" }>): { ref: Ref; n: number }[] {
  const out = new Map<string, { ref: Ref; n: number }>();
  for (const ref of hittable(b, s, head)) {
    const text = refText(b, s, ref), same = out.get(text);
    if (same) same.n++;
    else out.set(text, { ref, n: 1 });
  }
  return [...out.values()];
}

/** How often each outcome of a chance step comes up: a card as often as the deck holds it, or as there are cards like it to choose from. */
export function chanceWeights(b: Battle, s: BState): number[] {
  if (s.queue[0].t === "random") return hits(b, s, s.queue[0]).map(({ n }) => n);
  const { deck } = s.sides[drawer(s)], moves = legalMoves(b, s);
  return moves.length === 1 ? [1] : moves.map((m) => deck[(m as { def: number }).def]);
}

/** Streams of their own for each player's draws, for what is found on top of their deck and for their choices at random, so that a seed fixes them whatever else happens. */
export const chanceKey = (s: BState): string => `${s.queue[0].t === "find" ? "top" : s.queue[0].t === "random" ? "random" : "draw"}:${drawer(s)}`;

/** Whose deck or effect it is, at a chance step. */
const drawer = (s: BState): Player => (s.queue[0] as { p: Player }).p;

export function moveText(b: Battle, s: BState, m: BMove): string {
  const p = actorOf(s) as Player;
  switch (m.k) {
    case "keep": case "redraw": case "pass": case "done": case "yes": case "no": return m.k;
    case "leave": return b.phases[s.phase].leave;
    case "play": return `play ${refText(b, s, m.ref, p)}${marks(from(playedFrom(s, p, m.ref)), hasTwin(s, p, m.ref) ? "marked" : "", ...(m.paid ?? []))}${targetTexts(b, s, m.targets, p)}`;
    case "use": return `use ${refText(b, s, m.ref, p)}${m.at > 0 ? ` (${m.at + 1})` : ""}${marks(from((["hand", "discard"] as const).find((zone) => s.sides[p][zone].includes(m.ref))))}${targetTexts(b, s, m.targets, p)}`;
    case "attack": return `attack with ${refText(b, s, m.ref, p)}${m.target < 0 ? "" : targetTexts(b, s, [m.target], p)}`;
    case "defend": return `${m.target === undefined ? "defend" : "block"} with ${refText(b, s, m.ref, p)}${m.target === undefined ? "" : targetTexts(b, s, [m.target], p)}`;
    case "choose": {
      const head = s.queue[0];
      return `${head.t === "choose" ? b.asks[head.ask].how : head.t === "putBack" ? "put back" : "choose"} ${refText(b, s, m.ref, p)}`;
    }
    case "option": return `choose ${(s.queue[0] as Extract<Step, { t: "option" }>).options[m.at].name}`;
    case "hit": return `${refText(b, s, m.ref)} is chosen at random`;
    case "take": return `find ${b.cards[m.def].name}`;
    case "draw": return `P${drawer(s) + 1} draws ${b.cards[m.def].name}`;
    case "find": return `P${drawer(s) + 1} finds ${b.cards[m.def].name} on top`;
  }
}

/** Whether something waits for this card, but not for another one of its name in the same zone: only then the text must tell them apart. */
function hasTwin(s: BState, p: Player, ref: Ref): boolean {
  if (!isAwaited(s, ref)) return false;
  const { def } = s.cards[ref]!, zone = playedFrom(s, p, ref);
  return zone !== undefined && refsIn(s, p, zone).some((other) => s.cards[other]!.def === def && !isAwaited(s, other));
}

/** What makes a move another one than usual: " [from exile] [extra]". */
const marks = (...words: string[]): string => words.map((word) => word && ` [${word}]`).join("");
const from = (zone?: string): string => (zone === undefined ? "" : `from ${zone}`);

/** The line that this player may read about a move. */
export function logText(b: Battle, s: BState, m: BMove, viewer: number): string {
  const head = s.queue[0];
  if (m.k === "find" && head.t === "find") return head.known & (1 << viewer) ? moveText(b, s, m) : `P${head.p + 1} finds a card on top`;
  const mover = m.k === "draw" ? drawer(s) : actorOf(s);
  if (mover === viewer) return moveText(b, s, m);
  // Players who could only pass aren't asked, so these would tell that there was something to answer or to defend with.
  if (m.k === "pass" || m.k === "done" || (m.k === "no" && isSecret(b, head))) return "";
  if (m.k === "choose" && head.t === "putBack") return "put back a card";
  if (m.k === "choose" && head.t === "look" && !(head.discards && head.placed === undefined)) return "choose a card";              // which one, only the player who looks may know
  return m.k === "draw" ? `P${drawer(s) + 1} draws a card` : moveText(b, s, m);
}

/** Each target after its own " > ". */
function targetTexts(b: Battle, s: BState, targets: Ref[], p: Player): string {
  let out = "";
  for (const ref of targets) out += ` > ${refText(b, s, ref, p)}`;
  return out;
}

/** A card or a player, as p's moves write it: p's own cards stand bare. Without p, none does. */
export function refText(b: Battle, s: BState, ref: Ref, p?: Player): string {
  if (ref < 0) return `P${-ref}`;
  const { def, owner, nr } = s.cards[ref]!;
  return `${owner === p ? "" : `P${owner + 1} `}${b.cards[def].name}${nr > 1 ? ` #${nr}` : ""}`;
}
