import { drawOutcome, winOutcome, type Game } from "../../core/game.js";
import { compileBattle, notBuilt, type Battle, type PhaseDef } from "./compile.js";
import type { BattleRules } from "./format.js";
import { determinize, observe } from "./hidden.js";
import { actorOf, chanceKey, chanceWeights, legalMoves, moveText } from "./moves.js";
import {
  change, copy, counted, emptyState, frame, newCard, playerRef, putInHand,
  type BMove, type BState, type Frame, type Player, type Step,
} from "./state.js";
import { holds, inPlay, matches, refsOf } from "./values.js";

/**
 * The engine of the `battle` family. Everything automatic goes through one loop (`settle`), which
 * runs after every move until a player or chance has to act. What waits to be done stands in one
 * queue; when that is empty, the rules that always apply are checked, and then the turn goes on.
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
    legalMoves,
    chanceWeights,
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
  for (const p of [0, 1] as const) addDraws(s, p, b.openingHands[p]);
  if (b.redraw) s.queue.push({ t: "mulligan", p: 0 }, { t: "mulligan", p: 1 });
  settle(b, s);
  return s;
}

function applyMove(b: Battle, before: BState, m: BMove): BState {
  const s = copy(before);
  if (m.k === "leave") {
    if (b.phases[s.phase].act) s.quiet = true;
    nextPhase(b, s);
  } else {
    s.quiet = false;
    const { p } = s.queue[0] as Extract<Step, { p: Player }>;
    if (m.k === "draw") {
      takeDraw(s);
      s.sides[p].deck = counted(s.sides[p].deck, m.def, -1);
      putInHand(s, p, newCard(s, p, m.def, 1 << p));
    } else {
      s.queue.shift();
      if (m.k === "redraw") redraw(s, p);
    }
  }
  settle(b, s);
  return s;
}

/** Does what happens by itself, until a player or chance has to act or the game is over. */
export function settle(b: Battle, s: BState): void {
  while (!s.outcome) {
    if (++s.steps > STEPS_PER_TURN) {
      s.outcome = drawOutcome(2, "step-limit");
    } else if (s.queue.length) {
      if (needsSomebody(s, s.queue[0])) return;
      s.quiet = false;
      takeStep(b, s);
    } else {
      checkRules(b, s);
      if (s.outcome) break;
      if (s.phase >= 0 && canAct(b.phases[s.phase], s)) return;
      nextPhase(b, s);
    }
  }
  s.queue = [];
}

const needsSomebody = (s: BState, head: Step): boolean =>
  head.t === "mulligan" || (head.t === "draw" && s.sides[head.p].deck.some((n) => n > 0));

/** A second phase for playing cards offers nothing new if nothing has happened since the first. */
const canAct = (phase: PhaseDef, s: BState): boolean => phase.combat || (phase.act && !s.quiet);

/** Takes the queue's head and does it. */
function takeStep(b: Battle, s: BState): void {
  const head = s.queue[0];
  if (head.t === "draw") {                                                       // from an empty deck
    takeDraw(s);
    s.happened = [...s.happened, { event: "emptyDraw", who: playerRef(head.p) }];
  } else if (head.t === "do") {
    s.queue.shift();
    if (head.at + 1 < head.effects.length) s.queue.unshift({ ...head, at: head.at + 1 });
    perform(b, s, head.effects[head.at], head.f);
  }
}

function perform(b: Battle, s: BState, effect: number, f: Frame): void {
  const { word, node } = b.effects[effect];
  if (word === "ready") {
    for (const ref of refsOf(node.ready, f, s, b)) change(s, ref, { ready: true });
  } else if (word === "draw") {
    addDraws(s, f.you, node.draw, true);
  } else {
    throw notBuilt(word);
  }
}

// ---------------------------------------------------------------------------------------------
// Draws

function addDraws(s: BState, p: Player, n: number, first = false): void {
  if (n > 0) s.queue[first ? "unshift" : "push"]({ t: "draw", p, n });
}

/** One card less to draw for the queue's head. */
function takeDraw(s: BState): void {
  const { p, n } = s.queue.shift() as Extract<Step, { t: "draw" }>;
  addDraws(s, p, n - 1, true);
}

/** The hand goes back into the deck, and as many cards are drawn. */
function redraw(s: BState, p: Player): void {
  const side = s.sides[p], { hand } = side;
  for (const ref of hand) {
    side.deck = counted(side.deck, s.cards[ref]!.def, 1);
    s.cards[ref] = null;
  }
  side.hand = [];
  addDraws(s, p, hand.length, true);
}

// ---------------------------------------------------------------------------------------------
// The turn, and the rules that always apply

function nextPhase(b: Battle, s: BState): void {
  if (s.turn === 0 || s.phase === b.phases.length - 1) {
    if (s.turn >= b.maxTurns) {
      s.outcome = drawOutcome(2, "turn-limit");
      return;
    }
    startTurn(b, s);
  }
  s.phase++;
  const effects = b.phases[s.phase].do;
  if (effects.length) s.queue.push({ t: "do", effects, at: 0, f: frame(s.active, playerRef(s.active)) });
}

function startTurn(b: Battle, s: BState): void {
  s.turn++;
  s.active = (s.turn - 1) % 2 as Player;
  s.phase = -1;
  s.quiet = false;
  s.steps = 0;
  s.happened = [];
  const before = Math.floor((s.turn - 1) / 2);                                    // turns this player has had
  const resources = { ...b.noResources };
  for (const { kind, first, growsBy, max } of b.income) resources[kind] = Math.min(max, first + growsBy * before);
  s.sides[s.active].resources = resources;
}

function checkRules(b: Battle, s: BState): void {
  const reasonFor = (p: Player) => b.loses.find(({ when }) => holds(when, frame(p, playerRef(p)), s, b))?.reason;
  const first = reasonFor(0), second = reasonFor(1);
  if (first && second) s.outcome = drawOutcome(2, "both-lose");
  else if (first || second) s.outcome = winOutcome(2, first ? 1 : 0, (first ?? second)!);
  else {
    const f = frame(s.active, playerRef(s.active));
    if (b.asSoonAs.some((filter) => inPlay(s).some((ref) => matches(b, s, ref, filter, f)))) throw notBuilt("asSoonAs");
  }
}
