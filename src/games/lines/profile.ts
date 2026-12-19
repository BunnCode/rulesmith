import type { Prediction, ProfileItem, ProfileOptions, ProfileSection, RuleProfile } from "../../core/profile.js";
import { solveValue, SolverLimitError } from "../../agents/solver.js";
import { Lines } from "./lines.js";
import type { LinesRules } from "./rules.js";

/**
 * Rule profile of a k-in-a-row ruleset (docs/measurement-strategy.md P3, P4).
 *  - the winning lines, and inert or degenerate settings;
 *  - theorems about perfect play that the rules satisfy, each with its conditions:
 *    strategy stealing, the pie rule's bound, Erdős–Selfridge / Beck (the second player can
 *    block every line), a pairing strategy (found as a certificate: two private cells per
 *    line), and immediate wins;
 *  - the exact value by search, when the board is small enough.
 * Together they bound the first player's result under perfect play. A sweep's game values
 * outside these bounds are bot artifacts, not properties of the rules.
 */

/** Positions the exact search may store by default (about 0.6 s on drop54). */
const DEFAULT_POSITIONS = 300_000;
/** Boards above this many cells are not searched by default (they hit the limit anyway). */
const SEARCH_CELLS = 25;
/** Up to this many cells the default profile also solves every opening move (drop54 would take 1.5 s). */
const OPENING_CELLS = 16;

export function linesProfile(rules: LinesRules, opts: ProfileOptions = {}): RuleProfile {
  const t0 = Date.now();
  const lines = winningLines(rules);
  const thms = theorems(rules, lines);
  const solved = trySolve(rules, opts.budget);
  const sections: ProfileSection[] = [
    linesSection(rules, lines, thms),
    theoremSection(rules, thms, solved),
  ];
  if (solved) sections.push(solvedSection(rules, solved));
  return { sections, ms: Date.now() - t0 };
}

// ---------------------------------------------------------------------------------------
// Winning lines.

interface WinningLines {
  /** Each line's cells (cell = y * width + x). */
  cells: number[][];
  byDirection: { label: string; count: number }[];
  /** Most lines through one cell. */
  maxPerCell: number;
}

const DIRS: [number, number, string][] = [[1, 0, "horizontal"], [0, 1, "vertical"], [1, 1, "diagonal ↗"], [1, -1, "diagonal ↘"]];

export function winningLines(r: LinesRules): WinningLines {
  const { width: w, height: h, k } = r;
  const cells: number[][] = [];
  const byDirection = DIRS.map(([dx, dy, label]) => {
    let count = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const ex = x + dx * (k - 1), ey = y + dy * (k - 1);
      if (ex < 0 || ex >= w || ey < 0 || ey >= h) continue;
      cells.push(Array.from({ length: k }, (_, i) => (y + dy * i) * w + (x + dx * i)));
      count++;
    }
    return { label, count };
  });
  const per = new Array<number>(w * h).fill(0);
  for (const l of cells) for (const c of l) per[c]++;
  return { cells, byDirection, maxPerCell: Math.max(...per) };
}

/**
 * A pairing certificate: two cells of its own for every line, no cell used twice (a
 * bipartite b-matching, by augmenting paths). The player who answers each stone in a pair
 * with the other cell can never be beaten by a line. Null when none exists.
 */
export function findPairing(cellsCount: number, lines: number[][]): [number, number][] | null {
  if (2 * lines.length > cellsCount) return null;
  const owner = new Int32Array(cellsCount).fill(-1); // cell -> slot (line * 2 + j)
  const slotsOf = (slot: number) => lines[slot >> 1];
  const augment = (slot: number, seen: Uint8Array): boolean => {
    for (const c of slotsOf(slot)) {
      if (seen[c]) continue;
      seen[c] = 1;
      if (owner[c] < 0 || augment(owner[c], seen)) { owner[c] = slot; return true; }
    }
    return false;
  };
  for (let slot = 0; slot < 2 * lines.length; slot++) {
    if (!augment(slot, new Uint8Array(cellsCount))) return null;
  }
  const pairs: number[][] = lines.map(() => []);
  owner.forEach((slot, c) => { if (slot >= 0) pairs[slot >> 1].push(c); });
  return pairs.map((p) => [p[0], p[1]]);
}

// ---------------------------------------------------------------------------------------
// Theorems: each one that applies narrows the first player's perfect-play result [lo, hi].

interface Theorem {
  name: string;
  applies: boolean;
  /** Why it applies or not (the conditions that failed). */
  why: string;
  /** What it implies when it applies. */
  claim: string;
  lo?: number;
  hi?: number;
}

interface TheoremSet {
  list: Theorem[];
  lo: number;
  hi: number;
  pairing: [number, number][] | null;
  /** Σ over lines of (1 + b)^(-k / b), b = stones per later turn (Erdős–Selfridge when b = 1). */
  esSum: number;
}

/** The first player's perfect-play result bounds [lo, hi] from every theorem that applies, and their names. */
export function linesBounds(r: LinesRules): { lo: number; hi: number; applied: string[] } {
  const T = theorems(r, winningLines(r));
  return { lo: T.lo, hi: T.hi, applied: T.list.filter((t) => t.applies).map((t) => t.name) };
}

function theorems(r: LinesRules, L: WinningLines): TheoremSet {
  const a = r.firstTurnStones, b = r.stonesPerTurn, k = r.k;
  const list: Theorem[] = [];
  const unmet = (conds: [boolean, string][]) => conds.filter(([ok]) => !ok).map(([, t]) => t);
  const add = (t: Omit<Theorem, "applies" | "why">, conds: [boolean, string][]) => {
    const failed = unmet(conds);
    list.push({ ...t, applies: failed.length === 0, why: failed.length ? `needs ${failed.join(", ")}` : "applies" });
  };
  // Results the first player gets when nobody can complete a line, and the bounds that follow.
  const boardFull = r.fullBoard === "draw" ? 0.5 : r.fullBoard === "firstLoses" ? 0 : 1;

  add({ name: "Opening win", claim: "the first player completes a line on the opening turn", lo: 1, hi: 1 },
    [[a >= k, `first-turn stones ≥ k (${a} < ${k})`], [!r.misere, "no misère"]]);

  // Second player wins at once: b >= k stones fill a line the opening didn't touch. Lines in
  // one row (or column) that don't overlap each need their own opening stone.
  const disjoint = Math.max(r.height * Math.floor(r.width / k), r.width * Math.floor(r.height / k));
  add({ name: "Reply win", claim: `the second player completes a line on their first turn: ${disjoint} lines that don't overlap need more than ${a} opening stone${a === 1 ? "" : "s"} to touch`, lo: 0, hi: 0 },
    [[b >= k, `stones per turn ≥ k (${b} < ${k})`], [a < k, "an opening that can't win at once"], [disjoint > a, "more non-overlapping lines than opening stones"], [!r.gravity, "no gravity"], [!r.misere, "no misère"], [!r.pie, "no pie rule"]]);

  add({ name: "Strategy stealing", claim: "an extra stone never hurts, so the first player can at least draw", lo: 0.5 },
    [[!r.gravity, "no gravity (an extra stone can lose a zugzwang)"], [!r.misere, "no misère"], [r.overline === "wins", "overlines that win"], [!r.pie, "no pie rule"], [a === b, "equal first and later turns"], [r.fullBoard === "draw", "a full board that's a draw"]]);

  add({ name: "Pie rule", claim: "the second player takes the better side of any opening, so the first player can at best draw", hi: 0.5 },
    [[r.pie, "the pie rule"], [r.fullBoard === "draw", "a full board that's a draw (otherwise the seats differ)"], [a < k || r.misere, "an opening that can't win before the swap"]]);

  const pairing = !r.gravity && !r.misere && a === 1 && b === 1 ? findPairing(r.width * r.height, L.cells) : null;
  add({ name: "Pairing strategy", claim: `every line has two cells of its own (${L.cells.length} pairs); a player who answers in the same pair can never be beaten by a line, so the result is the full-board rule's: ${resultText(boardFull)}`, lo: boardFull, hi: boardFull },
    [[!r.gravity, "no gravity"], [!r.misere, "no misère"], [a === 1 && b === 1, "one stone per turn"], [pairing !== null, `two private cells per line (${2 * L.cells.length} needed, ${r.width * r.height} cells)`]]);

  // Erdős–Selfridge (b = 1) and Beck's biased version (b stones a turn each): with Maker moving
  // first, Breaker blocks every line if Σ (1+b)^(-k/b) < 1/(1+b); with Breaker first, if < 1.
  const esSum = L.cells.length * (1 + b) ** (-k / b);
  const label = b === 1 ? "Erdős–Selfridge" : "Beck (biased Erdős–Selfridge)";
  add({ name: `${label}: second player blocks`, claim: `the second player can stop every line of the first player (Σ = ${esSum.toPrecision(3)} < ${(1 / (1 + b)).toFixed(2)}), so the first player can at best get the full-board result`, hi: boardFull },
    [[!r.gravity, "no gravity"], [!r.misere, "no misère"], [a <= b, "an opening no larger than later turns"], [esSum < 1 / (1 + b), `Σ (1+b)^(-k/b) < ${(1 / (1 + b)).toFixed(2)} (it is ${esSum.toPrecision(3)})`]]);
  const firstBound = a >= b ? 1 : 1 / (1 + b);
  add({ name: `${label}: first player blocks`, claim: `the first player can stop every line of the second player (Σ = ${esSum.toPrecision(3)} < ${firstBound.toFixed(2)}), so the first player gets at least the full-board result`, lo: boardFull },
    [[!r.gravity, "no gravity"], [!r.misere, "no misère"], [!r.pie, "no pie rule"], [esSum < firstBound, `Σ (1+b)^(-k/b) < ${firstBound.toFixed(2)} (it is ${esSum.toPrecision(3)})`]]);

  let lo = 0, hi = 1;
  for (const t of list) if (t.applies) {
    if (t.lo !== undefined) lo = Math.max(lo, t.lo);
    if (t.hi !== undefined) hi = Math.min(hi, t.hi);
  }
  return { list, lo, hi, pairing, esSum };
}

function resultText(v: number): string {
  return v === 1 ? "the first player wins" : v === 0 ? "the second player wins" : "a draw";
}

function boundsText(lo: number, hi: number): string {
  if (lo > hi) return "contradictory bounds (a bug in the profile)";
  if (lo === hi) return resultText(lo);
  if (lo === 0.5 && hi === 1) return "the first player at least draws";
  if (lo === 0 && hi === 0.5) return "the first player at best draws";
  return "not settled by any theorem here";
}

// ---------------------------------------------------------------------------------------
// Exact search.

interface Solved {
  value: number;
  /** Opening moves by result for the first player: wins, draws, losses (null if not solved). */
  openings: [number, number, number] | null;
}

function trySolve(r: LinesRules, budget: number | undefined): Solved | null {
  if (budget === undefined && r.width * r.height > SEARCH_CELLS) return null;
  const g = new Lines(r);
  const limit = budget ?? DEFAULT_POSITIONS;
  try {
    const s0 = g.initialState();
    const value = solveValue(g, s0, { maxPositions: limit });
    let openings: [number, number, number] | null = null;
    if (r.firstTurnStones === 1 && (budget !== undefined || r.width * r.height <= OPENING_CELLS)) {
      openings = [0, 0, 0];
      // Values after each opening stone (the memo is shared, so this mostly reuses the root search).
      for (const m of g.legalMoves(s0)) {
        const v = solveValue(g, g.applyMove(s0, m), { maxPositions: limit });
        openings[v > 0.5 ? 0 : v === 0.5 ? 1 : 2]++;
      }
    }
    return { value, openings };
  } catch (e) {
    if (e instanceof SolverLimitError) return null;
    throw e;
  }
}

// ---------------------------------------------------------------------------------------
// Sections.

function linesSection(r: LinesRules, L: WinningLines, T: TheoremSet): ProfileSection {
  const items: ProfileItem[] = [];
  const warn = (text: string) => items.push({ level: "warn", text });
  const info = (text: string) => items.push({ level: "info", text });
  info(`${L.cells.length} winning lines on ${r.width * r.height} cells; at most ${L.maxPerCell} through one cell.`);
  if (r.k > Math.min(r.width, r.height)) info(`k = ${r.k} is longer than the board's short side: lines run only ${r.width >= r.k ? "horizontally" : "vertically"}, with no diagonals.`);
  if (r.overline === "doesNotWin" && r.k >= Math.max(r.width, r.height)) warn("Overlines can't happen: no line longer than k fits on this board, so the overline rule does nothing.");
  if (r.firstTurnStones >= r.k && !r.misere) warn(`The first player places ${r.firstTurnStones} stones on the opening turn, enough for a line of ${r.k}: the game ends at once.`);
  if (r.stonesPerTurn >= r.k && !r.misere) warn(`A turn places ${r.stonesPerTurn} stones, enough for a line of ${r.k}: any turn that starts with a line free of opposing stones wins.`);
  if (r.pie && r.firstTurnStones > 1 && r.stonesPerTurn === 1) info("With the pie rule the second player judges the whole opening turn, all its stones together.");
  if (r.fullBoard !== "draw" && r.misere) info("Misère with a decisive full board: avoiding lines and filling the board are both goals.");
  if (T.pairing) info(`Pairing found: every line has two private cells, e.g. ${T.pairing.slice(0, 3).map(([x, y]) => `${cellName(r, x)}–${cellName(r, y)}`).join(", ")}${T.pairing.length > 3 ? ", …" : ""}.`);
  return {
    id: "lines",
    title: "Winning lines",
    note: "The k-in-a-row lines the rules allow, and settings that make the game degenerate or do nothing.",
    kind: "rule",
    method: "exact",
    assumptions: [],
    table: {
      columns: ["direction", "lines"],
      formats: ["text", "int"],
      rows: [...L.byDirection.filter((d) => d.count > 0).map((d) => [d.label, d.count]), ["all", L.cells.length]],
    },
    items,
  };
}

function theoremSection(r: LinesRules, T: TheoremSet, solved: Solved | null): ProfileSection {
  const items: ProfileItem[] = [];
  const v = solved?.value;
  if (v !== undefined && (v < T.lo - 1e-9 || v > T.hi + 1e-9)) {
    items.push({ level: "warn", text: `The exact search (${resultText(v)}) contradicts these bounds: a bug in the profile or the engine.` });
  }
  const settled = T.list.filter((t) => t.applies).map((t) => t.name);
  items.push({ level: "info", text: `With perfect play: ${boundsText(T.lo, T.hi)}${settled.length ? ` (${settled.join("; ")})` : ""}.` });
  const predictions: Prediction[] = [];
  if (solved) {
    // The exact solution below gives the predictions.
  } else if (T.lo === T.hi) {
    predictions.push(...exactPredictions(T.lo, settled.join("; ")));
  } else {
    if (T.lo > 0) predictions.push({ metric: "firstSeatResult", value: T.lo, bound: "atLeast", basis: `perfect play (${settled.join("; ")}); a sweep below it measures the bots` });
    if (T.hi < 1) predictions.push({ metric: "firstSeatResult", value: T.hi, bound: "atMost", basis: `perfect play (${settled.join("; ")}); a sweep above it measures the bots` });
  }
  return {
    id: "theorems",
    title: "What theory says about perfect play",
    note: "Theorems about k-in-a-row games, with the conditions each needs. Those that apply bound the first player's result with perfect play; a sweep's seat result outside the bounds is a bot artifact.",
    kind: "value",
    method: T.lo === T.hi ? "exact" : "bound",
    assumptions: [],
    table: {
      columns: ["theorem", "", "conclusion"],
      formats: ["text", "text", "text"],
      rows: T.list.map((t) => [t.name, t.applies ? "applies" : "–", t.applies ? t.claim : t.why]),
    },
    items,
    predictions,
  };
}

function solvedSection(r: LinesRules, s: Solved): ProfileSection {
  const items: ProfileItem[] = [{ level: "info", text: `Solved by exhaustive search: ${resultText(s.value)}.` }];
  if (s.openings) {
    const [w, d, l] = s.openings;
    const n = w + d + l;
    const best = s.value === 1 ? `${w} of ${n} opening cells win` : s.value === 0.5 ? `${d} of ${n} opening cells keep the draw${l ? ` (${l} lose)` : ""}` : "every opening cell loses";
    items.push({ level: "info", text: `${best}${r.pie ? " (before the swap decision)" : ""}.` });
  }
  return {
    id: "solved",
    title: "Exact solution",
    note: "The game searched to the end with perfect play by both sides (the `perfect` agent's solver).",
    kind: "value",
    method: "exact",
    assumptions: [],
    items,
    predictions: exactPredictions(s.value, "exhaustive search"),
  };
}

/** What a sweep of perfect players would measure in a game whose value is v (no chance in `lines`). */
function exactPredictions(v: number, basis: string): Prediction[] {
  const out: Prediction[] = [
    { metric: "firstSeatResult", value: v, basis: `perfect play (${basis})` },
    { metric: "drawRate", value: v === 0.5 ? 1 : 0, basis: `perfect play (${basis})` },
  ];
  if (v !== 0.5) out.push({ metric: "firstPlayerShare", value: v, basis: `perfect play (${basis})` });
  return out;
}

function cellName(r: LinesRules, c: number): string {
  return String.fromCharCode(97 + (c % r.width)) + (Math.floor(c / r.width) + 1);
}
