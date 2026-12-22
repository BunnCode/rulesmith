import { drawOutcome, winOutcome, type Game } from "../../core/game.js";
import type { Run } from "./blocks/block.js";
import { declareAttack, defenceMoves, defendWith, endAttack, isUnderWay, nextCombatStep } from "./combat.js";
import { compileBattle, type Battle, type PhaseDef, type StandingDef, type TriggerDef } from "./compile.js";
import type { BattleRules } from "./format.js";
import { determinize, observe } from "./hidden.js";
import { actions, actorOf, answerer, chanceKey, chanceWeights, legalMoves, moveText } from "./moves.js";
import { pay } from "./pay.js";
import {
  change, copy, counted, discard, emptyState, frame, newCard, playerOf, playerRef, putInHand, putOnTable, queueDraws, takeFromHand,
  type BMove, type BState, type Frame, type Player, type Ref, type StackItem, type Step, type Trigger,
} from "./state.js";
import { abilitiesOf, holds, inPlay, inPlayOf, isOwn, matches, optionsOf, refsOf, usesOf } from "./values.js";

/**
 * The engine of the `battle` family. Everything automatic goes through one loop (`settle`), which
 * runs after every move until a player or chance has to act. What is being done stands in one queue.
 * Whenever that is empty, the loop takes the first of these that there is: a rule that always applies
 * (`checkRules`), an ability that was set off (`lineUp`), what is on the stack (answers, then
 * `resolve`), the attack (answers, then `nextCombatStep`), the active player's own moves, the next phase.
 */

export type BattleGame = Game<BState, BMove, BState> & { rules: BattleRules; battle: Battle };

/** A turn with more moves and queue entries than this never ends: the game is a draw. */
const STEPS_PER_TURN = 2000;

export function createBattle(rules: BattleRules): BattleGame {
  const b = compileBattle(rules);
  return {
    family: "battle", name: rules.name, numPlayers: 2, maxPlies: 10_000, rules, battle: b,
    initialState: () => setup(b),
    actor: actorOf,
    legalMoves: (s) => legalMoves(b, s),
    chanceWeights: (s) => chanceWeights(b, s),
    chanceKey,
    applyMove: (s, m) => applyMove(b, s, m),
    outcome: (s) => s.outcome,
    turnOf: (s) => s.turn,
    observe: (s, p) => observe(s, p as Player),
    determinize: (obs, p, rng) => determinize(obs, p as Player, rng),
    moveToString: (s, m) => moveText(b, s, m),
  };
}

function setup(b: Battle): BState {
  const s = emptyState(b);
  for (const p of [0, 1] as const) queueDraws(s, p, b.openingHands[p]);
  if (b.redraw) s.queue.push({ t: "mulligan", p: 0 }, { t: "mulligan", p: 1 });
  settle(b, s);
  return s;
}

function applyMove(b: Battle, before: BState, m: BMove): BState {
  const s = copy(before);
  s.quiet = m.k === "leave" && (s.quiet || b.phases[s.phase].act);
  switch (m.k) {
    case "leave": nextPhase(b, s); break;
    case "play": play(b, s, m.ref, m.targets); break;
    case "use": use(b, s, m.ref, m.at, m.targets); break;
    case "attack": declareAttack(new Doing(b, s, frame(s.active, m.ref)), m.target); break;
    case "defend": defendWith(s, m.ref); break;
    case "done": s.queue.shift(); break;
    case "pass":
      // As if nobody had been asked: otherwise `steps` would tell the other player who could have answered.
      s.steps--;
      s.passes++;
      break;
    case "choose": chooseTarget(b, s, m.ref); break;
    case "keep": s.queue.shift(); break;
    case "redraw": redraw(s); break;
    case "draw": {
      const p = takeDraw(s);
      s.sides[p].deck = counted(s.sides[p].deck, m.def, -1);
      putInHand(s, p, newCard(s, p, m.def, 1 << p));
    }
  }
  settle(b, s, m.k !== "pass");
  return s;
}

/**
 * Does what happens by itself, until a player or chance has to act or the game is over. `changed`:
 * something has changed since the rules that always apply were last checked.
 */
export function settle(b: Battle, s: BState, changed = true): void {
  while (!s.outcome) {
    if (changed) s._now = undefined;
    if (++s.steps > STEPS_PER_TURN) {
      s.outcome = drawOutcome(2, "step-limit");
    } else if (s.queue.length) {
      if (needsSomebody(b, s, s.queue[0])) return;
      s.quiet = false;
      if (takeStep(b, s)) changed = true;
    } else {
      if (s.attack && !isUnderWay(s, s.attack)) {
        endAttack(b, s, s.attack);
        changed = true;
      }
      if (changed) {
        changed = false;
        checkRules(b, s);
        if (s.outcome || s.queue.length) continue;
      }
      if (s.triggers.length) lineUp(b, s);
      else if (s.stack.length || s.attack) {
        if (asksForAnswer(b, s)) return;
        if (s.stack.length) resolve(b, s);
        else nextCombatStep(new Doing(b, s, frame(s.active, s.attack!.attacker)));
        changed = true;
      } else if (s.phase >= 0 && canAct(b.phases[s.phase], s)) return;
      else {
        nextPhase(b, s);
        changed = true;
      }
    }
  }
  s.queue = [];
}

const needsSomebody = (b: Battle, s: BState, head: Step): boolean =>
  head.t === "mulligan" || head.t === "target"
    || (head.t === "defend" && defenceMoves(b, s).length > 0) || (head.t === "draw" && s.sides[head.p].deck.some((n) => n > 0));

/** A second phase for playing cards offers nothing new if nothing has happened since the first. As the turn ends there is no phase. */
const canAct = (phase: PhaseDef | undefined, s: BState): boolean => !!phase && (phase.combat || (phase.act && !s.quiet));

/** Takes the queue's head and does it. Says whether that changed anything. */
function takeStep(b: Battle, s: BState): boolean {
  const head = s.queue[0];
  if (head.t === "do") return perform(b, s);
  if (head.t === "draw") {                                                       // from an empty deck
    const p = takeDraw(s);
    new Doing(b, s, frame(p, playerRef(p))).emit("emptyDraw", playerRef(p));
  } else if (head.t === "defend") {                                              // nothing is left to choose
    s.queue.shift();
  } else {                                                                       // "putAway"
    s.queue.shift();
    const item = nextUp(b, s);
    takeOffStack(s, item);
    discard(b, s, item.f.self);
  }
  return true;
}

// ---------------------------------------------------------------------------------------------
// Effects, and what they set off

/** The steps that do a script. */
function stepsOf(b: Battle, script: number, f: Frame): Step[] {
  const { effects } = b.scripts[script];
  return effects.length ? [{ t: "do", effects, at: 0, f }] : [];
}

/** Does the effect at the queue's head. What it adds there comes before the effects after it. Says whether it happened. */
function perform(b: Battle, s: BState): boolean {
  const head = s.queue.shift() as Extract<Step, { t: "do" }>, waiting = s.queue.length;
  const { block, node } = b.effects[head.effects[head.at]];
  const r = new Doing(b, s, head.f, node);
  block.run!(r);
  if (head.at + 1 < head.effects.length) s.queue.splice(s.queue.length - waiting, 0, { ...head, at: head.at + 1, f: r.f });
  return r.f.did;
}

class Doing implements Run {
  constructor(readonly b: Battle, readonly s: BState, public f: Frame, readonly node: any = null) {}

  at(field: string): Ref[] {
    return refsOf(this.node[field], this.f, this.s, this.b);
  }

  num(field: string): number {
    return this.node[field];
  }

  emit(event: string, who: Ref, more: { amount?: number; other?: Ref } = {}): void {
    const { b, s } = this;
    s._now = undefined;
    const setOff = (rules: TriggerDef[], you: Player, self: Ref, order: number) => {
      const f = { ...frame(you, self), that: more.other ?? who, n: more.amount ?? 0 };
      for (const { events, firstEachTurn, script } of rules) {
        if (!events.includes(event) || (firstEachTurn && s.happened.some((h) => events.includes(h.event) && isOwn(h.who, f)))) continue;
        s.triggers = [...s.triggers, { script, order, f }];
      }
    };
    // A card's event sets off its own abilities; a player's event those of their cards, and the rules of the game.
    if (who < 0) setOff(b.triggers, playerOf(who), who, 0);
    for (const ref of who < 0 ? inPlayOf(s, playerOf(who)) : [who]) {
      const { owner, order } = s.cards[ref]!;
      for (const { triggers } of abilitiesOf(b, s, ref)) setOff(triggers, owner, ref, order);
    }
    s.happened = [...s.happened, { event, who }];
    s._now = undefined;                                                          // conditions may ask for what has happened
  }

  next(effects: number[], f: Partial<Frame> = {}): void {
    this.s.queue.unshift({ t: "do", effects, at: 0, f: { ...this.f, ...f } });
  }

  done(it: Ref[] | number, happened = typeof it === "number" ? it > 0 : it.length > 0): void {
    this.f = { ...this.f, ...(typeof it === "number" ? { it: [], n: it } : { it }), did: happened };
  }
}

// ---------------------------------------------------------------------------------------------
// Playing cards, using abilities, and the stack

function play(b: Battle, s: BState, inHand: Ref, targets: Ref[]): void {
  const ref = takeFromHand(s, inHand), { def, owner } = s.cards[ref]!;
  const f = { ...frame(owner, ref), targets: targets.map((t) => [t]) };
  pay(new Doing(b, s, f), b.cards[def].cost);
  putOnStack(s, { script: b.cards[def].script, f, card: true });
}

function use(b: Battle, s: BState, ref: Ref, at: number, targets: Ref[]): void {
  const { owner } = s.cards[ref]!, { cost, script } = usesOf(b, s, ref)[at];
  const f = { ...frame(owner, ref), targets: targets.map((t) => [t]) };
  pay(new Doing(b, s, f), cost);
  putOnStack(s, { script, f, card: false });
}

function putOnStack(s: BState, item: StackItem): void {
  s.stack = [...s.stack, item];
  s.passes = 0;
}

function takeOffStack(s: BState, item: StackItem): void {
  s.stack = s.stack.filter((i) => i !== item);
}

/** What happens next: the latest on the stack, or the first in line if nobody can answer. */
const nextUp = (b: Battle, s: BState): StackItem => s.stack[b.responses ? s.stack.length - 1 : 0];

/** Puts the next of the abilities that were set off on the stack: the active player's first, each side in order of arrival. */
function lineUp(b: Battle, s: BState): void {
  const place = ({ f, order }: Trigger) => (f.you === s.active ? 0 : 1e9) + order;
  const first = s.triggers.reduce((best, t) => (place(t) < place(best) ? t : best));
  s.triggers = s.triggers.filter((t) => t !== first);
  const { script, f } = first, { targets } = b.scripts[script], item = { script, f, card: false };
  if (!targets.length) putOnStack(s, item);
  else if (targets.every((pick) => optionsOf(pick, f, s, b).length)) s.queue.push({ t: "target", item });
}

function chooseTarget(b: Battle, s: BState, ref: Ref): void {
  const { item } = s.queue.shift() as Extract<Step, { t: "target" }>;
  const next = { ...item, f: { ...item.f, targets: [...item.f.targets, [ref]] } };
  if (next.f.targets.length < b.scripts[item.script].targets.length) s.queue.unshift({ t: "target", item: next });
  else putOnStack(s, next);
}

/** Finds the next player who can answer what is on the stack, or the attack; false if there is none (any more). */
function asksForAnswer(b: Battle, s: BState): boolean {
  const phase: PhaseDef | undefined = b.phases[s.phase];                          // none while the game is set up or the turn ends
  for (; b.responses && (phase?.act || phase?.combat) && s.passes < 2; s.passes++) {
    const moves = actions(b, s, answerer(s), true);
    if (moves.length) {
      s._legal = [...moves, { k: "pass" }];
      return true;
    }
  }
  s.passes = 0;
  return false;
}

/** The next on the stack happens, unless it had targets and all of them are gone. */
function resolve(b: Battle, s: BState): void {
  const item = nextUp(b, s), { self } = item.f, { targets } = b.scripts[item.script];
  const left = targets.map((pick, slot) => {
    const options = optionsOf(pick, item.f, s, b);
    return item.f.targets[slot].filter((ref) => options.includes(ref));
  });
  const gone = left.length > 0 && left.every((refs) => !refs.length);
  const staysUntilDone = item.card && b.cards[s.cards[self]!.def].goesTo === "discard";
  if (!staysUntilDone || gone) takeOffStack(s, item);
  if (gone) {
    if (item.card) discard(b, s, self);
    return;
  }
  const f = { ...item.f, targets: left };
  if (item.card && !staysUntilDone) {
    putOnTable(s, self);
    new Doing(b, s, f).emit("enters", self);
  }
  s.queue.push(...stepsOf(b, item.script, f));
  if (staysUntilDone) s.queue.push({ t: "putAway" });
}

// ---------------------------------------------------------------------------------------------
// Draws

/** One card less to draw for the queue's head; gives whose. */
function takeDraw(s: BState): Player {
  const { p, n } = s.queue.shift() as Extract<Step, { t: "draw" }>;
  queueDraws(s, p, n - 1, true);
  return p;
}

/** The hand of the queue's head goes back into the deck, and as many cards are drawn. */
function redraw(s: BState): void {
  const { p } = s.queue.shift() as Extract<Step, { t: "mulligan" }>, side = s.sides[p], { hand } = side;
  for (const ref of hand) {
    side.deck = counted(side.deck, s.cards[ref]!.def, 1);
    s.cards[ref] = null;
  }
  side.hand = [];
  queueDraws(s, p, hand.length, true);
}

// ---------------------------------------------------------------------------------------------
// The turn, and the rules that always apply

function nextPhase(b: Battle, s: BState): void {
  if (s.phase === b.phases.length - 1) {
    s.phase++;
    endOfTurn(s);                                                                // the rules see that before the next turn begins
    return;
  }
  if (s.turn === 0 || s.phase === b.phases.length) {
    if (s.turn >= b.maxTurns) {
      s.outcome = drawOutcome(2, "turn-limit");
      return;
    }
    startTurn(b, s);
  } else s.phase++;
  s.queue.push(...stepsOf(b, b.phases[s.phase].script, frame(s.active, playerRef(s.active))));
}

/** What was given until the end of the turn is over. */
function endOfTurn(s: BState): void {
  for (const ref of inPlay(s)) {
    const { given } = s.cards[ref]!;
    if (given.some((g) => g.until)) change(s, ref, { given: given.filter((g) => !g.until) });
  }
}

function startTurn(b: Battle, s: BState): void {
  s.turn++;
  s.active = (s.turn - 1) % 2 as Player;
  s.phase = 0;
  s.quiet = false;
  s.steps = 0;
  s.happened = [];
  const before = Math.floor((s.turn - 1) / 2);                                    // turns this player has had
  const resources = { ...b.noResources };
  for (const { kind, first, growsBy, max } of b.income) resources[kind] = Math.min(max, first + growsBy * before);
  s.sides[s.active].resources = resources;
}

/** Ends the game if somebody has lost; otherwise queues what must happen as soon as something is true. */
function checkRules(b: Battle, s: BState): void {
  const first = lossOf(b, s, 0), second = lossOf(b, s, 1);
  if (first && second) s.outcome = drawOutcome(2, "both-lose");
  else if (first || second) s.outcome = winOutcome(2, first ? 1 : 0, (first ?? second)!);
  if (s.outcome) return;
  const cards = inPlay(s), players = [frame(0, playerRef(0)), frame(1, playerRef(1))];
  for (const rule of b.asSoonAs) {
    // In a rule of the game, "you" is the card's owner.
    for (const ref of cards) queueStanding(b, s, rule, players[s.cards[ref]!.owner], ref);
  }
  for (const source of cards) {
    for (const { asSoonAs } of abilitiesOf(b, s, source)) for (const rule of asSoonAs) {
      for (const ref of cards) queueStanding(b, s, rule, frame(s.cards[source]!.owner, source), ref);
    }
  }
}

/** Why p has lost, if they have. */
function lossOf(b: Battle, s: BState, p: Player): string | undefined {
  const f = frame(p, playerRef(p));
  for (const { reason, when } of b.loses) if (holds(when, f, s, b)) return reason;
}

function queueStanding(b: Battle, s: BState, { each, script }: StandingDef, f: Frame, ref: Ref): void {
  if (matches(b, s, ref, each, f)) s.queue.push(...stepsOf(b, script, { ...f, that: ref, it: [ref] }));
}
