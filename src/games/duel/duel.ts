import {
  results, type CardFace, type CardRef, type Game, type MoveAnchors, type Outcome, type PlayerId, type ZonesView,
} from "../../core/game.js";
import { shuffle, type Rng } from "../../core/rng.js";
import {
  ACTION_TARGETS, KEYWORDS, isChosen, isRandom,
  type Card, type Count, type DuelRules, type Effect, type Keyword, type TargetSel,
} from "./rules.js";

/**
 * Engine for the `duel` family, driven by a DuelRules object.
 *
 * Everything that happens without a decision goes through one **step queue**: opening
 * draws, mulligan decisions, turn starts and ends, card effects, triggers, attacks. The
 * head of the queue decides who acts: a draw or a random target is a chance node, a
 * mulligan is that player's decision, and an empty queue means the active player's main
 * phase (or, in `blocks` combat, the defender's blocks). Effects resolve depth-first:
 * triggers caused by a step (deaths) resolve right after it.
 *
 * A deck is a multiset (counts per card), so a draw is one chance ply over the remaining
 * cards weighted by count, and there is no deck order to hide. Observations merge the
 * opponent's hand and deck into one multiset (open decklists).
 */

const KW = Object.fromEntries(KEYWORDS.map((k, i) => [k, 1 << i])) as Record<Keyword, number>;

export interface Unit {
  uid: number;
  card: number;
  /** Attack and health after permanent buffs; `hp` is the health left. */
  atk: number;
  hp: number;
  maxHp: number;
  /** Keyword bits (base + permanent grants). */
  kw: number;
  /** Until the end of the turn. */
  tAtk: number;
  tHp: number;
  tKw: number;
  /** Entered play since its controller's last turn start. */
  sick: boolean;
  /** Attacked (or moved) this turn. */
  used: boolean;
  shield: boolean;
  /** lanes: its lane; otherwise -1. */
  lane: number;
}

export interface Side {
  life: number;
  /** Card indices, sorted. Empty for the opponent in an observation. */
  hand: number[];
  handCount: number;
  /** Copies left per card index. In an observation, the opponent's hand and deck together. */
  deck: number[];
  deckCount: number;
  /** targets / blocks: in play order; lanes: sorted by lane. */
  board: Unit[];
  /** Resources in play and unspent this turn, per colour slot (0 = colourless). */
  res: number[];
  avail: number[];
  resPlays: number;
  fatigue: number;
  /** Cards in the discard pile. */
  grave: number;
}

/** A player (uid -1) or one of their units. */
export interface Ref { p: PlayerId; uid: number }

export type Step =
  | { t: "draw"; p: PlayerId }
  | { t: "discard"; p: PlayerId }
  | { t: "mulligan"; p: PlayerId }
  | { t: "turnStart" }
  | { t: "turnEnd" }
  /** Expands into the effects of every unit of `p` with this trigger, when it resolves. */
  | { t: "triggers"; on: "turnStart" | "turnEnd"; p: PlayerId }
  /** Effect `i` of `card`, controlled by `p`, from unit `uid` (-1: a spell). */
  | { t: "eff"; card: number; i: number; p: PlayerId; uid: number; lane: number; target?: Ref }
  /** A unit attacks: a chosen target (targets), or the lane across (lanes). */
  | { t: "strike"; uid: number; target?: Ref }
  /** blocks: resolve the declared attack. */
  | { t: "combat" }
  /** lanes, automatic: every ready unit of the active player attacks. */
  | { t: "laneAttacks" };

export type Phase = "main" | "declare" | "block";

export interface DState {
  sides: Side[];
  /** Turns started so far (1 = the first player's first turn). */
  turn: number;
  active: PlayerId;
  phase: Phase;
  queue: Step[];
  /** blocks: declared attackers (uids) and blocks [blocker, attacker]. */
  attackers: number[];
  blocks: [number, number][];
  /** blocks: board index of the last attacker declared / blocker assigned (moves go in board order). */
  lastIdx: number;
  combatDone: boolean;
  nextUid: number;
  ply: number;
  outcome: Outcome | null;
  /** In an observation: whose view this is. */
  observer?: PlayerId;
  _legal?: DMove[];
}

export type DMove =
  | { k: "draw"; c: number }
  | { k: "lose"; c: number }
  | { k: "pick"; t: Ref }
  | { k: "keep" }
  | { k: "mull" }
  | { k: "play"; c: number; t?: Ref; lane?: number }
  | { k: "res"; c: number }
  | { k: "atk"; u: number; t?: Ref }
  | { k: "go" }
  | { k: "block"; b: number; a: number }
  | { k: "done" }
  | { k: "move"; u: number; lane: number }
  | { k: "end" };

/** A card compiled for play: costs per colour slot, keyword bits, effects with resolved targets. */
interface CardInfo {
  name: string;
  type: Card["type"];
  cost: number;
  /** Required resources per colour slot (index 0 unused). */
  needs: number[];
  /** Colour slot it produces as a resource. */
  produces: number;
  attack: number;
  health: number;
  kw: number;
  effects: (Effect & { target: TargetSel })[];
  /** The card's chosen-target selector, if any (one per card). */
  chosen: TargetSel | null;
  text: string;
}

export class Duel implements Game<DState, DMove, DState> {
  readonly family = "duel";
  readonly name: string;
  readonly numPlayers = 2;
  readonly cards: CardInfo[];
  readonly cardIndex: Map<string, number>;
  /** Colour slot names: 0 = colourless, then resources.colours. */
  readonly slots: string[];
  private readonly lanes: boolean;
  private readonly boardMax: number;

  constructor(readonly rules: DuelRules) {
    this.name = rules.name;
    this.slots = ["", ...rules.resources.colours];
    const names = Object.keys(rules.cards);
    this.cardIndex = new Map(names.map((n, i) => [n, i]));
    this.cards = names.map((n) => this.compile(n, rules.cards[n]));
    this.lanes = rules.combat.model === "lanes";
    this.boardMax = this.lanes ? rules.combat.lanes : rules.combat.boardSize;
  }

  private compile(name: string, c: Card): CardInfo {
    const needs = this.slots.map((col) => (col ? c.needs[col] ?? 0 : 0));
    const colour = c.colour ?? Object.keys(c.needs)[0];
    const effects = c.effects.map((e) => ({ ...e, target: e.target ?? ACTION_TARGETS[e.do].default }));
    let kw = 0;
    for (const k of c.keywords) kw |= KW[k];
    const info: CardInfo = {
      name, type: c.type, cost: c.type === "resource" ? 0 : c.cost, needs, produces: colour ? this.slots.indexOf(colour) : 0,
      attack: c.attack, health: c.health, kw, effects,
      chosen: effects.find((e) => isChosen(e.target))?.target ?? null, text: "",
    };
    info.text = describeCard(info, c.keywords);
    return info;
  }

  // -------------------------------------------------------------------------------------
  // Setup and flow

  initialState(): DState {
    const r = this.rules;
    const side = (p: PlayerId): Side => {
      const deck = new Array<number>(this.cards.length).fill(0);
      let count = 0;
      for (const [card, k] of Object.entries(r.decks[r.seats[p]])) {
        deck[this.cardIndex.get(card)!] += k;
        count += k;
      }
      const res = new Array<number>(this.slots.length).fill(0);
      res[0] = r.resources.start;
      return {
        life: r.life, hand: [], handCount: 0, deck, deckCount: count, board: [], res, avail: res.slice(),
        resPlays: 0, fatigue: 0, grave: 0,
      };
    };
    const queue: Step[] = [];
    for (let i = 0; i < r.startingHand; i++) queue.push({ t: "draw", p: 0 });
    for (let i = 0; i < r.startingHand + r.secondPlayerExtraCards; i++) queue.push({ t: "draw", p: 1 });
    if (r.mulligan !== "none") queue.push({ t: "mulligan", p: 0 }, { t: "mulligan", p: 1 });
    queue.push({ t: "turnStart" });
    const s: DState = {
      sides: [side(0), side(1)], turn: 0, active: 0, phase: "main", queue, attackers: [], blocks: [], lastIdx: -1,
      combatDone: false, nextUid: 1, ply: 0, outcome: null,
    };
    this.settle(s);
    return s;
  }

  actor(s: DState): PlayerId | "chance" | null {
    if (s.outcome) return null;
    const h = s.queue[0];
    if (!h) return s.phase === "block" ? 1 - s.active : s.active;
    if (h.t === "mulligan") return h.p;
    return "chance"; // a draw, a random discard, or a random target (settle leaves nothing else at the head)
  }

  legalMoves(s: DState): DMove[] {
    if (s.outcome) return [];
    if (s._legal) return s._legal;
    const h = s.queue[0];
    let out: DMove[];
    if (!h) out = s.phase === "main" ? this.mainMoves(s) : s.phase === "declare" ? this.declareMoves(s) : this.blockMoves(s);
    else if (h.t === "mulligan") out = [{ k: "keep" }, { k: "mull" }];
    else if (h.t === "draw") out = cardsIn(s.sides[h.p].deck).map((c) => ({ k: "draw", c }));
    else if (h.t === "discard") out = distinct(s.sides[h.p].hand).map((c) => ({ k: "lose", c }));
    else if (h.t === "eff") out = this.candidates(s, h, h.p).map((t) => ({ k: "pick", t }));
    else throw new Error(`duel: unexpected step ${h.t} at the queue head`);
    return (s._legal = out);
  }

  chanceWeights(s: DState): number[] {
    const h = s.queue[0];
    const moves = this.legalMoves(s);
    if (h?.t === "draw") return moves.map((m) => s.sides[h.p].deck[(m as { c: number }).c]);
    if (h?.t === "discard") return moves.map((m) => countOf(s.sides[h.p].hand, (m as { c: number }).c));
    return moves.map(() => 1);
  }

  /**
   * One stream per player and kind: a seed fixes each player's n-th draw (their deck order),
   * whatever the other player does. Random discards and random effect targets depend on the
   * position anyway, so they get streams of their own that can't shift the draws.
   */
  chanceKey(s: DState): string {
    const h = s.queue[0];
    if (h?.t === "draw") return `draw:${h.p}`;
    if (h?.t === "discard") return `discard:${h.p}`;
    return `effect:${h?.t === "eff" ? h.p : ""}`;
  }

  applyMove(s0: DState, m: DMove): DState {
    const s = clone(s0);
    s.ply++;
    const a = s.active, me = s.sides[a];
    switch (m.k) {
      case "draw": {
        const h = s.queue.shift() as { t: "draw"; p: PlayerId };
        const side = s.sides[h.p];
        side.deck[m.c]--;
        side.deckCount--;
        if (side.handCount >= this.rules.maxHand) side.grave++;
        else addToHand(side, m.c);
        break;
      }
      case "lose": {
        const h = s.queue.shift() as { t: "discard"; p: PlayerId };
        removeFromHand(s.sides[h.p], m.c);
        s.sides[h.p].grave++;
        break;
      }
      case "pick": {
        const h = s.queue.shift() as Extract<Step, { t: "eff" }>;
        this.applyEffect(s, { ...h, target: m.t });
        break;
      }
      case "keep":
        s.queue.shift();
        break;
      case "mull": {
        const h = s.queue.shift() as { t: "mulligan"; p: PlayerId };
        const side = s.sides[h.p];
        const n = Math.max(0, side.handCount - (this.rules.mulligan === "minusOne" ? 1 : 0));
        for (const c of side.hand) side.deck[c]++;
        side.deckCount += side.handCount;
        side.hand = [];
        side.handCount = 0;
        s.queue.unshift(...Array.from({ length: n }, () => ({ t: "draw" as const, p: h.p })));
        break;
      }
      case "play": {
        const info = this.cards[m.c];
        removeFromHand(me, m.c);
        if (info.type === "resource") {
          this.addResource(me, info.produces);
          me.resPlays++;
          break;
        }
        this.pay(me, info);
        const steps: Step[] = [];
        let uid = -1, lane = -1;
        if (info.type === "unit") {
          const u = this.newUnit(s, m.c, m.lane ?? -1);
          this.place(me, u);
          uid = u.uid;
          lane = u.lane;
        } else {
          me.grave++;
        }
        info.effects.forEach((e, i) => {
          if (e.on !== "play") return;
          steps.push({ t: "eff", card: m.c, i, p: a, uid, lane, target: isChosen(e.target) ? m.t : undefined });
        });
        s.queue.unshift(...steps);
        break;
      }
      case "res":
        removeFromHand(me, m.c);
        this.addResource(me, this.cards[m.c].produces);
        me.resPlays++;
        break;
      case "atk": {
        const u = me.board.find((x) => x.uid === m.u)!;
        if (this.rules.combat.model === "blocks") {
          s.attackers.push(u.uid);
          s.lastIdx = me.board.indexOf(u);
          s.phase = "declare";
          break;
        }
        u.used = true;
        s.queue.unshift(...this.attackTriggers(a, u), { t: "strike", uid: u.uid, target: m.t });
        break;
      }
      case "go":
        s.queue.unshift(...s.attackers.flatMap((uid) => this.attackTriggers(a, me.board.find((x) => x.uid === uid)!)));
        s.phase = "block";
        s.lastIdx = -1;
        break;
      case "block": {
        const def = s.sides[1 - a];
        s.blocks.push([m.b, m.a]);
        s.lastIdx = def.board.findIndex((x) => x.uid === m.b);
        break;
      }
      case "done":
        s.queue.unshift({ t: "combat" });
        break;
      case "move": {
        const u = me.board.find((x) => x.uid === m.u)!;
        u.lane = m.lane;
        u.used = true;
        me.board.sort((x, y) => x.lane - y.lane);
        break;
      }
      case "end": {
        const steps: Step[] = [];
        if (this.lanes && this.rules.combat.laneAttack === "automatic") steps.push({ t: "laneAttacks" });
        steps.push({ t: "triggers", on: "turnEnd", p: a }, { t: "turnEnd" });
        s.queue.unshift(...steps);
        break;
      }
    }
    this.afterStep(s);
    this.settle(s);
    return s;
  }

  outcome(s: DState): Outcome | null {
    return s.outcome;
  }

  /** Resolve queue steps until a chance node or a decision is reached (or the game ends). */
  private settle(s: DState): void {
    for (let guard = 0; guard < 5000; guard++) {
      if (s.outcome) { s.queue = []; return; }
      const h = s.queue[0];
      if (!h) {
        if (s.phase === "block" && !this.blockMoves(s).some((m) => m.k === "block")) {
          s.queue.push({ t: "combat" });
          continue;
        }
        return;
      }
      switch (h.t) {
        case "mulligan":
          return;
        case "draw":
          if (s.sides[h.p].deckCount > 0) return;
          s.queue.shift();
          this.emptyDraw(s, h.p);
          break;
        case "discard":
          if (s.sides[h.p].handCount > 0) return;
          s.queue.shift();
          break;
        case "eff": {
          const e = this.cards[h.card].effects[h.i];
          if (isRandom(e.target) && !h.target) {
            if (e.if && !this.condition(s, h.p, e.if)) { s.queue.shift(); break; }
            const c = this.candidates(s, h, h.p);
            if (c.length > 1) return; // a chance node
            s.queue.shift();
            if (c.length === 1) this.applyEffect(s, { ...h, target: c[0] });
            break;
          }
          s.queue.shift();
          this.applyEffect(s, h);
          break;
        }
        case "turnStart":
          s.queue.shift();
          this.turnStart(s);
          break;
        case "turnEnd":
          s.queue.shift();
          this.turnEnd(s);
          break;
        case "triggers": {
          s.queue.shift();
          const steps: Step[] = [];
          for (const u of s.sides[h.p].board) {
            this.cards[u.card].effects.forEach((e, i) => {
              if (e.on === h.on) steps.push({ t: "eff", card: u.card, i, p: h.p, uid: u.uid, lane: u.lane });
            });
          }
          s.queue.unshift(...steps);
          break;
        }
        case "strike":
          s.queue.shift();
          this.strike(s, h.uid, h.target);
          break;
        case "combat":
          s.queue.shift();
          this.combat(s);
          break;
        case "laneAttacks": {
          s.queue.shift();
          const steps: Step[] = [];
          for (const u of s.sides[s.active].board) {
            if (!this.canAttack(u)) continue;
            u.used = true;
            steps.push(...this.attackTriggers(s.active, u), { t: "strike", uid: u.uid });
          }
          s.queue.unshift(...steps);
          break;
        }
      }
      this.afterStep(s);
    }
    // Effects that keep triggering each other: end the game rather than hang.
    s.outcome = { scores: [0.5, 0.5], reason: "effect-loop" };
    s.queue = [];
  }

  private turnStart(s: DState): void {
    const r = this.rules;
    s.turn++;
    if (s.turn > r.maxTurns) {
      s.outcome = { scores: [0.5, 0.5], reason: "turn-limit" };
      return;
    }
    const a = (s.turn - 1) % 2;
    s.active = a;
    s.phase = "main";
    s.attackers = [];
    s.blocks = [];
    s.lastIdx = -1;
    s.combatDone = false;
    const me = s.sides[a];
    for (const u of me.board) { u.sick = false; u.used = false; }
    me.resPlays = 0;
    if (r.resources.gainPerTurn) me.res[0] += Math.min(r.resources.gainPerTurn, r.resources.max - total(me.res));
    me.avail = me.res.slice();
    if (s.turn === 2) me.avail[0] += r.secondPlayerFirstTurnResource;
    const steps: Step[] = [{ t: "triggers", on: "turnStart", p: a }];
    if (!(s.turn === 1 && r.firstPlayerSkipsDraw)) steps.push({ t: "draw", p: a });
    s.queue.unshift(...steps);
  }

  private turnEnd(s: DState): void {
    for (const side of s.sides) {
      for (const u of side.board) {
        u.tAtk = 0;
        u.tKw = 0;
        if (u.tHp) { u.maxHp -= u.tHp; u.hp = Math.min(u.hp, u.maxHp); u.tHp = 0; }
        if (this.rules.combat.unitsHealEachTurn) u.hp = u.maxHp;
      }
    }
    s.queue.unshift({ t: "turnStart" });
  }

  private emptyDraw(s: DState, p: PlayerId): void {
    const rule = this.rules.emptyDeck;
    if (rule === "lose") s.outcome = { scores: p === 0 ? [0, 1] : [1, 0], reason: "deck-out" };
    else if (rule === "fatigue") {
      const side = s.sides[p];
      side.fatigue++;
      side.life -= side.fatigue;
    }
  }

  /** After any step: remove dead units (queueing their death effects first), then check life totals. */
  private afterStep(s: DState): void {
    if (s.outcome) return;
    const deaths: Step[] = [];
    for (const p of [s.active, 1 - s.active]) {
      const side = s.sides[p];
      if (!side.board.some((u) => u.hp <= 0)) continue;
      side.board = side.board.filter((u) => {
        if (u.hp > 0) return true;
        side.grave++;
        this.cards[u.card].effects.forEach((e, i) => {
          if (e.on === "death") deaths.push({ t: "eff", card: u.card, i, p, uid: u.uid, lane: u.lane });
        });
        return false;
      });
    }
    s.queue.unshift(...deaths);
    const [l0, l1] = [s.sides[0].life, s.sides[1].life];
    if (l0 <= 0 || l1 <= 0) {
      s.outcome = l0 <= 0 && l1 <= 0 ? { scores: [0.5, 0.5], reason: "both-dead" }
        : { scores: l0 <= 0 ? [0, 1] : [1, 0], reason: "life" };
    }
  }

  // -------------------------------------------------------------------------------------
  // Units, resources, combat

  private newUnit(s: DState, card: number, lane: number): Unit {
    return this.createUnit(card, s.nextUid++, lane);
  }

  /** A fresh unit of a card (sick, undamaged), e.g. to set up positions in tests. */
  createUnit(card: number | string, uid: number, lane = -1): Unit {
    const idx = typeof card === "number" ? card : this.cardIndex.get(card);
    if (idx === undefined) throw new Error(`duel: unknown card "${card}"`);
    const c = this.cards[idx];
    return {
      uid, card: idx, atk: c.attack, hp: c.health, maxHp: c.health, kw: c.kw, tAtk: 0, tHp: 0, tKw: 0,
      sick: true, used: false, shield: (c.kw & KW.shield) !== 0, lane,
    };
  }

  private place(side: Side, u: Unit): void {
    side.board.push(u);
    if (this.lanes) side.board.sort((x, y) => x.lane - y.lane);
  }

  private freeLanes(side: Side): number[] {
    const taken = new Set(side.board.map((u) => u.lane));
    return Array.from({ length: this.boardMax }, (_, l) => l).filter((l) => !taken.has(l));
  }

  private has(u: Unit, k: Keyword): boolean {
    return ((u.kw | u.tKw) & KW[k]) !== 0;
  }

  attackOf(u: Unit): number {
    return Math.max(0, u.atk + u.tAtk);
  }

  private canAttack(u: Unit): boolean {
    return !u.used && !(u.sick && this.rules.combat.summoningSickness && !this.has(u, "haste"))
      && !this.has(u, "defender") && this.attackOf(u) > 0;
  }

  private addResource(side: Side, slot: number): void {
    if (total(side.res) >= this.rules.resources.max) return;
    side.res[slot]++;
    side.avail[slot]++;
  }

  canPay(side: Side, info: CardInfo): boolean {
    if (total(side.avail) < info.cost) return false;
    for (let k = 1; k < info.needs.length; k++) if (side.avail[k] < info.needs[k]) return false;
    return true;
  }

  /** Pay the coloured part, then the rest from colourless first, then from the colours the hand needs least. */
  private pay(side: Side, info: CardInfo): void {
    let rest = info.cost;
    for (let k = 1; k < info.needs.length; k++) { side.avail[k] -= info.needs[k]; rest -= info.needs[k]; }
    const fromColourless = Math.min(rest, side.avail[0]);
    side.avail[0] -= fromColourless;
    rest -= fromColourless;
    if (rest <= 0) return;
    const demand = new Array<number>(this.slots.length).fill(0);
    for (const c of side.hand) this.cards[c].needs.forEach((n, k) => { demand[k] += n; });
    while (rest > 0) {
      let best = -1;
      for (let k = 1; k < this.slots.length; k++) {
        if (side.avail[k] > 0 && (best < 0 || side.avail[k] - demand[k] > side.avail[best] - demand[best])) best = k;
      }
      side.avail[best]--;
      rest--;
    }
  }

  private attackTriggers(p: PlayerId, u: Unit): Step[] {
    const steps: Step[] = [];
    this.cards[u.card].effects.forEach((e, i) => {
      if (e.on === "attack") steps.push({ t: "eff", card: u.card, i, p, uid: u.uid, lane: u.lane });
    });
    return steps;
  }

  /** Damage a unit; returns the damage taken (0 if a shield stopped it). */
  private damageUnit(u: Unit, amount: number, lethal: boolean): number {
    if (amount <= 0) return 0;
    if (u.shield) { u.shield = false; return 0; }
    u.hp -= amount;
    if (lethal) u.hp = Math.min(u.hp, 0);
    return amount;
  }

  private heal(s: DState, p: PlayerId, amount: number): void {
    s.sides[p].life = Math.min(this.rules.life, s.sides[p].life + amount);
  }

  /** Attacker `a` (of player p) hits unit d: overflow, counter-damage, lifesteal. */
  private fight(s: DState, p: PlayerId, a: Unit, d: Unit): void {
    const q = 1 - p, dmg = this.attackOf(a), back = this.attackOf(d);
    const before = Math.max(0, d.hp);
    const dealt = this.damageUnit(d, dmg, this.has(a, "lethal"));
    let excess = 0;
    if (dealt && this.has(a, "overflow")) {
      excess = Math.max(0, dmg - before);
      s.sides[q].life -= excess;
    }
    if (this.has(a, "lifesteal")) this.heal(s, p, dealt); // the attack's damage, whether the unit or the player took it
    if (!this.has(a, "ranged")) {
      const taken = this.damageUnit(a, back, this.has(d, "lethal"));
      if (this.has(d, "lifesteal")) this.heal(s, q, taken);
    }
  }

  private hitPlayer(s: DState, p: PlayerId, a: Unit): void {
    const dmg = this.attackOf(a);
    s.sides[1 - p].life -= dmg;
    if (this.has(a, "lifesteal")) this.heal(s, p, dmg);
  }

  /** A unit of the active player attacks: its chosen target, or (lanes) whatever is across. */
  private strike(s: DState, uid: number, target?: Ref): void {
    const p = s.active, q = 1 - p;
    const a = s.sides[p].board.find((u) => u.uid === uid);
    if (!a) return;
    a.used = true;
    if (this.lanes) {
      const across = s.sides[q].board.find((u) => u.lane === a.lane);
      if (across && !this.has(a, "evasive")) this.fight(s, p, a, across);
      else this.hitPlayer(s, p, a);
      return;
    }
    if (!target || target.uid < 0) { this.hitPlayer(s, p, a); return; }
    const d = s.sides[q].board.find((u) => u.uid === target.uid);
    if (d) this.fight(s, p, a, d); // a target that died meanwhile: the attack is lost
  }

  /** blocks: every declared attacker fights its blocker, or hits the player. */
  private combat(s: DState): void {
    const p = s.active, q = 1 - p;
    for (const uid of s.attackers) {
      const a = s.sides[p].board.find((u) => u.uid === uid);
      if (!a || a.hp <= 0) continue;
      a.used = true;
      const block = s.blocks.find(([, att]) => att === uid);
      const b = block ? s.sides[q].board.find((u) => u.uid === block[0]) : undefined;
      if (b && b.hp > 0) this.fight(s, p, a, b);
      else if (!block) this.hitPlayer(s, p, a);
    }
    s.attackers = [];
    s.blocks = [];
    s.lastIdx = -1;
    s.combatDone = true;
    s.phase = "main";
  }

  // -------------------------------------------------------------------------------------
  // Effects

  private count(s: DState, p: PlayerId, what: Count): number {
    const me = s.sides[p], them = s.sides[1 - p];
    switch (what) {
      case "friendlyUnits": return me.board.length;
      case "enemyUnits": return them.board.length;
      case "handSize": return me.handCount;
      case "opponentHandSize": return them.handCount;
      case "life": return me.life;
      case "opponentLife": return them.life;
      case "resources": return total(me.res);
      case "turn": return s.turn;
    }
  }

  private condition(s: DState, p: PlayerId, c: NonNullable<Effect["if"]>): boolean {
    const n = this.count(s, p, c.count);
    return (c.atLeast === undefined || n >= c.atLeast) && (c.atMost === undefined || n <= c.atMost);
  }

  private units(s: DState, p: PlayerId): Ref[] {
    return s.sides[p].board.map((u) => ({ p, uid: u.uid }));
  }

  /** The possible targets of a chosen or random selector, for an effect controlled by p. */
  candidates(s: DState, h: { card: number; i: number; uid: number }, p: PlayerId): Ref[] {
    return this.selectorRefs(s, this.cards[h.card].effects[h.i].target, p, h.uid, -1);
  }

  /** Targets a selector picks from (chosen / random) or hits (all / self / this…). */
  private selectorRefs(s: DState, sel: TargetSel, p: PlayerId, uid: number, lane: number): Ref[] {
    const q = 1 - p;
    const face = (x: PlayerId): Ref => ({ p: x, uid: -1 });
    switch (sel) {
      case "self": return [face(p)];
      case "opponent": return [face(q)];
      case "this": return s.sides[p].board.some((u) => u.uid === uid) ? [{ p, uid }] : [];
      case "chosenUnit": case "randomUnit": case "allUnits": return [...this.units(s, p), ...this.units(s, q)];
      case "chosenEnemyUnit": case "randomEnemyUnit": case "allEnemyUnits": return this.units(s, q);
      case "chosenFriendlyUnit": case "randomFriendlyUnit": case "allFriendlyUnits": return this.units(s, p);
      case "otherFriendlyUnits": return this.units(s, p).filter((r) => r.uid !== uid);
      case "chosenEnemy": case "randomEnemy": case "allEnemies": return [...this.units(s, q), face(q)];
      case "chosenAny": return [...this.units(s, p), ...this.units(s, q), face(p), face(q)];
      case "acrossUnit": {
        if (!this.lanes) return [];
        const me = s.sides[p].board.find((u) => u.uid === uid);
        const l = me ? me.lane : lane;
        return s.sides[q].board.filter((u) => u.lane === l && l >= 0).map((u) => ({ p: q, uid: u.uid }));
      }
      case "adjacentFriendlyUnits": {
        const board = s.sides[p].board;
        if (this.lanes) {
          const me = board.find((u) => u.uid === uid);
          const l = me ? me.lane : lane;
          return board.filter((u) => l >= 0 && Math.abs(u.lane - l) === 1).map((u) => ({ p, uid: u.uid }));
        }
        const i = board.findIndex((u) => u.uid === uid);
        return i < 0 ? [] : [board[i - 1], board[i + 1]].filter(Boolean).map((u) => ({ p, uid: u!.uid }));
      }
    }
  }

  private unitAt(s: DState, r: Ref): Unit | undefined {
    return r.uid < 0 ? undefined : s.sides[r.p].board.find((u) => u.uid === r.uid);
  }

  private applyEffect(s: DState, h: Extract<Step, { t: "eff" }>): void {
    const e = this.cards[h.card].effects[h.i];
    const p = h.p;
    if (e.if && !this.condition(s, p, e.if)) return;
    const amount = Math.min(50, e.amount * (e.per ? Math.max(0, this.count(s, p, e.per)) : 1));
    let refs: Ref[];
    if (isChosen(e.target) || isRandom(e.target)) {
      if (!h.target) return;
      // A chosen unit that has left play since: the effect fizzles.
      refs = h.target.uid < 0 || this.unitAt(s, h.target) ? [h.target] : [];
    } else {
      refs = this.selectorRefs(s, e.target, p, h.uid, h.lane);
    }
    for (const r of refs) {
      const u = this.unitAt(s, r);
      if (r.uid >= 0 && !u) continue;
      const side = s.sides[r.p];
      switch (e.do) {
        case "damage":
          if (u) this.damageUnit(u, amount, false);
          else side.life -= amount;
          break;
        case "heal":
          if (u) u.hp = Math.min(u.maxHp, u.hp + amount);
          else this.heal(s, r.p, amount);
          break;
        case "draw":
          s.queue.unshift(...Array.from({ length: amount }, () => ({ t: "draw" as const, p: r.p })));
          break;
        case "discard":
          s.queue.unshift(...Array.from({ length: amount }, () => ({ t: "discard" as const, p: r.p })));
          break;
        case "gainResource": {
          const slot = e.colour ? this.slots.indexOf(e.colour) : 0;
          if (e.temporary) side.avail[slot] += amount;
          else for (let k = 0; k < amount; k++) this.addResource(side, slot);
          break;
        }
        case "summon": {
          const card = this.cardIndex.get(e.card!)!;
          for (let k = 0; k < amount; k++) {
            if (this.lanes) {
              const free = this.freeLanes(side);
              if (!free.length) break;
              this.place(side, this.newUnit(s, card, free[0]));
            } else {
              if (side.board.length >= this.boardMax) break;
              this.place(side, this.newUnit(s, card, -1));
            }
          }
          break;
        }
        case "buff":
          if (!u) break;
          if (e.temporary) { u.tAtk += e.attack; u.tHp += e.health; }
          else u.atk += e.attack;
          u.maxHp += e.health;
          u.hp += e.health;
          break;
        case "destroy":
          if (u) u.hp = 0;
          break;
        case "bounce":
          if (!u) break;
          side.board = side.board.filter((x) => x !== u);
          if (side.handCount < this.rules.maxHand) addToHand(side, u.card);
          else side.grave++;
          break;
        case "grant":
          if (!u) break;
          if (e.temporary) u.tKw |= KW[e.keyword!];
          else u.kw |= KW[e.keyword!];
          if (e.keyword === "shield") u.shield = true;
          break;
      }
    }
  }

  // -------------------------------------------------------------------------------------
  // Decisions

  /** Identical units (same card, stats and state) are offered once: a pure branching cut. */
  private distinctUnits(units: Unit[]): Unit[] {
    if (this.lanes) return units;
    const seen = new Set<string>();
    return units.filter((u) => {
      const k = `${u.card},${u.atk},${u.hp},${u.maxHp},${u.kw},${u.tAtk},${u.tHp},${u.tKw},${u.sick},${u.used},${u.shield}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }

  /** Targets with identical units of the same side offered once. */
  private distinctRefs(s: DState, refs: Ref[]): Ref[] {
    if (this.lanes) return refs;
    const keep = new Set<number>();
    for (const p of [0, 1]) {
      const units = refs.filter((r) => r.p === p && r.uid >= 0).map((r) => this.unitAt(s, r)!);
      for (const u of this.distinctUnits(units)) keep.add(u.uid);
    }
    return refs.filter((r) => r.uid < 0 || keep.has(r.uid));
  }

  private mainMoves(s: DState): DMove[] {
    const a = s.active, me = s.sides[a], q = 1 - a, them = s.sides[q];
    const res = this.rules.resources;
    const out: DMove[] = [];
    const canResource = me.resPlays < res.playsPerTurn && total(me.res) < res.max;
    for (const c of distinct(me.hand)) {
      const info = this.cards[c];
      if (info.type === "resource") {
        if (canResource) out.push({ k: "play", c });
        continue;
      }
      if (this.canPay(me, info)) {
        let targets: (Ref | undefined)[] = [undefined];
        if (info.chosen) {
          const refs = this.distinctRefs(s, this.selectorRefs(s, info.chosen, a, -1, -1));
          if (refs.length) targets = refs;
          else if (info.type === "spell") targets = []; // a spell needs a target
        }
        if (info.type === "unit") {
          const lanes = this.lanes ? this.freeLanes(me) : me.board.length < this.boardMax ? [undefined] : [];
          for (const lane of lanes) for (const t of targets) out.push({ k: "play", c, t, lane });
        } else {
          for (const t of targets) out.push({ k: "play", c, t });
        }
      }
      if (canResource && res.anyCardAsResource) out.push({ k: "res", c });
    }
    const model = this.rules.combat.model;
    const ready = this.distinctUnits(me.board.filter((u) => this.canAttack(u)));
    if (model === "targets") {
      const guards = them.board.filter((u) => this.has(u, "guard"));
      for (const u of ready) {
        const pool = guards.length && !this.has(u, "evasive") ? guards : them.board;
        for (const d of this.distinctUnits(pool)) out.push({ k: "atk", u: u.uid, t: { p: q, uid: d.uid } });
        if (!guards.length || this.has(u, "evasive")) out.push({ k: "atk", u: u.uid, t: { p: q, uid: -1 } });
      }
    } else if (model === "blocks") {
      if (!s.combatDone) for (const u of ready) out.push({ k: "atk", u: u.uid });
    } else {
      if (this.rules.combat.laneAttack === "chosen") for (const u of ready) out.push({ k: "atk", u: u.uid });
      if (this.rules.combat.laneMoves) {
        const free = new Set(this.freeLanes(me));
        for (const u of me.board) {
          if (u.used) continue;
          for (const l of [u.lane - 1, u.lane + 1]) if (free.has(l)) out.push({ k: "move", u: u.uid, lane: l });
        }
      }
    }
    out.push({ k: "end" });
    return out;
  }

  /** blocks: more attackers (later on the board than the last one declared), or go. */
  private declareMoves(s: DState): DMove[] {
    const me = s.sides[s.active];
    const later = me.board.filter((u, i) => i > s.lastIdx && this.canAttack(u) && !s.attackers.includes(u.uid));
    return [...this.distinctUnits(later).map((u): DMove => ({ k: "atk", u: u.uid })), { k: "go" }];
  }

  /** blocks: the defender assigns blockers in board order, one blocker per attacker, then done. */
  private blockMoves(s: DState): DMove[] {
    const att = s.sides[s.active], def = s.sides[1 - s.active];
    const blocked = new Set(s.blocks.map(([, a]) => a));
    const open = this.distinctUnits(att.board.filter((u) => s.attackers.includes(u.uid) && !blocked.has(u.uid)));
    const out: DMove[] = [];
    for (const b of this.distinctUnits(def.board.filter((_, i) => i > s.lastIdx))) {
      for (const a of open) {
        if (this.has(a, "evasive") && !this.has(b, "evasive")) continue;
        out.push({ k: "block", b: b.uid, a: a.uid });
      }
    }
    out.push({ k: "done" });
    return out;
  }

  // -------------------------------------------------------------------------------------
  // Hidden information

  /** What p sees: the opponent's hand becomes a count, merged with their deck into one multiset. */
  observe(s: DState, p: PlayerId): DState {
    const q = 1 - p, o = s.sides[q];
    const union = o.deck.slice();
    for (const c of o.hand) union[c]++;
    const sides = s.sides.slice();
    sides[q] = { ...o, hand: [], deck: union };
    return { ...s, sides, observer: p, _legal: undefined };
  }

  /** Deal the opponent's hand back out of the merged multiset at random. */
  determinize(obs: DState, p: PlayerId, rng: Rng): DState {
    const q = 1 - p, o = obs.sides[q];
    const pool: number[] = [];
    o.deck.forEach((k, c) => { for (let i = 0; i < k; i++) pool.push(c); });
    shuffle(rng, pool);
    const hand = pool.slice(0, o.handCount).sort((x, y) => x - y);
    const deck = new Array<number>(this.cards.length).fill(0);
    for (const c of pool.slice(o.handCount)) deck[c]++;
    const sides = obs.sides.slice();
    sides[q] = { ...o, hand, deck };
    return { ...obs, sides, observer: undefined, _legal: undefined };
  }

  // -------------------------------------------------------------------------------------
  // Heuristics

  /**
   * Material balance squashed to an expected result: life (with more weight near 0), units
   * (attack, health, keywords), cards in hand (`handValue`) and resources in play (worth
   * more than a card in hand up to 5, then less).
   */
  evaluate(s: DState): number[] {
    if (s.outcome) return results(s.outcome);
    const d = this.sideValue(s, 0) - this.sideValue(s, 1);
    const v = 1 / (1 + Math.exp(-d / 5));
    return [v, 1 - v];
  }

  private sideValue(s: DState, p: PlayerId): number {
    const me = s.sides[p];
    const life = Math.max(0, me.life);
    let v = 0.25 * life + 6 * (1 - Math.exp(-life / 5));
    for (const u of me.board) {
      v += 1 + 0.6 * this.attackOf(u) + 0.5 * Math.max(0, u.hp);
      if (this.has(u, "guard")) v += 0.4;
      if (u.shield) v += 0.6;
      if (this.has(u, "lethal")) v += 0.6;
      if (this.has(u, "evasive")) v += 0.4;
      if (this.has(u, "ranged")) v += 0.3;
      if (this.has(u, "lifesteal")) v += 0.3;
      if (this.has(u, "defender")) v -= 0.5 * this.attackOf(u);
    }
    // A resource is worth more than a card in hand up to a mid-game curve, then less: a
    // one-ply search must see that playing a card as a resource early is good.
    const res = total(me.res);
    v += 1.3 * Math.min(res, 5) + 0.8 * Math.min(Math.max(res - 5, 0), 2) + 0.3 * Math.max(res - 7, 0);
    v += this.handValue(me, res);
    if (me.deckCount === 0 && this.rules.emptyDeck !== "nothing") v -= 2;
    return v;
  }

  /**
   * What the cards in a hand are worth, card by card, so that draws differ in value (luck
   * analysis needs that): cost stands in for power; a card more than one resource away
   * from castable is discounted; resource cards are worth a lot while resources are short
   * (screw) and little once there are plenty (flood). A hidden hand (an observation) counts
   * as average cards.
   */
  private handValue(side: Side, res: number): number {
    if (side.hand.length < side.handCount) return 0.8 * side.handCount;
    let v = 0, sources = 0;
    for (const c of side.hand) {
      const info = this.cards[c];
      if (info.type === "resource") { v += res + sources++ < 5 ? 1.2 : 0.3; continue; }
      v += (0.5 + 0.1 * Math.min(info.cost, 8)) * (info.cost <= res + 1 ? 1 : 0.8);
    }
    return v;
  }

  // -------------------------------------------------------------------------------------
  // Text and display

  /** "Brute#2" (board order) or "Brute@L2" (lanes). */
  private unitText(s: DState, p: PlayerId, uid: number): string {
    const board = s.sides[p].board;
    const i = board.findIndex((u) => u.uid === uid);
    const u = board[i];
    if (!u) return `unit${uid}`;
    return `${this.cards[u.card].name}${this.lanes ? `@L${u.lane + 1}` : `#${i + 1}`}`;
  }

  private refText(s: DState, r: Ref): string {
    return r.uid < 0 ? `P${r.p + 1}` : `P${r.p + 1} ${this.unitText(s, r.p, r.uid)}`;
  }

  moveToString(s: DState, m: DMove): string {
    const a = s.active;
    switch (m.k) {
      case "draw": return `draw ${this.cards[m.c].name}>P${(s.queue[0] as { p: number }).p + 1}`;
      case "lose": return `discard ${this.cards[m.c].name} (P${(s.queue[0] as { p: number }).p + 1})`;
      case "pick": return `random > ${this.refText(s, m.t)}`;
      case "keep": return "keep";
      case "mull": return "mulligan";
      case "play": return `play ${this.cards[m.c].name}${m.lane !== undefined ? ` @L${m.lane + 1}` : ""}${m.t ? ` > ${this.refText(s, m.t)}` : ""}`;
      case "res": return `resource ${this.cards[m.c].name}`;
      case "atk": return `attack ${this.unitText(s, a, m.u)}${m.t ? ` > ${this.refText(s, m.t)}` : ""}`;
      case "go": return "go";
      case "block": return `block ${this.unitText(s, 1 - a, m.b)} > ${this.unitText(s, a, m.a)}`;
      case "done": return "done blocking";
      case "move": return `move ${this.unitText(s, a, m.u)} > L${m.lane + 1}`;
      case "end": return "end turn";
    }
  }

  /** Zone order in the view: P2 hand, P2, P2 board, P1 board, P1, P1 hand. */
  static handZone = (p: PlayerId) => (p === 0 ? 5 : 0);
  static heroZone = (p: PlayerId) => (p === 0 ? 4 : 1);
  static boardZone = (p: PlayerId) => (p === 0 ? 3 : 2);

  costText(info: CardInfo): string {
    if (info.type === "resource") return "";
    const coloured = info.needs.reduce((x, y) => x + y, 0);
    const parts: string[] = [];
    if (info.cost - coloured > 0 || coloured === 0) parts.push(String(info.cost - coloured));
    info.needs.forEach((n, k) => { if (n) parts.push(`${n}${this.slots[k][0].toUpperCase()}`); });
    return parts.join("+");
  }

  private cardFace(c: number): CardFace {
    const info = this.cards[c];
    const face: CardFace = { name: info.name, cost: this.costText(info) || undefined, text: info.text || undefined };
    if (info.type === "unit") face.stats = `${info.attack}/${info.health}`;
    else face.stats = info.type === "resource" ? `resource${info.produces ? ` ${this.slots[info.produces]}` : ""}` : "spell";
    return face;
  }

  private unitFace(s: DState, p: PlayerId, u: Unit): CardFace {
    const face = this.cardFace(u.card);
    face.stats = `${this.attackOf(u)}/${u.hp}`;
    const tags: string[] = [];
    const base = this.cards[u.card];
    const extra = KEYWORDS.filter((k) => this.has(u, k) && !(base.kw & KW[k]));
    if (extra.length) tags.push(...extra);
    if (u.shield) tags.push("shield up");
    if (u.hp < u.maxHp) tags.push("damaged");
    if (u.sick && this.rules.combat.summoningSickness && !this.has(u, "haste")) tags.push("sick");
    if (s.attackers.includes(u.uid)) tags.push("attacking");
    const block = s.blocks.find(([b]) => b === u.uid);
    if (block) tags.push(`blocks ${this.unitText(s, 1 - p, block[1])}`);
    if (tags.length) face.tags = tags;
    if (p === s.active && (u.used || !this.canAttack(u))) face.dim = true;
    return face;
  }

  private resText(side: Side): string {
    const tot = total(side.res), av = total(side.avail);
    const cols = this.slots.length > 1
      ? ` (${this.slots.map((n, k) => (side.res[k] ? `${n || "any"} ${side.res[k]}` : "")).filter(Boolean).join(", ")})` : "";
    return `res ${av}/${tot}${cols}`;
  }

  view(s: DState, _last?: DMove, viewer?: PlayerId): ZonesView {
    if (viewer !== undefined && s.observer === undefined) s = this.observe(s, viewer);
    const zones: ZonesView["zones"] = new Array(6);
    for (const p of [0, 1]) {
      const side = s.sides[p];
      const hidden = s.observer !== undefined && s.observer !== p;
      const hand: (CardFace | null)[] = hidden ? new Array(side.handCount).fill(null) : side.hand.map((c) => this.cardFace(c));
      zones[Duel.handZone(p)] = { name: `P${p + 1} hand (${side.handCount})`, owner: p, cards: hand };
      zones[Duel.heroZone(p)] = {
        name: `P${p + 1} · ${this.rules.seats[p]}`, owner: p,
        cards: [{
          name: `P${p + 1}`, stats: `♥ ${side.life}`,
          text: `${this.resText(side)} · deck ${side.deckCount} · discard ${side.grave}`,
          tags: side.fatigue ? [`fatigue ${side.fatigue}`] : undefined,
        }],
      };
      const board: (CardFace | null)[] = this.lanes ? new Array(this.boardMax).fill(null) : [];
      for (const u of side.board) {
        if (this.lanes) board[u.lane] = this.unitFace(s, p, u);
        else board.push(this.unitFace(s, p, u));
      }
      zones[Duel.boardZone(p)] = { name: `P${p + 1} board`, owner: p, cards: board, slots: this.lanes || undefined };
    }
    const h = s.queue[0];
    const info = [`turn ${s.turn} · P${s.active + 1} to play`];
    if (h?.t === "mulligan") info.push(`P${h.p + 1}: keep or mulligan`);
    if (s.phase === "declare") info.push("declaring attackers");
    if (s.phase === "block") info.push(`P${2 - s.active} blocks`);
    info.push(`${this.rules.combat.model} combat`);
    return { kind: "zones", zones, info };
  }

  /** Where moves touch the view: the card or unit played / attacking, then its targets. */
  moveAnchors(s: DState, m: DMove): MoveAnchors {
    const a = s.active;
    const slotOf = (p: PlayerId, uid: number): CardRef => {
      const board = s.sides[p].board;
      const i = board.findIndex((u) => u.uid === uid);
      return { zone: Duel.boardZone(p), index: this.lanes ? board[i].lane : i };
    };
    const ref = (r: Ref): CardRef => (r.uid < 0 ? { zone: Duel.heroZone(r.p), index: 0 } : slotOf(r.p, r.uid));
    const inHand = (c: number): CardRef => ({ zone: Duel.handZone(a), index: s.sides[a].hand.indexOf(c) });
    switch (m.k) {
      case "play": {
        const targets: CardRef[] = [];
        if (m.lane !== undefined) targets.push({ zone: Duel.boardZone(a), index: m.lane });
        if (m.t) targets.push(ref(m.t));
        return { card: inHand(m.c), targets: targets.length ? targets : undefined };
      }
      case "res": return { card: inHand(m.c) };
      case "atk": return { card: slotOf(a, m.u), targets: m.t ? [ref(m.t)] : undefined };
      case "block": return { card: slotOf(1 - a, m.b), targets: [slotOf(a, m.a)] };
      case "move": return { card: slotOf(a, m.u), targets: [{ zone: Duel.boardZone(a), index: m.lane }] };
      default: return {};
    }
  }

  render(s: DState): string {
    const v = this.view(s);
    const card = (c: string | CardFace | null) => (c === null ? "??" : typeof c === "string" ? c : `${c.name}${c.stats ? ` ${c.stats}` : ""}`);
    return [v.info!.join(" · "), ...v.zones.map((z) => `${z.name}: ${z.cards.map(card).join(" | ")}`)].join("\n");
  }
}

// ---------------------------------------------------------------------------------------
// Helpers

function clone(s: DState): DState {
  return {
    ...s,
    sides: s.sides.map((x) => ({
      ...x, hand: x.hand.slice(), deck: x.deck.slice(), board: x.board.map((u) => ({ ...u })),
      res: x.res.slice(), avail: x.avail.slice(),
    })),
    queue: s.queue.slice(), attackers: s.attackers.slice(), blocks: s.blocks.slice(), _legal: undefined,
  };
}

const total = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

function cardsIn(counts: number[]): number[] {
  const out: number[] = [];
  counts.forEach((k, c) => { if (k > 0) out.push(c); });
  return out;
}

/** Sorted list → its distinct values. */
function distinct(sorted: number[]): number[] {
  return sorted.filter((c, i) => i === 0 || sorted[i - 1] !== c);
}

const countOf = (xs: number[], c: number) => xs.reduce((k, x) => k + (x === c ? 1 : 0), 0);

function addToHand(side: Side, c: number): void {
  let i = 0;
  while (i < side.hand.length && side.hand[i] <= c) i++;
  side.hand.splice(i, 0, c);
  side.handCount++;
}

function removeFromHand(side: Side, c: number): void {
  const i = side.hand.indexOf(c);
  if (i >= 0) side.hand.splice(i, 1);
  side.handCount--;
}

const TARGET_TEXT: Record<TargetSel, string> = {
  self: "you", opponent: "the opponent", this: "this unit",
  chosenUnit: "a unit", chosenEnemyUnit: "an enemy unit", chosenFriendlyUnit: "a friendly unit",
  chosenEnemy: "an enemy", chosenAny: "anything",
  randomUnit: "a random unit", randomEnemyUnit: "a random enemy unit", randomFriendlyUnit: "a random friendly unit",
  randomEnemy: "a random enemy",
  allUnits: "all units", allEnemyUnits: "all enemy units", allFriendlyUnits: "all friendly units",
  otherFriendlyUnits: "other friendly units", allEnemies: "all enemies",
  acrossUnit: "the unit across", adjacentFriendlyUnits: "adjacent friendly units",
};
const TRIGGER_TEXT: Record<Effect["on"], string> = {
  play: "", death: "Death: ", turnStart: "Turn start: ", turnEnd: "Turn end: ", attack: "Attack: ",
};

/** Short rules text from the card's data, e.g. "guard. Death: deal 2 to a random enemy". */
export function describeCard(info: Pick<CardInfo, "effects">, keywords: readonly Keyword[]): string {
  const parts: string[] = [];
  if (keywords.length) parts.push(keywords.join(", "));
  for (const e of info.effects) {
    const t = TARGET_TEXT[e.target];
    const n = e.amount;
    const temp = e.temporary ? " this turn" : "";
    let x: string;
    switch (e.do) {
      case "damage": x = `deal ${n} to ${t}`; break;
      case "heal": x = `heal ${t} ${n}`; break;
      case "draw": x = e.target === "self" ? `draw ${n}` : `${t} draws ${n}`; break;
      case "discard": x = `${t} discards ${n} at random`; break;
      case "gainResource": x = `+${n}${e.colour ? ` ${e.colour}` : ""} resource${temp}`; break;
      case "summon": x = `summon ${n > 1 ? `${n}× ` : ""}${e.card}${e.target === "opponent" ? " for the opponent" : ""}`; break;
      case "buff": x = `${t} ${e.attack >= 0 ? "+" : ""}${e.attack}/${e.health >= 0 ? "+" : ""}${e.health}${temp}`; break;
      case "destroy": x = `destroy ${t}`; break;
      case "bounce": x = `return ${t} to hand`; break;
      case "grant": x = `give ${t} ${e.keyword}${temp}`; break;
    }
    if (e.per) x += ` per ${e.per}`;
    if (e.if) x += ` if ${e.if.count}${e.if.atLeast !== undefined ? ` ≥ ${e.if.atLeast}` : ""}${e.if.atMost !== undefined ? ` ≤ ${e.if.atMost}` : ""}`;
    parts.push(TRIGGER_TEXT[e.on] + x);
  }
  return parts.join(". ");
}
