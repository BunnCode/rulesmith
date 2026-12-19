import { drawOutcome, winOutcome, type Game, type MoveAnchors, type MoveHints, type Outcome, type PlayerId, type TrackView } from "../../core/game.js";
import type { RaceRules } from "./rules.js";

/**
 * Engine for dice races, driven by a RaceRules object.
 *
 * Positions: 0 = waiting at the start, 1..L = on track cell, L + 1 = finished. Both players
 * run the same track in the same direction, so tokens meet (hits, blockades) everywhere.
 *
 * A turn is a chance ply (the roll) followed by one player ply per die used (or one ply
 * for the sum). A turn ends when its dice are used up or none of the remaining dice can
 * move; a roll with no legal move at all passes the turn with no player ply.
 */

export type RMove =
  | { kind: "roll"; dice: number[] }
  | { kind: "move"; from: number; die: number };

export interface RState {
  /** Token positions, player p's tokens at [p * tokens, (p + 1) * tokens). */
  pos: Int8Array;
  toMove: PlayerId;
  /** The dice as rolled this turn (sorted), or null when a roll is due. */
  rolled: number[] | null;
  /** Die values still to use (the sum, as one value, when dice are not split). */
  dice: number[];
  turn: number;
  ply: number;
  /** The last token move (for display). */
  last: { from: number; to: number } | null;
  outcome: Outcome | null;
  _legal?: RMove[];
}

export class Race implements Game<RState, RMove> {
  readonly family = "race";
  readonly numPlayers = 2;
  readonly name: string;
  private readonly L: number;
  private readonly n: number;
  private readonly safe: Set<number>;
  /** Chance outcomes of one roll: sorted dice with multinomial weights. */
  private readonly rolls: { dice: number[]; weight: number }[];
  private readonly avgRoll: number;

  constructor(readonly rules: RaceRules) {
    this.name = rules.name;
    this.L = rules.trackLength;
    this.n = rules.tokens;
    this.safe = new Set(rules.safeCells);
    const counts = new Map<string, { dice: number[]; weight: number }>();
    const rec = (prefix: number[]) => {
      if (prefix.length === rules.dice) {
        const dice = [...prefix].sort((a, b) => a - b);
        const k = dice.join("-");
        const e = counts.get(k);
        if (e) e.weight++; else counts.set(k, { dice, weight: 1 });
        return;
      }
      for (let f = 1; f <= rules.faces; f++) rec([...prefix, f]);
    };
    rec([]);
    this.rolls = [...counts.values()];
    this.avgRoll = (rules.dice * (rules.faces + 1)) / 2;
  }

  initialState(): RState {
    return { pos: new Int8Array(2 * this.n), toMove: 0, rolled: null, dice: [], turn: 0, ply: 0, last: null, outcome: null };
  }

  actor(s: RState): PlayerId | "chance" | null {
    if (s.outcome) return null;
    return s.rolled === null ? "chance" : s.toMove;
  }

  chanceWeights(s: RState): number[] {
    return s.rolled === null && !s.outcome ? this.rolls.map((r) => r.weight) : [];
  }

  /** Each player rolls their own dice: a seed fixes every player's n-th roll (bonus turns included). */
  chanceKey(s: RState): string {
    return `roll:${s.toMove}`;
  }

  legalMoves(s: RState): RMove[] {
    if (s.outcome) return [];
    if (s.rolled === null) return this.rolls.map((r) => ({ kind: "roll", dice: r.dice }));
    return (s._legal ??= this.tokenMoves(s.pos, s.toMove, s.dice, s.rolled));
  }

  /** Where a token of `p` at `from` lands with die `d`, or -1 if that move is illegal. */
  private target(pos: Int8Array, p: PlayerId, from: number, d: number, rolled: number[]): number {
    const { L } = this;
    if (from === 0) {
      const enters = this.rules.enterOn === "any" ||
        (this.rules.splitDice ? d === this.rules.faces : rolled.includes(this.rules.faces));
      if (!enters) return -1;
    }
    let to = from + d;
    if (to > L + 1) {
      if (this.rules.exactFinish) return -1;
      to = L + 1;
    }
    if (this.rules.blockades) {
      const o = 1 - p;
      for (let c = from + 1; c <= Math.min(to, L); c++) if (this.countAt(pos, o, c) >= 2) return -1;
    }
    return to;
  }

  private countAt(pos: Int8Array, p: PlayerId, cell: number): number {
    let k = 0;
    for (let i = p * this.n; i < (p + 1) * this.n; i++) if (pos[i] === cell) k++;
    return k;
  }

  private tokenMoves(pos: Int8Array, p: PlayerId, dice: number[], rolled: number[]): RMove[] {
    const out: RMove[] = [];
    const dieValues = [...new Set(dice)];
    const froms = [...new Set(Array.from(pos.subarray(p * this.n, (p + 1) * this.n)).filter((x) => x <= this.L))].sort((a, b) => a - b);
    for (const d of dieValues) for (const from of froms) {
      if (this.target(pos, p, from, d, rolled) >= 0) out.push({ kind: "move", from, die: d });
    }
    return out;
  }

  applyMove(s: RState, m: RMove): RState {
    if (m.kind === "roll") {
      const dice = this.rules.splitDice ? [...m.dice] : [m.dice.reduce((a, b) => a + b, 0)];
      const next: RState = { ...s, rolled: m.dice, dice, ply: s.ply + 1, outcome: null, _legal: undefined };
      return this.tokenMoves(next.pos, next.toMove, dice, m.dice).length ? next : this.endTurn(next);
    }
    const p = s.toMove;
    const pos = s.pos.slice();
    const to = this.target(pos, p, m.from, m.die, s.rolled!);
    if (to < 0) throw new Error(`illegal race move ${m.from}+${m.die}`);
    let i = p * this.n;
    while (pos[i] !== m.from) i++;
    pos[i] = to;
    if (to <= this.L && this.rules.hitting && !this.safe.has(to)) {
      const o = 1 - p;
      for (let j = o * this.n; j < (o + 1) * this.n; j++) if (pos[j] === to) pos[j] = 0;
    }
    const dice = [...s.dice];
    dice.splice(dice.indexOf(m.die), 1);
    const next: RState = { ...s, pos, dice, ply: s.ply + 1, last: { from: m.from, to }, _legal: undefined };
    if (this.finishedCount(pos, p) === this.n) return { ...next, outcome: winOutcome(2, p, "all-home") };
    if (dice.length && this.tokenMoves(pos, p, dice, s.rolled!).length) return next;
    return this.endTurn(next);
  }

  private endTurn(s: RState): RState {
    const r = s.rolled!;
    const bonus = this.rules.bonusTurn === "doubles" ? r.length >= 2 && r.every((x) => x === r[0])
      : this.rules.bonusTurn === "highest" ? r.includes(this.rules.faces) : false;
    const turn = s.turn + 1;
    const outcome = turn >= this.rules.maxTurns ? drawOutcome(2, "turn-limit") : null;
    return { ...s, toMove: bonus ? s.toMove : 1 - s.toMove, rolled: null, dice: [], turn, outcome, _legal: undefined };
  }

  private finishedCount(pos: Int8Array, p: PlayerId): number {
    return this.countAt(pos, p, this.L + 1);
  }

  outcome(s: RState): Outcome | null {
    return s.outcome;
  }

  /** Cells still to travel, counting dice not yet used this turn as already moved. */
  private pips(s: RState, p: PlayerId): number {
    let k = 0;
    for (let i = p * this.n; i < (p + 1) * this.n; i++) {
      k += this.L + 1 - s.pos[i];
      if (s.pos[i] === 0 && this.rules.enterOn === "highest") k += this.avgRoll; // expected wait to enter
    }
    if (s.rolled !== null && s.toMove === p) k -= s.dice.reduce((a, b) => a + b, 0);
    return Math.max(0, k);
  }

  /**
   * Race standing: the pip lead in turns (plus the tempo of the side to roll), scaled by
   * the uncertainty of the turns still to come, squashed to an expected result.
   */
  evaluate(s: RState): number[] {
    if (s.outcome) return s.outcome.scores.slice();
    const p0 = this.pips(s, 0), p1 = this.pips(s, 1);
    const mover = s.rolled === null ? s.toMove : 1 - s.toMove; // who rolls next
    const lead = (p1 - p0) / this.avgRoll + (mover === 0 ? 0.5 : -0.5);
    const turnsLeft = Math.max(1, Math.max(p0, p1) / this.avgRoll);
    const v0 = 1 / (1 + Math.exp(-2.5 * lead / Math.sqrt(turnsLeft)));
    return [v0, 1 - v0];
  }

  /** Own minus opponent's: tokens finished, tokens at the start, pips. */
  features(s: RState, p: PlayerId): number[] {
    const o = 1 - p;
    return [
      this.finishedCount(s.pos, p) - this.finishedCount(s.pos, o),
      this.countAt(s.pos, p, 0) - this.countAt(s.pos, o, 0),
      (this.pips(s, o) - this.pips(s, p)) / this.avgRoll,
    ];
  }

  /** Hits first, then finishing, then entering. */
  moveHints(s: RState, m: RMove): MoveHints {
    if (m.kind !== "move") return {};
    const to = this.target(s.pos, s.toMove, m.from, m.die, s.rolled!);
    if (to <= this.L && this.rules.hitting && !this.safe.has(to) && this.countAt(s.pos, 1 - s.toMove, to) > 0) {
      return { noisy: true, priority: 100 + to };
    }
    if (to === this.L + 1) return { priority: 50 };
    return { priority: m.from === 0 ? 20 : m.die };
  }

  stateKey(s: RState): string {
    return `${Array.from(s.pos).join(",")}|${s.toMove}|${s.rolled?.join("") ?? "-"}|${s.dice.join("")}|${s.turn}`;
  }

  private cellName(c: number): string {
    return c === 0 ? "S" : c === this.L + 1 ? "F" : String(c);
  }

  moveToString(s: RState, m: RMove): string {
    if (m.kind === "roll") return `roll ${m.dice.join("-")}`;
    const to = this.target(s.pos, s.toMove, m.from, m.die, s.rolled!);
    const hit = to <= this.L && this.rules.hitting && !this.safe.has(to) && this.countAt(s.pos, 1 - s.toMove, to) > 0;
    return `${this.cellName(m.from)}+${m.die}>${this.cellName(to)}${hit ? "*" : ""}`;
  }

  view(s: RState): TrackView {
    const cells: { owner: PlayerId; count: number }[][] = Array.from({ length: this.L }, () => []);
    for (let p = 0; p < 2; p++) for (let c = 1; c <= this.L; c++) {
      const k = this.countAt(s.pos, p, c);
      if (k) cells[c - 1].push({ owner: p, count: k });
    }
    return {
      kind: "track", length: this.L, cells,
      start: [0, 1].map((p) => this.countAt(s.pos, p, 0)),
      finished: [0, 1].map((p) => this.finishedCount(s.pos, p)),
      safe: this.rules.safeCells.length ? [...this.rules.safeCells] : undefined,
      dice: s.rolled && s.dice.length ? { values: [...s.dice], player: s.toMove } : undefined,
      marks: s.last ? [{ cell: s.last.from, kind: "from" }, { cell: s.last.to, kind: "to" }] : undefined,
    };
  }

  /** A token move goes from its cell to its target (0 = start, length + 1 = finish), as in the view's marks. */
  moveAnchors(s: RState, m: RMove): MoveAnchors {
    if (m.kind === "roll") return {};
    return { from: m.from, to: this.target(s.pos, s.toMove, m.from, m.die, s.rolled!) };
  }

  render(s: RState): string {
    const row = (p: number) => Array.from({ length: this.L }, (_, i) => {
      const k = this.countAt(s.pos, p, i + 1);
      return k ? String(k) : this.safe.has(i + 1) ? "+" : ".";
    }).join("");
    return [0, 1].map((p) => `P${p + 1} start ${this.countAt(s.pos, p, 0)} |${row(p)}| home ${this.finishedCount(s.pos, p)}`).join("\n") +
      (s.rolled ? `\nP${s.toMove + 1} to move, dice ${s.dice.join(" ")}` : `\nP${s.toMove + 1} to roll`);
  }
}
