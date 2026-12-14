/**
 * A practical subset of Betza notation, the standard way of describing
 * fairy-chess pieces. Lets a designer invent pieces as data, e.g.
 *   "N"           knight
 *   "WW" or "R"   rook (doubled atom = rider/slider)
 *   "W3"          slides up to 3 squares orthogonally
 *   "mfWcfF"      chess pawn without the double step
 *   "ifmW2"       may move 1-2 squares forward, only on its first move
 *   "FD"          a leaper combining ferz and dabbaba
 *
 * Atoms (base leap):  W(0,1) F(1,1) D(0,2) N(1,2) A(2,2) H(0,3) C(1,3) Z(2,3) G(3,3)
 * Shorthands:         K = WF, R = WW, B = FF, Q = WWFF
 * Modifiers (prefix): m = move only, c = capture only, i = only on the piece's first move,
 *                     f/b/l/r = forward/backward/left/right, v = f+b, s = l+r.
 *                     A vertical letter followed by a horizontal one ("fl") means that
 *                     diagonal-ish direction (intersection); otherwise letters are unions.
 * Leapers jump over pieces; riders are blocked.
 *
 * Not supported (yet): hoppers (cannon), bent riders, hook movers, "ff"/"fs" narrow oblique
 * directions, zero/limited-range combinations beyond a numeric suffix.
 */

export interface MoveRule {
  dx: number;
  /** Positive = towards the opponent, from the owner's point of view. */
  dy: number;
  /** 1 for a leaper; >1 or Infinity for a rider/slider. */
  maxSteps: number;
  canMove: boolean;
  canCapture: boolean;
  initialOnly: boolean;
}

const ATOMS: Record<string, [number, number]> = {
  W: [0, 1], F: [1, 1], D: [0, 2], N: [1, 2], A: [2, 2],
  H: [0, 3], C: [1, 3], Z: [2, 3], G: [3, 3],
};
const SHORTHAND: Record<string, string> = { K: "WF", R: "WW", B: "FF", Q: "WWFF" };

function symmetries(a: number, b: number): [number, number][] {
  const out = new Map<string, [number, number]>();
  for (const [x, y] of [[a, b], [b, a]]) {
    for (const sx of [1, -1]) for (const sy of [1, -1]) {
      const v: [number, number] = [x * sx, y * sy];
      out.set(v.join(","), v);
    }
  }
  return [...out.values()];
}

type DirPred = (dx: number, dy: number) => boolean;

function parseDirections(letters: string): DirPred | null {
  if (!letters) return null;
  const preds: DirPred[] = [];
  const single: Record<string, DirPred> = {
    f: (_, dy) => dy > 0, b: (_, dy) => dy < 0,
    l: (dx) => dx < 0, r: (dx) => dx > 0,
    v: (dx) => dx === 0, s: (_, dy) => dy === 0,
  };
  for (let i = 0; i < letters.length; i++) {
    const c = letters[i], n = letters[i + 1];
    if ((c === "f" || c === "b") && (n === "l" || n === "r")) {
      const p1 = single[c], p2 = single[n];
      preds.push((dx, dy) => p1(dx, dy) && p2(dx, dy));
      i++;
    } else if (c === "v") {
      preds.push((dx, dy) => dy !== 0 && (dx === 0 || Math.abs(dy) > Math.abs(dx)));
    } else if (c === "s") {
      preds.push((dx, dy) => dx !== 0 && (dy === 0 || Math.abs(dx) > Math.abs(dy)));
    } else {
      preds.push(single[c]);
    }
  }
  return (dx, dy) => preds.some((p) => p(dx, dy));
}

export function parseBetza(notation: string): MoveRule[] {
  // Expand shorthands, carrying any modifiers to each expanded atom.
  const expanded = notation.replace(/([a-z]*)([KRBQ])(\d*)/g, (_, mods: string, letter: string, num: string) =>
    SHORTHAND[letter].match(/(.)\1?/g)!.map((atom) => mods + atom + num).join(""));

  const rules: MoveRule[] = [];
  const re = /([a-z]*)([A-Z])(\2?)(\d*)/g;
  let m: RegExpExecArray | null;
  let consumed = 0;
  while ((m = re.exec(expanded))) {
    if (m.index !== consumed) throw new Error(`Bad Betza "${notation}" near "${expanded.slice(consumed)}"`);
    consumed = re.lastIndex;
    const [, mods, atom, doubled, num] = m;
    const base = ATOMS[atom];
    if (!base) throw new Error(`Unknown Betza atom "${atom}" in "${notation}"`);
    for (const c of mods) {
      if (!"mcifblrvs".includes(c)) throw new Error(`Unsupported Betza modifier "${c}" in "${notation}"`);
    }
    const canMove = !mods.includes("c") || mods.includes("m");
    const canCapture = !mods.includes("m") || mods.includes("c");
    const initialOnly = mods.includes("i");
    const dirs = parseDirections(mods.replace(/[mci]/g, ""));
    const maxSteps = num ? Number(num) : doubled ? Infinity : 1;
    for (const [dx, dy] of symmetries(base[0], base[1])) {
      if (dirs && !dirs(dx, dy)) continue;
      rules.push({ dx, dy, maxSteps, canMove, canCapture, initialOnly });
    }
  }
  if (consumed !== expanded.length) throw new Error(`Bad Betza "${notation}"`);
  return rules;
}
