import { drawOutcome, winOutcome, type Game, type GridView, type MoveAnchors, type MoveHints, type Outcome, type PlayerId } from "../../core/game.js";
import type { LinesRules } from "./rules.js";

/**
 * Engine for k-in-a-row placement games, driven by a LinesRules object.
 *
 * Board: Uint8Array, 0 = empty, 1 = player 0's stone, 2 = player 1's; cell = y * width + x,
 * y = 0 is the bottom row (where gravity drops stones). A move is the cell a stone lands
 * on, or SWAP (pie rule). Multi-stone turns are one ply per stone: the same player keeps
 * moving until the turn's stones are placed.
 */

export const SWAP = -1;
export type LMove = number;

export interface LState {
  board: Uint8Array;
  toMove: PlayerId;
  /** Stones still to place in the current turn. */
  stonesLeft: number;
  /** Turn number (0 = the first player's opening turn). */
  turn: number;
  ply: number;
  /** Cells placed (or SWAP) in the last ply, for display. */
  last: number;
  outcome: Outcome | null;
  _legal?: LMove[];
}

const DIRS: [number, number][] = [[1, 0], [0, 1], [1, 1], [1, -1]];

export class Lines implements Game<LState, LMove> {
  readonly family = "lines";
  readonly numPlayers = 2;
  readonly name: string;
  private readonly w: number;
  private readonly h: number;
  /** Every k-cell line on the board. */
  private readonly windows: Int16Array[];
  /** Indices into `windows` for each cell. */
  private readonly windowsByCell: number[][];
  /** Weight of a window holding c stones of one colour only (index c). */
  private readonly weight: number[];
  private readonly scale: number;

  constructor(readonly rules: LinesRules) {
    this.name = rules.name;
    this.w = rules.width;
    this.h = rules.height;
    const { w, h } = this, k = rules.k;
    this.windows = [];
    this.windowsByCell = Array.from({ length: w * h }, () => []);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      for (const [dx, dy] of DIRS) {
        const ex = x + dx * (k - 1), ey = y + dy * (k - 1);
        if (ex < 0 || ex >= w || ey < 0 || ey >= h) continue;
        const cells = new Int16Array(k);
        for (let i = 0; i < k; i++) cells[i] = (y + dy * i) * w + (x + dx * i);
        for (const c of cells) this.windowsByCell[c].push(this.windows.length);
        this.windows.push(cells);
      }
    }
    // Each extra stone in an unblocked window counts three times as much; one window a
    // stone short of k is worth about 1 on the tanh scale.
    this.weight = Array.from({ length: k + 1 }, (_, c) => (c === 0 ? 0 : 3 ** (c - 1)));
    this.scale = 1 / Math.max(1, 3 ** Math.max(0, k - 2));
  }

  initialState(): LState {
    return {
      board: new Uint8Array(this.w * this.h), toMove: 0, stonesLeft: this.rules.firstTurnStones,
      turn: 0, ply: 0, last: -2, outcome: null,
    };
  }

  actor(s: LState): PlayerId | null {
    return s.outcome ? null : s.toMove;
  }

  private canSwap(s: LState): boolean {
    return this.rules.pie && s.turn === 1 && s.stonesLeft === this.rules.stonesPerTurn;
  }

  legalMoves(s: LState): LMove[] {
    if (s.outcome) return [];
    if (s._legal) return s._legal;
    const out: LMove[] = [];
    const { w, h } = this;
    if (this.rules.gravity) {
      for (let x = 0; x < w; x++) {
        for (let y = 0; y < h; y++) if (s.board[y * w + x] === 0) { out.push(y * w + x); break; }
      }
    } else {
      for (let c = 0; c < s.board.length; c++) if (s.board[c] === 0) out.push(c);
    }
    if (this.canSwap(s)) out.push(SWAP);
    return (s._legal = out);
  }

  applyMove(s: LState, m: LMove): LState {
    const board = s.board.slice();
    const mover = s.toMove;
    if (m === SWAP) {
      for (let c = 0; c < board.length; c++) if (board[c] === 1) board[c] = 2;
      return { board, toMove: 0, stonesLeft: this.rules.stonesPerTurn, turn: s.turn + 1, ply: s.ply + 1, last: SWAP, outcome: null };
    }
    if (board[m] !== 0) throw new Error(`cell ${this.cellName(m)} is occupied`);
    board[m] = mover + 1;
    let outcome: Outcome | null = null;
    if (this.completesLine(board, m)) {
      outcome = winOutcome(2, this.rules.misere ? 1 - mover : mover, this.rules.misere ? "made-line-misere" : "line");
    } else if (!board.includes(0)) {
      const r = this.rules.fullBoard;
      outcome = r === "draw" ? drawOutcome(2, "board-full") : winOutcome(2, r === "firstLoses" ? 1 : 0, "board-full");
    }
    const endTurn = s.stonesLeft <= 1;
    return {
      board,
      toMove: endTurn ? 1 - mover : mover,
      stonesLeft: endTurn ? this.rules.stonesPerTurn : s.stonesLeft - 1,
      turn: endTurn ? s.turn + 1 : s.turn,
      ply: s.ply + 1,
      last: m,
      outcome,
    };
  }

  /** Does the stone just placed on `cell` make a winning line? */
  private completesLine(board: Uint8Array, cell: number): boolean {
    const { w, h } = this, v = board[cell], x0 = cell % w, y0 = (cell / w) | 0;
    for (const [dx, dy] of DIRS) {
      let run = 1;
      for (const sgn of [1, -1]) {
        for (let i = 1; ; i++) {
          const x = x0 + sgn * dx * i, y = y0 + sgn * dy * i;
          if (x < 0 || x >= w || y < 0 || y >= h || board[y * w + x] !== v) break;
          run++;
        }
      }
      if (this.rules.overline === "wins" ? run >= this.rules.k : run === this.rules.k) return true;
    }
    return false;
  }

  outcome(s: LState): Outcome | null {
    return s.outcome;
  }

  /**
   * Open windows (k-lines holding only one colour), weighted 3× per extra stone, squashed
   * to an expected result. A small bonus goes to the side to move (it moves first into
   * the next window). Misère flips it.
   */
  evaluate(s: LState): number[] {
    let d = 0;
    for (const win of this.windows) {
      let c0 = 0, c1 = 0;
      for (const c of win) {
        const v = s.board[c];
        if (v === 1) c0++; else if (v === 2) c1++;
      }
      if (c1 === 0) d += this.weight[c0];
      else if (c0 === 0) d -= this.weight[c1];
    }
    d = d * this.scale + (s.toMove === 0 ? 0.25 : -0.25);
    if (this.rules.misere) d = -d;
    const v0 = (1 + Math.tanh(0.5 * d)) / 2;
    return [v0, 1 - v0];
  }

  /** Stones of each colour on the board (own minus opponent's is the feature). */
  features(s: LState, p: PlayerId): number[] {
    let own = 0, opp = 0;
    for (const v of s.board) if (v === p + 1) own++; else if (v !== 0) opp++;
    return [own - opp];
  }

  /** Cells in busy windows first (they make or block lines); search tries them early. */
  moveHints(s: LState, m: LMove): MoveHints {
    if (m === SWAP) return { priority: 1 };
    let priority = 0;
    for (const wi of this.windowsByCell[m]) {
      let c0 = 0, c1 = 0;
      for (const c of this.windows[wi]) {
        const v = s.board[c];
        if (v === 1) c0++; else if (v === 2) c1++;
      }
      if (c0 === 0 || c1 === 0) priority += (c0 + c1) * (c0 + c1);
    }
    return { priority };
  }

  stateKey(s: LState): string {
    let k = "";
    for (const v of s.board) k += v;
    return `${k}|${s.toMove}${s.stonesLeft}${this.canSwap(s) ? "p" : ""}`;
  }

  cellName(c: number): string {
    return String.fromCharCode(97 + (c % this.w)) + (((c / this.w) | 0) + 1);
  }

  moveToString(_s: LState, m: LMove): string {
    return m === SWAP ? "swap" : this.cellName(m);
  }

  view(s: LState): GridView {
    return {
      kind: "grid", width: this.w, height: this.h,
      cells: Array.from(s.board, (v) => (v === 0 ? null : { glyph: "", owner: v - 1 })),
      marks: s.last >= 0 ? [{ cell: s.last, kind: "to" }] : undefined,
    };
  }

  /** A placement is a click on its cell; the pie-rule swap has no cell (move list only). */
  moveAnchors(_s: LState, m: LMove): MoveAnchors {
    return m === SWAP ? {} : { to: m };
  }

  render(s: LState): string {
    const lines: string[] = [];
    for (let y = this.h - 1; y >= 0; y--) {
      let line = String(y + 1).padStart(2) + " ";
      for (let x = 0; x < this.w; x++) line += " " + ".XO"[s.board[y * this.w + x]];
      lines.push(line);
    }
    lines.push("    " + Array.from({ length: this.w }, (_, x) => String.fromCharCode(97 + x)).join(" "));
    return lines.join("\n");
  }
}
