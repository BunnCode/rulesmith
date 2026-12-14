import type { Game, MoveAnchors, Outcome, PlayerId, ZonesView } from "../../core/game.js";
import { shuffle, type Rng } from "../../core/rng.js";
import type { TricksRules } from "./rules.js";

/**
 * Engine for trick-taking games, driven by a TricksRules object.
 *
 * Card c: suit = floor(c / ranks), rank = c % ranks + 1 (1 lowest), named rank + suit
 * letter ("6a"). `owner[c]` is DECK (undealt), a player id (in that hand), OUT (played)
 * or, in an observation, UNKNOWN (someone else's hand or the undealt deck).
 *
 * Moves are numbers: a card id = play it; DEAL + c = chance deals c to the next player;
 * TRUMP + s = chance draws suit s as trump. Each hand: optional trump draw, then one
 * chance ply per dealt card, then the tricks.
 */

export const DECK = -1, OUT = -2, UNKNOWN = -3;
const DEAL = 100, TRUMP = 200;
const SUIT_NAMES = "abcdef";

export interface TState {
  owner: Int8Array;
  /** Cards each player holds (kept explicitly: observations hide who holds what). */
  handCount: number[];
  hand: number;
  dealt: number;
  /** Trump suit, -1 for none; null while a random trump is still to be drawn. */
  trump: number | null;
  leader: PlayerId;
  /** Cards played to the current trick, in order from the leader. */
  trick: number[];
  /** This hand: tricks and card points won per player. */
  won: number[];
  points: number[];
  /** Score per player from finished hands (team members' scores are combined at the end). */
  total: number[];
  /** Suits each player has shown they lack (bit s = suit s), public knowledge. */
  voids: number[];
  /** The last finished trick, for display. */
  lastTrick: { cards: number[]; leader: PlayerId; winner: PlayerId } | null;
  ply: number;
  outcome: Outcome | null;
  /** In an observation: whose view this is. */
  observer?: PlayerId;
  _legal?: number[];
}

export class Tricks implements Game<TState, number, TState> {
  readonly family = "tricks";
  readonly name: string;
  readonly numPlayers: number;
  readonly teams?: PlayerId[][];
  private readonly D: number;
  private readonly R: number;
  private readonly sideOf: number[];

  constructor(readonly rules: TricksRules) {
    this.name = rules.name;
    this.numPlayers = rules.players;
    this.D = rules.suits * rules.ranks;
    this.R = rules.ranks;
    if (rules.partnerships) {
      this.teams = [0, 1].map((t) => Array.from({ length: rules.players / 2 }, (_, i) => 2 * i + t));
    }
    this.sideOf = Array.from({ length: rules.players }, (_, p) => (this.teams ? p % 2 : p));
  }

  suit(c: number): number { return Math.floor(c / this.R); }
  rank(c: number): number { return (c % this.R) + 1; }
  cardName(c: number): string { return `${this.rank(c)}${SUIT_NAMES[this.suit(c)]}`; }
  private cardPoints(c: number): number { return Math.max(0, this.rank(c) - (this.R - 5)); }

  initialState(): TState {
    const n = this.numPlayers;
    return this.newHand({
      owner: new Int8Array(this.D), handCount: [], hand: 0, dealt: 0, trump: null, leader: 0, trick: [],
      won: [], points: [], total: new Array(n).fill(0), voids: [], lastTrick: null, ply: 0, outcome: null,
    }, 0);
  }

  private newHand(s: TState, hand: number): TState {
    const n = this.numPlayers;
    return {
      ...s, owner: new Int8Array(this.D).fill(DECK), handCount: new Array(n).fill(0), hand, dealt: 0,
      trump: this.rules.trump === "none" ? -1 : this.rules.trump === "fixed" ? 0 : null,
      leader: hand % n, trick: [], won: new Array(n).fill(0), points: new Array(n).fill(0),
      voids: new Array(n).fill(0), _legal: undefined,
    };
  }

  private toMove(s: TState): PlayerId {
    return (s.leader + s.trick.length) % this.numPlayers;
  }

  actor(s: TState): PlayerId | "chance" | null {
    if (s.outcome) return null;
    if (s.trump === null || s.dealt < this.numPlayers * this.rules.handSize) return "chance";
    return this.toMove(s);
  }

  legalMoves(s: TState): number[] {
    if (s.outcome) return [];
    if (s._legal) return s._legal;
    let out: number[];
    if (s.trump === null) {
      out = Array.from({ length: this.rules.suits }, (_, k) => TRUMP + k);
    } else if (s.dealt < this.numPlayers * this.rules.handSize) {
      out = [];
      for (let c = 0; c < this.D; c++) if (s.owner[c] === DECK) out.push(DEAL + c);
    } else {
      const p = this.toMove(s);
      const hand: number[] = [];
      for (let c = 0; c < this.D; c++) if (s.owner[c] === p) hand.push(c);
      out = hand;
      if (this.rules.mustFollow && s.trick.length) {
        const led = this.suit(s.trick[0]);
        const follow = hand.filter((c) => this.suit(c) === led);
        if (follow.length) out = follow;
      }
    }
    return (s._legal = out);
  }

  /** Index in `trick` of the winning card. */
  private trickWinner(trick: number[], trump: number): number {
    let best = 0;
    for (let i = 1; i < trick.length; i++) {
      const c = trick[i], b = trick[best];
      const cs = this.suit(c), bs = this.suit(b);
      if (cs === bs ? this.rank(c) > this.rank(b) : cs === trump) best = i;
    }
    return best;
  }

  applyMove(s: TState, m: number): TState {
    const n = this.numPlayers;
    if (m >= TRUMP) return { ...s, trump: m - TRUMP, ply: s.ply + 1, _legal: undefined };
    if (m >= DEAL) {
      const c = m - DEAL, p = (s.leader + s.dealt) % n;
      const owner = s.owner.slice();
      owner[c] = p;
      const handCount = s.handCount.slice();
      handCount[p]++;
      return { ...s, owner, handCount, dealt: s.dealt + 1, ply: s.ply + 1, _legal: undefined };
    }
    const p = this.toMove(s);
    const owner = s.owner.slice();
    owner[m] = OUT;
    const handCount = s.handCount.slice();
    handCount[p]--;
    const voids = s.voids.slice();
    if (s.trick.length && this.suit(m) !== this.suit(s.trick[0])) voids[p] |= 1 << this.suit(s.trick[0]);
    const trick = [...s.trick, m];
    let next: TState = { ...s, owner, handCount, voids, trick, ply: s.ply + 1, _legal: undefined };
    if (trick.length < n) return next;

    // Trick complete.
    const w = (s.leader + this.trickWinner(trick, s.trump!)) % n;
    const won = s.won.slice(), points = s.points.slice();
    won[w]++;
    for (const c of trick) points[w] += this.cardPoints(c);
    next = { ...next, won, points, trick: [], leader: w, lastTrick: { cards: trick, leader: s.leader, winner: w } };
    if (handCount[0] > 0) return next;

    // Hand complete.
    const total = s.total.map((t, q) => t + this.handScore(next, q));
    next = { ...next, total };
    if (s.hand + 1 < this.rules.hands) return this.newHand(next, s.hand + 1);
    return { ...next, outcome: { scores: this.teamScores(total), reason: "hands-played" } };
  }

  private handScore(s: TState, p: PlayerId): number {
    const r = this.rules.scoring;
    return r === "tricks" ? s.won[p] : r === "avoid" ? -s.won[p] : s.points[p];
  }

  /** Each player's score, with partners sharing their team's total. */
  private teamScores(perPlayer: number[]): number[] {
    if (!this.teams) return perPlayer.slice();
    const team = [0, 0];
    perPlayer.forEach((v, p) => { team[this.sideOf[p]] += v; });
    return perPlayer.map((_, p) => team[this.sideOf[p]]);
  }

  outcome(s: TState): Outcome | null {
    return s.outcome;
  }

  // -------------------------------------------------------------------------------------
  // Hidden information

  observe(s: TState, p: PlayerId): TState {
    const owner = s.owner.map((o) => (o === p || o === OUT ? o : UNKNOWN));
    return { ...s, owner, observer: p, _legal: undefined };
  }

  /**
   * A full state consistent with `obs`: the unseen cards are shuffled and dealt to the
   * other players (respecting the suits they have shown they lack, most constrained
   * player first); the rest go back to the undealt deck.
   */
  determinize(obs: TState, p: PlayerId, rng: Rng): TState {
    const unseen: number[] = [];
    for (let c = 0; c < this.D; c++) if (obs.owner[c] === UNKNOWN) unseen.push(c);
    const others = Array.from({ length: this.numPlayers }, (_, q) => q).filter((q) => q !== p)
      .sort((a, b) => popcount(obs.voids[b]) - popcount(obs.voids[a]));
    for (let attempt = 0; attempt < 30; attempt++) {
      const pool = shuffle(rng, unseen.slice());
      const owner = obs.owner.slice();
      const honourVoids = attempt < 25;
      let ok = true;
      for (const q of others) {
        let need = obs.handCount[q];
        for (let i = 0; i < pool.length && need > 0; i++) {
          const c = pool[i];
          if (c < 0 || (honourVoids && (obs.voids[q] >> this.suit(c)) & 1)) continue;
          owner[c] = q;
          pool[i] = -1;
          need--;
        }
        if (need > 0) { ok = false; break; }
      }
      if (!ok) continue;
      for (const c of pool) if (c >= 0) owner[c] = DECK;
      return { ...obs, owner, observer: undefined, _legal: undefined };
    }
    throw new Error("tricks: could not determinize the observation");
  }

  // -------------------------------------------------------------------------------------
  // Heuristics and display

  /**
   * Projected final score per player: what is banked, plus the rest of this hand shared
   * out by hand strength (squared rank, trumps count double). Then each player's expected
   * result is their average chance of out-scoring each other side (logistic on the gap).
   */
  evaluate(s: TState): number[] {
    const n = this.numPlayers;
    if (s.outcome) return s.outcome.scores.map((_, p) => this.resultOf(s.outcome!.scores, p));
    const strength = new Array<number>(n).fill(0.01);
    for (let c = 0; c < this.D; c++) {
      const o = s.owner[c];
      if (o < 0) continue;
      const r = this.rank(c) / this.R;
      strength[o] += r * r * (this.suit(c) === s.trump ? 2 : 1);
    }
    const left = Math.max(...s.handCount);
    const totalStrength = strength.reduce((a, b) => a + b, 0);
    const avgPoints = this.rules.scoring === "points" ? this.avgCardPoints() * n : 1;
    const proj = Array.from({ length: n }, (_, p) => {
      const expected = left * avgPoints * strength[p] / totalStrength;
      const banked = this.rules.scoring === "points" ? s.points[p] : s.won[p];
      const hand = (this.rules.scoring === "avoid" ? -1 : 1) * (banked + expected);
      return s.total[p] + hand;
    });
    const team = this.teamScores(proj);
    const scale = 0.5 + Math.sqrt(left * avgPoints + 1) * 0.6;
    return team.map((_, p) => this.resultOf(team, p, scale));
  }

  private avgCardPoints(): number {
    let k = 0;
    for (let c = 0; c < this.D; c++) k += this.cardPoints(c);
    return k / this.D;
  }

  /** Mean over the other sides of P(p out-scores them): a step (exact) or logistic (projected). */
  private resultOf(scores: number[], p: PlayerId, scale = 0): number {
    let sum = 0, k = 0;
    const seen = new Set<number>([this.sideOf[p]]);
    for (let q = 0; q < scores.length; q++) {
      if (seen.has(this.sideOf[q])) continue;
      seen.add(this.sideOf[q]);
      const d = scores[p] - scores[q];
      sum += scale > 0 ? 1 / (1 + Math.exp(-d / scale)) : d > 0 ? 1 : d === 0 ? 0.5 : 0;
      k++;
    }
    return k ? sum / k : 0.5;
  }

  moveToString(s: TState, m: number): string {
    if (m >= TRUMP) return `trump ${SUIT_NAMES[m - TRUMP]}`;
    if (m >= DEAL) return `deal ${this.cardName(m - DEAL)}>P${((s.leader + s.dealt) % this.numPlayers) + 1}`;
    return this.cardName(m);
  }

  view(s: TState, _lastMove?: number, viewer?: PlayerId): ZonesView {
    if (viewer !== undefined && s.observer === undefined) s = this.observe(s, viewer);
    const n = this.numPlayers;
    const zones: ZonesView["zones"] = [];
    for (let p = 0; p < n; p++) {
      const cards: (string | null)[] = [];
      for (let c = 0; c < this.D; c++) if (s.owner[c] === p) cards.push(this.cardName(c));
      while (cards.length < s.handCount[p]) cards.push(null); // hidden cards (in an observation)
      const team = this.teams ? ` · team ${this.sideOf[p] + 1}` : "";
      zones.push({ name: `P${p + 1} hand · ${s.won[p]} tricks${team}`, owner: p, cards });
    }
    const showLast = s.trick.length === 0 && s.lastTrick;
    const shown = showLast ? s.lastTrick!.cards : s.trick;
    const from = showLast ? s.lastTrick!.leader : s.leader;
    zones.push({
      name: showLast ? `Last trick · won by P${s.lastTrick!.winner + 1}` : `Table · P${s.leader + 1} led`,
      cards: shown.map((c, i) => `P${((from + i) % n) + 1}:${this.cardName(c)}`),
      marks: shown.length ? [showLast ? this.trickWinner(shown, s.trump ?? -1) : shown.length - 1] : undefined,
    });
    const info = [
      `hand ${s.hand + 1}/${this.rules.hands}`,
      `trump ${s.trump === null ? "to be drawn" : s.trump < 0 ? "none" : SUIT_NAMES[s.trump]}`,
      `scoring ${this.rules.scoring}`,
    ];
    if (this.rules.hands > 1) info.push(`totals ${s.total.join(" / ")}`);
    return { kind: "zones", zones, info };
  }

  /** Playing a card is a click on it in the player's hand (zone p lists p's cards in card order). */
  moveAnchors(s: TState, m: number): MoveAnchors {
    if (m >= DEAL) return {};
    const p = s.owner[m];
    if (p < 0) return {};
    let index = 0;
    for (let c = 0; c < m; c++) if (s.owner[c] === p) index++;
    return { card: { zone: p, index } };
  }

  render(s: TState): string {
    const v = this.view(s);
    return [v.info!.join(" · "), ...v.zones.map((z) => `${z.name}: ${z.cards.map((c) => c ?? "??").join(" ")}`)].join("\n");
  }
}

function popcount(x: number): number {
  let k = 0;
  for (; x; x &= x - 1) k++;
  return k;
}
