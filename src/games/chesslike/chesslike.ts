import { drawOutcome, winOutcome, type Game, type GridView, type MoveAnchors, type MoveHints, type Outcome, type PlayerId } from "../../core/game.js";
import { parseBetza, type MoveRule } from "./betza.js";
import type { ChesslikeRules } from "./rules.js";

/**
 * Generic engine for chess-like games, driven entirely by a ChesslikeRules object.
 *
 * Board encoding: Int8Array, 0 = empty, +(t+1) = player 0's piece of type t,
 * -(t+1) = player 1's. Square index = y * width + x; player 0 starts at y = 0.
 */

export interface CState {
  board: Int8Array;
  /** 1 if the piece currently on this square has moved (for "i" initial-only moves). */
  moved: Uint8Array;
  toMove: PlayerId;
  ply: number;
  sinceProgress: number;
  /** Set when the game ended because of the last move (capture/goal/limits). */
  terminal: Outcome | null;
  /** Lazily computed caches (safe because states are never mutated after creation). */
  _legal?: CMove[];
  _outcome?: Outcome | null;
}

export interface CMove {
  from: number;
  to: number;
  /** Piece type index to promote to, or -1. */
  promo: number;
}

interface PieceType {
  symbol: string;
  name: string;
  rules: MoveRule[];
  value: number;
  royal: boolean;
  promotesTo: number[];
  goal: boolean;
}

/** Average number of squares a piece attacks on an empty board — a classic value proxy. */
export function averageMobility(rules: MoveRule[], width: number, height: number): number {
  let total = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    for (const r of rules) {
      if (!r.canCapture || r.initialOnly) continue;
      for (let k = 1; k <= r.maxSteps; k++) {
        const nx = x + r.dx * k, ny = y + r.dy * k;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) break;
        total++;
      }
    }
  }
  return total / (width * height);
}

/**
 * Squares a piece reaches from the centre of an empty size × size board, seen from player
 * 0 (forward = up): for the editor's piece preview. A square reached by several rules
 * merges their flags; `initialOnly` means only first-move rules reach it.
 */
export function pieceReach(rules: MoveRule[], size: number): { from: number; squares: Map<number, { move: boolean; capture: boolean; initialOnly: boolean }> } {
  const c = Math.floor(size / 2);
  const squares = new Map<number, { move: boolean; capture: boolean; initialOnly: boolean }>();
  for (const r of rules) {
    for (let k = 1; k <= r.maxSteps; k++) {
      const x = c + r.dx * k, y = c + r.dy * k;
      if (x < 0 || y < 0 || x >= size || y >= size) break;
      const i = y * size + x;
      const prev = squares.get(i);
      squares.set(i, {
        move: (prev?.move ?? false) || r.canMove,
        capture: (prev?.capture ?? false) || r.canCapture,
        initialOnly: (prev ? prev.initialOnly : true) && r.initialOnly,
      });
    }
  }
  return { from: c * size + c, squares };
}

/** Rough auto value: 0.4 × average mobility reproduces N≈2.1, B≈3.5, R≈5.6, Q≈9.1 on 8x8. */
export function estimateValue(rules: MoveRule[], width: number, height: number): number {
  return Math.max(0.5, Math.round(averageMobility(rules, width, height) * 0.4 * 10) / 10);
}

export class Chesslike implements Game<CState, CMove> {
  readonly family = "chesslike";
  readonly numPlayers = 2;
  readonly name: string;
  readonly types: PieceType[];
  private readonly symIndex = new Map<string, number>();
  private readonly w: number;
  private readonly h: number;
  private readonly hasRoyal: boolean;
  private readonly materialScale: number;

  constructor(readonly rules: ChesslikeRules) {
    this.name = rules.name;
    this.w = rules.width;
    this.h = rules.height;
    const symbols = Object.keys(rules.pieces);
    symbols.forEach((s, i) => this.symIndex.set(s, i));
    this.types = symbols.map((s) => {
      const spec = rules.pieces[s];
      const moveRules = parseBetza(spec.betza);
      return {
        symbol: s,
        name: spec.name,
        rules: moveRules,
        value: spec.royal ? 0 : spec.value ?? estimateValue(moveRules, this.w, this.h),
        royal: !!spec.royal,
        promotesTo: (spec.promotesTo ?? []).map((p) => {
          const i = this.symIndex.get(p);
          if (i === undefined) throw new Error(`${s} promotes to unknown piece ${p}`);
          return i;
        }),
        goal: (rules.goalPieces ?? []).includes(s),
      };
    });
    this.hasRoyal = this.types.some((t) => t.royal);
    if (symbols.length > 127) throw new Error("Too many piece types");
    let startMaterial = 0;
    for (const row of rules.setup) for (const c of row) {
      if (c !== ".") startMaterial += this.types[this.typeOf(c)].value;
    }
    this.materialScale = Math.max(2, startMaterial * 0.25);
  }

  private typeOf(symbol: string): number {
    const i = this.symIndex.get(symbol);
    if (i === undefined) throw new Error(`Setup uses unknown piece "${symbol}"`);
    return i;
  }

  initialState(): CState {
    const { w, h } = this;
    const board = new Int8Array(w * h);
    this.rules.setup.forEach((row, y) => {
      if (row.length !== w) throw new Error(`Setup row "${row}" is not ${w} wide`);
      // floor: on odd heights the middle rank would be shared with the mirrored setup.
      if (y >= Math.floor(h / 2)) throw new Error("Setup overlaps the opponent's half");
      for (let x = 0; x < w; x++) {
        if (row[x] === ".") continue;
        const t = this.typeOf(row[x]);
        board[y * w + x] = t + 1;
        const ox = this.rules.mirror === "rotate" ? w - 1 - x : x;
        board[(h - 1 - y) * w + ox] = -(t + 1);
      }
    });
    return {
      board, moved: new Uint8Array(w * h), toMove: 0, ply: 0, sinceProgress: 0, terminal: null,
    };
  }

  actor(s: CState): PlayerId | null {
    return this.outcome(s) ? null : s.toMove;
  }

  private owner(v: number): PlayerId {
    return v > 0 ? 0 : 1;
  }

  /** Converts a rule's piece-relative vector into board coordinates for `player`. */
  private orient(r: MoveRule, player: PlayerId): [number, number] {
    if (player === 0) return [r.dx, r.dy];
    return [this.rules.mirror === "rotate" ? -r.dx : r.dx, -r.dy];
  }

  private inPromoZone(y: number, player: PlayerId): boolean {
    return player === 0 ? y >= this.h - this.rules.promotionZone : y < this.rules.promotionZone;
  }

  private pseudoMoves(board: Int8Array, moved: Uint8Array, player: PlayerId): CMove[] {
    const { w, h } = this;
    const out: CMove[] = [];
    for (let sq = 0; sq < board.length; sq++) {
      const v = board[sq];
      if (v === 0 || this.owner(v) !== player) continue;
      const type = this.types[Math.abs(v) - 1];
      const x0 = sq % w, y0 = (sq / w) | 0;
      const seen = new Set<number>();
      for (const r of type.rules) {
        if (r.initialOnly && moved[sq]) continue;
        const [dx, dy] = this.orient(r, player);
        for (let k = 1; k <= r.maxSteps; k++) {
          const x = x0 + dx * k, y = y0 + dy * k;
          if (x < 0 || y < 0 || x >= w || y >= h) break;
          const to = y * w + x;
          const target = board[to];
          const ok = target === 0 ? r.canMove : this.owner(target) !== player && r.canCapture;
          if (ok && !seen.has(to)) {
            seen.add(to);
            if (type.promotesTo.length && this.inPromoZone(y, player)) {
              for (const p of type.promotesTo) out.push({ from: sq, to, promo: p });
            } else {
              out.push({ from: sq, to, promo: -1 });
            }
          }
          if (target !== 0) break; // riders are blocked; leapers have maxSteps 1 anyway
        }
      }
    }
    return out;
  }

  /** Is any of `player`'s royal pieces attacked by the opponent on this board? */
  private royalAttacked(board: Int8Array, player: PlayerId): boolean {
    const { w, h } = this;
    const opp = 1 - player;
    for (let sq = 0; sq < board.length; sq++) {
      const v = board[sq];
      if (v === 0 || this.owner(v) !== opp) continue;
      const type = this.types[Math.abs(v) - 1];
      const x0 = sq % w, y0 = (sq / w) | 0;
      for (const r of type.rules) {
        if (!r.canCapture) continue;
        // Initial-only captures are rare; treat conservatively as available.
        const [dx, dy] = this.orient(r, opp);
        for (let k = 1; k <= r.maxSteps; k++) {
          const x = x0 + dx * k, y = y0 + dy * k;
          if (x < 0 || y < 0 || x >= w || y >= h) break;
          const t = board[y * w + x];
          if (t !== 0) {
            if (this.owner(t) === player && this.types[Math.abs(t) - 1].royal) return true;
            break;
          }
        }
      }
    }
    return false;
  }

  legalMoves(s: CState): CMove[] {
    // outcome() computes and caches the legal moves of every non-terminal state.
    return this.outcome(s) ? [] : s._legal!;
  }

  private computeLegal(s: CState): CMove[] {
    const pseudo = this.pseudoMoves(s.board, s.moved, s.toMove);
    if (!this.rules.checkRule || !this.hasRoyal) return pseudo;
    const scratch = s.board.slice();
    return pseudo.filter((m) => {
      const captured = scratch[m.to];
      const piece = scratch[m.from];
      scratch[m.to] = m.promo >= 0 ? Math.sign(piece) * (m.promo + 1) : piece;
      scratch[m.from] = 0;
      const ok = !this.royalAttacked(scratch, s.toMove);
      scratch[m.from] = piece;
      scratch[m.to] = captured;
      return ok;
    });
  }

  applyMove(s: CState, m: CMove): CState {
    const board = s.board.slice();
    const moved = s.moved.slice();
    const piece = board[m.from];
    const captured = board[m.to];
    const mover = s.toMove;
    board[m.to] = m.promo >= 0 ? Math.sign(piece) * (m.promo + 1) : piece;
    board[m.from] = 0;
    moved[m.to] = 1;
    moved[m.from] = 0;
    const progress = captured !== 0 || m.promo >= 0;
    const next: CState = {
      board, moved, toMove: 1 - mover, ply: s.ply + 1,
      sinceProgress: progress ? 0 : s.sinceProgress + 1, terminal: null,
    };

    // Immediate wins caused by this move.
    if (captured !== 0 && this.types[Math.abs(captured) - 1].royal && !this.hasPiece(board, 1 - mover, true)) {
      next.terminal = winOutcome(2, mover, "royal-captured");
    } else if (this.rules.eliminationLoses && !this.hasPiece(board, 1 - mover, false)) {
      next.terminal = winOutcome(2, mover, "elimination");
    } else if (this.types[Math.abs(board[m.to]) - 1].goal &&
               ((mover === 0 && ((m.to / this.w) | 0) === this.h - 1) ||
                (mover === 1 && ((m.to / this.w) | 0) === 0))) {
      next.terminal = winOutcome(2, mover, "reached-goal");
    } else if (next.ply >= this.rules.maxPlies) {
      next.terminal = drawOutcome(2, "move-limit");
    } else if (this.rules.noProgressPlies > 0 && next.sinceProgress >= this.rules.noProgressPlies) {
      next.terminal = drawOutcome(2, "no-progress");
    }
    return next;
  }

  private hasPiece(board: Int8Array, player: PlayerId, royalOnly: boolean): boolean {
    for (const v of board) {
      if (v === 0 || this.owner(v) !== player) continue;
      if (!royalOnly || this.types[Math.abs(v) - 1].royal) return true;
    }
    return false;
  }

  outcome(s: CState): Outcome | null {
    if (s._outcome !== undefined) return s._outcome;
    if (s.terminal) return (s._outcome = s.terminal);
    const legal = this.computeLegal(s);
    s._legal = legal;
    if (legal.length > 0) return (s._outcome = null);
    const me = s.toMove;
    if (this.rules.checkRule && this.hasRoyal && this.royalAttacked(s.board, me)) {
      return (s._outcome = winOutcome(2, 1 - me, "checkmate"));
    }
    const r = this.rules.stalemate;
    return (s._outcome = r === "draw" ? drawOutcome(2, "stalemate") : winOutcome(2, r === "win" ? me : 1 - me, "stalemate"));
  }

  /** Material balance (+ a little pawn/goal advancement), squashed to an expected result per player. */
  evaluate(s: CState): number[] {
    const v0 = (1 + Math.tanh(this.materialBalance(s) / this.materialScale)) / 2;
    return [v0, 1 - v0];
  }

  /** Player 0's material minus player 1's, plus advancement bonuses. */
  private materialBalance(s: CState): number {
    const { w, h } = this;
    let score = 0;
    for (let sq = 0; sq < s.board.length; sq++) {
      const v = s.board[sq];
      if (v === 0) continue;
      const t = this.types[Math.abs(v) - 1];
      const owner = this.owner(v);
      let val = t.value;
      if (t.promotesTo.length || t.goal) {
        const y = (sq / w) | 0;
        const progress = owner === 0 ? y / (h - 1) : (h - 1 - y) / (h - 1);
        val += (t.goal ? 2 : 0.3) * progress * progress;
      }
      score += owner === 0 ? val : -val;
    }
    return score;
  }

  /** Piece-count difference (own minus opponent's) per piece type, for learning piece values. */
  features(s: CState, p: PlayerId): number[] {
    const f = new Array<number>(this.types.length).fill(0);
    for (const v of s.board) if (v !== 0) f[Math.abs(v) - 1] += this.owner(v) === p ? 1 : -1;
    return f;
  }

  /** Captures (most valuable victim, least valuable attacker first) and promotions are noisy. */
  moveHints(s: CState, m: CMove): MoveHints {
    const victim = s.board[m.to];
    if (victim === 0 && m.promo < 0) return {};
    let priority = m.promo >= 0 ? 50 + this.types[m.promo].value : 0;
    if (victim !== 0) {
      const v = this.types[Math.abs(victim) - 1];
      priority += 100 + (v.royal ? 1000 : 10 * v.value) - this.types[Math.abs(s.board[m.from]) - 1].value;
    }
    return { noisy: true, priority };
  }

  squareName(sq: number): string {
    return String.fromCharCode(97 + (sq % this.w)) + (((sq / this.w) | 0) + 1);
  }

  moveToString(s: CState, m: CMove): string {
    const t = this.types[Math.abs(s.board[m.from]) - 1];
    const cap = s.board[m.to] !== 0 ? "x" : "-";
    const promo = m.promo >= 0 ? "=" + this.types[m.promo].symbol : "";
    return `${t.symbol}${this.squareName(m.from)}${cap}${this.squareName(m.to)}${promo}`;
  }

  view(s: CState, lastMove?: CMove): GridView {
    const cells = Array.from(s.board, (v) => {
      if (v === 0) return null;
      const t = this.types[Math.abs(v) - 1];
      return { glyph: t.symbol, owner: this.owner(v), ...(t.royal ? { royal: true } : {}) };
    });
    return {
      kind: "grid", width: this.w, height: this.h, cells,
      marks: lastMove ? [{ cell: lastMove.from, kind: "from" }, { cell: lastMove.to, kind: "to" }] : undefined,
      legend: Object.fromEntries(this.types.map((t) => [t.symbol, t.name])),
    };
  }

  moveAnchors(_s: CState, m: CMove): MoveAnchors {
    return { from: m.from, to: m.to };
  }

  render(s: CState): string {
    const lines: string[] = [];
    for (let y = this.h - 1; y >= 0; y--) {
      let line = String(y + 1).padStart(2) + " ";
      for (let x = 0; x < this.w; x++) {
        const v = s.board[y * this.w + x];
        if (v === 0) line += " .";
        else {
          const sym = this.types[Math.abs(v) - 1].symbol;
          line += " " + (v > 0 ? sym.toUpperCase() : sym.toLowerCase());
        }
      }
      lines.push(line);
    }
    lines.push("    " + Array.from({ length: this.w }, (_, x) => String.fromCharCode(97 + x)).join(" "));
    return lines.join("\n");
  }
}
