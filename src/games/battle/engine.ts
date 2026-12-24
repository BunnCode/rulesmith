import { drawOutcome, winOutcome, type Game } from "../../core/game.js";
import type { Run } from "./blocks/block.js";
import { ask, choose, chooseNoMore, find, hit, take } from "./choices.js";
import { attackersChosen, attackMoves, attackWith, defendersChosen, defendWith, endCombat, isHeld, nextCombatStep } from "./combat.js";
import { compileBattle, type Battle, type Cost, type PhaseDef, type StandingDef, type TriggerDef } from "./compile.js";
import { estimate } from "./estimate.js";
import { declaration, declare, declaring } from "./declare.js";
import type { BattleRules } from "./format.js";
import { determinize, observe } from "./hidden.js";
import { actions, actorOf, answerer, chanceKey, chanceWeights, endsOf, legalMoves, logText, moveText, picksOf, targetsFor } from "./moves.js";
import { accept, refuse, takeOption } from "./offers.js";
import { pay, paymentOf } from "./pay.js";
import {
  change, copy, counted, doNext, emptyState, enter, frame, hiddenFrom, holdsCards, moveTo, NONE_PLAYED, playerOf, playerRef, putBack, putInHand, putOnStack, queueDraws, show, takeFromHand, takeOut, takeTop,
  type BMove, type BState, type Frame, type Given, type Payment, type Player, type Ref, type StackItem, type Step, type Trigger,
} from "./state.js";
import { abilitiesOf, amountOf, holds, isOwn, matches, optionsOf, refsOf, searchedBy } from "./values.js";
import { viewsOf } from "./view.js";
import { costNow, playedFrom } from "./ways.js";
import { inPlay, inPlayOf, isInPlay } from "./zones.js";

/**
 * The engine of the `battle` family. Everything automatic goes through one loop (`settle`), which
 * runs after every move until a player or chance has to act. What is being done stands in one queue;
 * what has to be chosen or found for an effect or a cost stands there before it.
 * Whenever that is empty, the loop takes the first of these that there is: a rule that always applies
 * (`checkRules`), an ability that was set off (`lineUp`), what is on the stack (answers, then
 * `resolve`), the attacks (answers, then `nextCombatStep`), the active player's own moves, the next phase.
 */

export type BattleGame = Game<BState, BMove, BState> & { rules: BattleRules; battle: Battle };

/** A turn with more moves and queue entries than this never ends: the game is a draw. */
const STEPS_PER_TURN = 2000;
/** Nor does one in which more than this waits on the stack. Long before the steps run out, there would be too many ways to answer it all. */
const MOST_ON_STACK = 100;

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
    evaluate: (s) => estimate(b, s),
    search: { rollout: 2, explore: 0.18 },                                       // a compromise between 100 and 400 iterations of ISMCTS, tuned on one pair of decks
    moveToString: (s, m) => moveText(b, s, m),
    logText: (s, m, viewer) => logText(b, s, m, viewer),
    declaration: (s) => declaration(b, s),
    declare: (s, parts) => declare(b, s, parts, (t, m) => applyMove(b, t, m)),
    declaring: (s) => declaring(b, s),
    ...viewsOf(b, rules),
  };
}

function setup(b: Battle): BState {
  const s = emptyState(b);
  for (const p of [0, 1] as const) queueDraws(s, p, b.openingHands[p]);
  if (b.redraw) s.queue.push({ t: "mulligan", p: 0, n: 0 }, { t: "mulligan", p: 1, n: 0 });
  settle(b, s);
  return s;
}

/** `unanswered`: how many times from now on everybody passes without being asked for an answer. It is counted down; below 0, there were more. */
export function applyMove(b: Battle, before: BState, m: BMove, unanswered?: { left: number }): BState {
  const s = copy(before);
  // Who passes does nothing. Otherwise something happens, unless a player leaves a phase in which they could act.
  if (m.k !== "pass") s.quiet = m.k === "leave" && (s.quiet || b.phases[s.phase].act);
  switch (m.k) {
    case "leave":
      if (b.phases[s.phase].respond) s.passes = 1;                               // the other player can answer that
      else nextPhase(b, s);
      break;
    case "play": play(b, s, m.ref, m.targets, m.paid); break;
    case "use": use(b, s, m.ref, m.at, m.targets); break;
    case "attack": attackWith(turnOf(b, s), m.ref, m.target); break;
    case "defend": defendWith(s, m.ref, m.target); break;
    case "done": {
      const head = s.queue[0];
      if (head.t === "choose" && !head.chosen.length) s.steps--;                 // as for "pass": they might have had nothing to choose
      allChosen(b, s);
      break;
    }
    case "pass":
      // As if nobody had been asked: otherwise `steps` would tell the other player who could have answered.
      s.steps--;
      s.passes++;
      break;
    case "yes": accept(s); break;
    case "no": refuse(b, s); break;
    case "choose":
      if (s.queue[0].t === "target") chooseTarget(b, s, m.ref);
      else if (s.queue[0].t === "putBack") putBack(s, m.ref);
      else choose(s, m.ref);
      break;
    case "option": takeOption(s, m.at); break;
    case "hit": hit(s, m.ref); break;
    case "take": take(s, m.def); break;
    case "find": find(s, m.def); break;
    case "keep": keep(s); break;
    case "redraw": redraw(b, s); break;
    case "draw": {
      const p = takeDraw(s);
      putInHand(s, p, takeTop(s, p, m.def));
    }
  }
  settle(b, s, m.k !== "pass", unanswered);
  return s;
}

/**
 * Does what happens by itself, until a player or chance has to act or the game is over. `changed`:
 * something has changed since the rules that always apply were last checked. `unanswered`: as for `applyMove`.
 */
export function settle(b: Battle, s: BState, changed = true, unanswered?: { left: number }): void {
  while (!s.outcome) {
    if (changed) s._now = undefined;                                             // conditions may ask for life or resources, too
    if (++s.steps > STEPS_PER_TURN || s.stack.length > MOST_ON_STACK) {
      s.outcome = drawOutcome(2, "step-limit");
    } else if (s.queue.length) {
      if (needsSomebody(b, s, s.queue[0])) return;
      s.quiet = false;
      if (takeStep(b, s)) changed = true;
    } else {
      if (s.combat && !s.combat.attacks.length && !isHeld(s)) {
        endCombat(b, s);
        changed = true;
      }
      if (changed) {
        changed = false;
        checkRules(b, s);
        if (s.outcome || s.queue.length) continue;
      }
      if (s.triggers.length) lineUp(b, s);
      else if (s.stack.length || s.combat) {
        if (unanswered) {
          if (--unanswered.left < 0) return;
          s.passes = 0;
        } else if (asksForAnswer(b, s)) return;
        if (s.stack.length) resolve(b, s, nextUp(b, s));
        else nextCombatStep(turnOf(b, s));
        changed = true;
      } else if (staysInPhase(b, s)) return;
      else {
        nextPhase(b, s);
        changed = true;
      }
    }
  }
  s.queue = [];
}

/** Whether a player or chance has to act before the queue goes on. */
function needsSomebody(b: Battle, s: BState, head: Step): boolean {
  switch (head.t) {
    case "mulligan": return mayRedraw(b, s, head);
    case "putBack": case "target": case "offer": case "find": case "search": case "random": case "option": return true;
    case "draw": return holdsCards(s.sides[head.p]);
    case "choose": case "look": case "attack": case "defend": {
      const picks = picksOf(b, s, head);
      if (picks.length) s._legal = [...picks, ...endsOf(head)];
      return picks.length > 0;
    }
    default: return false;
  }
}

/**
 * Finds the next player who can do something in this phase, though nothing waits; false if there is none (any more). First
 * the active player: in a phase for playing cards or attacking they act until they leave it, or until all cards have attacked
 * together, if any can. A second one for playing cards offers nothing new if nothing has happened since the first, so it goes by. Then, if players can respond, the other.
 */
function staysInPhase(b: Battle, s: BState): boolean {
  const phase: PhaseDef | undefined = b.phases[s.phase];                          // none while the game is set up or the turn ends
  if (!phase) return false;
  if (s.passes === 0) {
    if (phase.combat) {
      if (!b.combat!.together) return true;
      const attacks = attackMoves(b, s);
      if (attacks.length) {
        s._attacks = attacks;
        return true;
      }
    }
    if (phase.act) return !s.quiet;
  }
  return phase.respond && canAnswer(b, s);
}

/** Takes the queue's head and does it. Says whether that changed anything. */
function takeStep(b: Battle, s: BState): boolean {
  const head = s.queue[0];
  if (head.t === "do") return perform(b, s);
  if (head.t === "draw") {                                                       // from an empty deck
    const p = takeDraw(s);
    new Doing(b, s, frame(p, playerRef(p))).emit("emptyDraw", playerRef(p));
  } else if (head.t === "pay") {
    const { item, cost } = head, { asks } = cost, { got } = item.f;
    if (got.length < asks.length) ask(b, s, asks[got.length], item.f, 0);
    else {
      s.queue.shift();
      payAndPutOnStack(b, s, item, cost, head.payment);
    }
  } else if (head.t === "mulligan") keep(s);                                      // they would have to put back all cards
  else if (head.t === "putAway") {
    s.queue.shift();
    if (s.stack.some(({ card, f }) => card && f.self === head.ref)) moveTo(b, s, head.ref, "discard");       // it may have moved itself
  } else allChosen(b, s);                                                        // nothing is left to choose
  return true;
}

/** The queue's head has all its cards. */
function allChosen(b: Battle, s: BState): void {
  const { t } = s.queue[0];
  chooseNoMore(s);
  if (t === "attack") attackersChosen(turnOf(b, s));
  else if (t === "defend") defendersChosen(s);
}

// ---------------------------------------------------------------------------------------------
// Effects, and what they set off

/** The steps that do a script, for each of these frames. */
function stepsOf(b: Battle, script: number, ...frames: Frame[]): Step[] {
  const { effects } = b.scripts[script];
  return effects.length && frames.length ? [{ t: "do", effects, at: 0, frames, turn: 0 }] : [];
}

/**
 * Does the effect at the queue's head, for one frame or for all, once all that it asks for is settled. What
 * it adds there comes before the rest. Says whether it happened.
 */
function perform(b: Battle, s: BState): boolean {
  const head = s.queue[0] as Extract<Step, { t: "do" }>, { effects, at, turn } = head;
  const { block, node, asks } = b.effects[effects[at]], several = head.frames.length > 1;
  let { frames } = head, did: boolean;
  const asking = asks.length ? frames.findIndex((f, i) => (several && block.together ? true : i === turn) && f.got.length < asks.length) : -1;
  if (asking >= 0) {
    ask(b, s, asks[frames[asking].got.length], frames[asking], asking);
    return false;
  }
  s.queue.shift();
  const waiting = s.queue.length;
  if (several && block.together) {
    const r = new DoingTogether(b, s, frames, node);
    block.run!(r);
    frames = r.frames;
    did = frames.some((f) => f.did);
  } else {
    const r = new Doing(b, s, frames[turn], node);
    block.run!(r);
    frames = several ? frames.map((f, i) => (i === turn ? r.f : f)) : [r.f];
    did = r.f.did;
  }
  if (asks.length) frames = frames.map((f) => ({ ...f, got: [] }));
  const more = !block.together && turn + 1 < frames.length;
  if (more || at + 1 < effects.length) {
    s.queue.splice(s.queue.length - waiting, 0, { t: "do", effects, at: more ? at : at + 1, frames, turn: more ? turn + 1 : 0 });
  }
  return did;
}

class Doing implements Run {
  constructor(readonly b: Battle, readonly s: BState, public f: Frame, readonly node: any = null) {}

  at(field: string): Ref[] {
    return refsOf(this.node[field], this.f, this.s, this.b);
  }

  num(field: string): number {
    return amountOf(this.node[field], this.f, this.s, this.b);
  }

  move(cards: Ref[], to: string, dies = false): (Ref | null)[] {
    const { b, s } = this;
    const goals = cards.map((ref) => (b.redirects && s.sides[s.cards[ref]!.owner].table.includes(ref) && abilitiesOf(b, s, ref).find((a) => a.leavesTo !== undefined)?.leavesTo) || to);
    for (const [i, ref] of cards.entries()) {                                    // before they lose the keywords that they were given
      const leaves = s.sides[s.cards[ref]!.owner].table.includes(ref);
      if (dies && goals[i] === to && (leaves || isInPlay(s, ref))) this.happens(leaves ? ["dies", "leaves"] : ["dies"], ref);
      else if (leaves) this.happens(["leaves"], ref);
    }
    return (to === "hand" ? cards : show(s, cards)).map((ref, i) => moveTo(b, s, ref, goals[i]));
  }

  emit(event: string, who: Ref, more: { amount?: number; other?: Ref } = {}): void {
    this.happens([event], who, more);
  }

  /** One thing that is all of these events: an ability that waits for several of them is set off once. */
  private happens(events: string[], who: Ref, more: { amount?: number; other?: Ref } = {}): void {
    const { b, s } = this, about = { that: more.other ?? who, n: more.amount ?? 0 };
    s._now = undefined;
    // A card's event sets off its own abilities; a player's event those of their cards, and the rules of the game.
    if (who < 0) this.setOff(b.triggers, events, { ...frame(playerOf(who), who), ...about }, 0);
    for (const ref of who < 0 ? inPlayOf(s, playerOf(who)) : [who]) {
      const { owner, order, paid } = s.cards[ref]!;
      for (const { triggers } of abilitiesOf(b, s, ref)) {
        const own = b.watches ? triggers.filter((rule) => !rule.who) : triggers;
        if (own.length) this.setOff(own, events, { ...frame(owner, ref), ...about, paid }, order);
      }
    }
    if (b.watches && who >= 0) this.tellOthers(events, who, about);
    s.happened = [...s.happened, ...events.map((event) => ({ event, who }))];
    s._now = undefined;                                                          // conditions may ask for what has happened
  }

  /** Sets off what waits for something to happen to cards like this one, on any card in play. */
  private tellOthers(events: string[], who: Ref, about: Pick<Frame, "that" | "n">): void {
    const { b, s } = this;
    for (const ref of inPlay(s)) {
      const { owner, order, paid } = s.cards[ref]!, f = { ...frame(owner, ref), ...about, paid };
      for (const { triggers } of abilitiesOf(b, s, ref)) {
        const watching = triggers.filter((rule) => rule.who && matches(b, s, who, rule.who, f));
        if (watching.length) this.setOff(watching, events, f, order);
      }
    }
  }

  private setOff(rules: TriggerDef[], now: string[], f: Frame, order: number): void {
    const { b, s } = this;
    for (const { events, firstEachTurn, when, who, script } of rules) {
      const counts = (ref: Ref) => (who ? ref >= 0 && !!s.cards[ref] && matches(b, s, ref, who, f) : isOwn(ref, f));
      if (!now.some((event) => events.includes(event)) || (firstEachTurn && s.happened.some((h) => events.includes(h.event) && counts(h.who)))) continue;
      if (when && !holds(when, f, s, b)) continue;
      s.triggers = [...s.triggers, { script, order, f }];
    }
  }

  next(effects: number[]): void {
    doNext(this.s, effects, this.f);
  }

  stack(item: StackItem): void {
    askForTarget(this.b, this.s, item);
  }

  done(it: Ref[] | number, happened = typeof it === "number" ? it > 0 : it.length > 0, now?: (Ref | null)[]): void {
    const { s, f } = this;
    if (typeof it === "number") this.f = { ...f, it: [], n: it, did: happened };
    else {
      const refs = now ? there(now) : it;
      this.f = { ...f, it: refs, hidden: hiddenFrom(s, refs, f.hidden), did: happened };
    }
  }
}

/** Does what no card does. */
const turnOf = (b: Battle, s: BState): Doing => new Doing(b, s, frame(s.active, playerRef(s.active)));

const there = (refs: (Ref | null)[]): Ref[] => refs.filter((ref) => ref !== null);

/** An effect that happens for several frames at the same moment. It deals with each card once, and "it" is for each frame what it meant. */
class DoingTogether extends Doing {
  private meant: Ref[][] = [];

  constructor(b: Battle, s: BState, public frames: Frame[], node: any) {
    super(b, s, frames[0], node);
  }

  override at(field: string): Ref[] {
    this.meant = this.frames.map((f) => refsOf(this.node[field], f, this.s, this.b));
    return [...new Set(this.meant.flat())];
  }

  override done(it: Ref[], _happened?: boolean, now: (Ref | null)[] = it): void {
    this.frames = this.frames.map((f, i) => {
      const own = now.filter((_, k) => this.meant[i].includes(it[k])), refs = there(own);
      return { ...f, it: refs, hidden: hiddenFrom(this.s, refs, f.hidden), did: own.length > 0 };
    });
  }
}

// ---------------------------------------------------------------------------------------------
// Playing cards, using abilities, and the stack

function play(b: Battle, s: BState, where: Ref, targets: Ref[], paid: string[] = []): void {
  const { def, owner } = s.cards[where]!, { ways, script, type, perTurn } = b.cards[def];
  const f = frame(owner, where), cost = costNow(b, s, ways.find((way) => way.paid.join() === paid.join())!.cost, f), payment = paymentOf(b, s, owner, cost, f);
  let ref = where;
  if (playedFrom(s, owner, where) === undefined) ref = takeFromHand(s, where);
  else takeOut(s, ref);
  change(s, ref, { given: [], paid });                                           // being allowed to play it is over
  if (perTurn !== undefined) s.sides[owner].played = { ...s.sides[owner].played, [type]: (s.sides[owner].played[type] ?? 0) + 1 };
  payFor(b, s, { script, f: { ...frame(owner, ref), paid, targets: targets.map((t) => [t]) }, card: true }, cost, payment);
}

function use(b: Battle, s: BState, card: Ref, at: number, targets: Ref[]): void {
  const { cost, script, from, atOnce } = abilitiesOf(b, s, card).flatMap((a) => a.uses)[at], [ref] = from === "hand" ? show(s, [card]) : [card];
  const { owner, paid } = s.cards[ref]!;
  payFor(b, s, { script, f: { ...frame(owner, ref), paid, targets: targets.map((t) => [t]) }, card: false, ...(from && !cost.discard && { from }), ...(atOnce && { atOnce }) }, cost, paymentOf(b, s, owner, cost, frame(owner, ref)));
}

/** At once, unless there is something to choose for it. */
function payFor(b: Battle, s: BState, item: StackItem, cost: Cost, payment: Payment): void {
  if (cost.asks.length) s.queue.push({ t: "pay", item, cost, payment });
  else payAndPutOnStack(b, s, item, cost, payment);
}

/** What nobody can answer never waits there: it happens before all that does. */
function payAndPutOnStack(b: Battle, s: BState, item: StackItem, cost: Cost, payment: Payment): void {
  const r = new Doing(b, s, item.f);
  pay(r, cost, payment);
  const next = item.f.got.length ? { ...item, f: { ...r.f, got: [] } } : item;
  if (next.atOnce) return resolve(b, s, next);                                   // whoever used it goes on with what they were asked for
  putOnStack(s, next);
  if (item.card && b.asksPlayed) r.emit("played", item.f.self);
  if (item.card && b.cards[s.cards[item.f.self]!.def].atOnce) resolve(b, s, next);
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
  const { script, f, follows } = first;
  askForTarget(b, s, { script, f, card: false, ...(follows && { follows }) });
}

/** Asks for the next target of an ability that was set off; an effect for which there is none does without. With the last one it goes on the stack, unless there is a target for none of them. */
function askForTarget(b: Battle, s: BState, item: StackItem): void {
  const { f } = item, { targets } = b.scripts[item.script];
  if (f.targets.length < targets.length) {
    if (targetsFor(b, s, item).length) s.queue.unshift({ t: "target", item });
    else askForTarget(b, s, { ...item, f: { ...f, targets: [...f.targets, []] } });
  } else if (!targets.length || f.targets.some((refs) => refs.length)) putOnStack(s, item);
}

function chooseTarget(b: Battle, s: BState, ref: Ref): void {
  const { item } = s.queue.shift() as Extract<Step, { t: "target" }>;
  askForTarget(b, s, { ...item, f: { ...item.f, targets: [...item.f.targets, [ref]] } });
}

/** Finds the next player who can answer what is on the stack, or the attacks; false if there is none (any more). */
function asksForAnswer(b: Battle, s: BState): boolean {
  const phase: PhaseDef | undefined = b.phases[s.phase];                          // none while the game is set up or the turn ends
  if (b.responses && (phase?.act || phase?.combat || phase?.respond) && canAnswer(b, s)) return true;
  s.passes = 0;
  return false;
}

/** Finds the next player who can answer: the active player first, then the other, unless they have passed. */
function canAnswer(b: Battle, s: BState): boolean {
  for (; s.passes < 2; s.passes++) {
    const moves = actions(b, s, answerer(s), true);
    if (moves.length) {
      s._legal = [...moves, { k: "pass" }];
      return true;
    }
  }
  return false;
}

/** This happens, which is on the stack, unless it had targets and all of them are gone, its card has left the hand or the discard pile where it was used, or what it needs isn't true any more. */
function resolve(b: Battle, s: BState, item: StackItem): void {
  const { self } = item.f, { targets, when } = b.scripts[item.script];
  const left = targets.map((pick, slot) => {
    const options = optionsOf(pick, item.f, s, b);
    return item.f.targets[slot].filter((ref) => options.includes(ref));
  });
  const gone = left.length > 0 && left.every((refs) => !refs.length);
  const missing = !!item.from && !s.sides[item.f.you][item.from].includes(self);
  const off = gone || missing || (!!when && !holds(when, item.f, s, b));                     // the effects don't happen
  const staysUntilDone = item.card && b.cards[s.cards[self]!.def].goesTo === "discard";
  if (!staysUntilDone || off) takeOffStack(s, item);
  if (off) {
    if (item.card) moveTo(b, s, self, "discard");
    return;
  }
  const f = { ...item.f, targets: left };
  if (item.card && !staysUntilDone) {
    enter(b, s, self);
    new Doing(b, s, f).emit("enters", self);
  }
  s.queue.push(...stepsOf(b, item.script, f));
  if (staysUntilDone) s.queue.push({ t: "putAway", ref: self });
}

// ---------------------------------------------------------------------------------------------
// Draws

/** One card less to draw for the queue's head; gives whose. */
function takeDraw(s: BState): Player {
  const { p, n } = s.queue.shift() as Extract<Step, { t: "draw" }>;
  queueDraws(s, p, n - 1, true);
  return p;
}

/** Who has redrawn more often than they have cards couldn't put one back for each time. */
const mayRedraw = (b: Battle, s: BState, { p, n }: Extract<Step, { t: "mulligan" }>): boolean => b.redraw === "once" || n < s.sides[p].hand.length;

/** The queue's head is done redrawing. */
function keep(s: BState): void {
  const { p, n } = s.queue.shift() as Extract<Step, { t: "mulligan" }>;
  if (n) s.queue.unshift({ t: "putBack", p, n: Math.min(n, s.sides[p].hand.length), from: 0 });
}

/** The hand of the queue's head goes back into the deck, and as many cards are drawn. */
function redraw(b: Battle, s: BState): void {
  const { p, n } = s.queue.shift() as Extract<Step, { t: "mulligan" }>, side = s.sides[p], { hand } = side;
  if (b.redraw === "putBack") s.queue.unshift({ t: "mulligan", p, n: n + 1 });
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
  s.passes = 0;
  s.attacked = false;
  if (b.emptiesWithPhase && s.turn > 0) for (const side of s.sides) side.resources = b.noResources;
  // The rules see what has ended before the next turn begins. What they set off may give such changes again: these end, too.
  if (s.phase >= b.phases.length - 1 && (endOfTurn(s) || s.phase < b.phases.length)) {
    s.phase = b.phases.length;
    return;
  }
  if (s.turn === 0 || s.phase === b.phases.length) {
    if (s.turn >= b.maxTurns) {
      s.outcome = drawOutcome(2, "turn-limit");
      return;
    }
    startTurn(b, s);
  } else s.phase++;
  const due = s.later.filter(({ phase }) => phase === s.phase);
  if (due.length) {
    s.later = s.later.filter(({ phase }) => phase !== s.phase);
    s.triggers = [...s.triggers, ...due.map(({ script, f }): Trigger => ({ script, f, order: 0, follows: true }))];
  }
  const { script, first = script } = b.phases[s.phase];
  s.queue.push(...stepsOf(b, s.turn === 1 ? first : script, frame(s.active, playerRef(s.active))));
}

/** What was given until the end of the turn is over. Says whether there was anything. */
function endOfTurn(s: BState): boolean {
  const ends = ({ until = Infinity }: Given) => until <= s.turn;
  let any = false;
  s.cards.forEach((card, ref) => {                                               // some are in zones out of play
    if (!card?.given.some(ends)) return;
    change(s, ref, { given: card.given.filter((g) => !ends(g)) });
    any = true;
  });
  return any;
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
  for (const side of s.sides) side.played = NONE_PLAYED;
}

/** Ends the game if somebody has lost; otherwise queues what must happen as soon as something is true. */
function checkRules(b: Battle, s: BState): void {
  const first = lossOf(b, s, 0), second = lossOf(b, s, 1);
  if (first && second) s.outcome = drawOutcome(2, "both-lose");
  else if (first || second) s.outcome = winOutcome(2, first ? 1 : 0, (first ?? second)!);
  if (s.outcome) return;
  const cards = inPlay(s), players = [frame(0, playerRef(0)), frame(1, playerRef(1))];
  for (const rule of b.asSoonAs) queueStanding(b, s, rule, cards, players);       // in a rule of the game, "you" is the card's owner
  for (const source of cards) {
    for (const { asSoonAs } of abilitiesOf(b, s, source)) for (const rule of asSoonAs) {
      const { owner, paid } = s.cards[source]!, f = { ...frame(owner, source), paid };
      queueStanding(b, s, rule, cards, [f, f]);
    }
  }
}

/** Why p has lost, if they have. */
function lossOf(b: Battle, s: BState, p: Player): string | undefined {
  const f = frame(p, playerRef(p));
  for (const { reason, when } of b.loses) if (holds(when, f, s, b)) return reason;
}

/** Queues what a rule does for all cards that it finds, so that those it destroys die at the same moment. `by`: the frame for each owner's cards. */
function queueStanding(b: Battle, s: BState, { each, script }: StandingDef, cards: Ref[], by: Frame[]): void {
  const frames: Frame[] = [];
  for (const ref of each.zones ? searchedBy(s, each) : cards) {
    const f = by[s.cards[ref]!.owner];
    if (matches(b, s, ref, each, f)) frames.push({ ...f, that: ref, it: [ref] });
  }
  s.queue.push(...stepsOf(b, script, ...frames));
}
