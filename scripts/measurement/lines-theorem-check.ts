// Phase A4 check (docs/measurement-strategy.md §8): every theorem the lines profile applies must
// agree with the exact solver. Sweeps ~4,300 small rulesets (all knob combinations on boards up
// to 16 cells) and prints any ruleset whose solved value falls outside the theorem bounds,
// grouped by the theorems that applied. About 90 s.
// Run: npx tsx scripts/measurement/lines-theorem-check.ts
import { resolveRules } from "../../src/games/registry.js";
import { linesBounds } from "../../src/games/lines/profile.js";
import { Lines } from "../../src/games/lines/lines.js";
import { solveValue } from "../../src/agents/solver.js";
const groups = new Map<string, string[]>();
let n = 0, bad = 0, settled = 0, bounded = 0, unsolved = 0; const applied = new Map<string, number>();
const t0 = Date.now();
for (const [w, h] of [[3, 3], [4, 3], [3, 4], [5, 2], [2, 5], [4, 4], [5, 3]]) for (const k of [2, 3, 4, 5]) {
  if (k > Math.max(w, h)) continue;
  for (const gravity of [false, true]) for (const pie of [false, true]) for (const misere of [false, true])
  for (const overline of ["wins", "doesNotWin"]) for (const fullBoard of ["draw", "firstLoses", "secondLoses"])
  for (const [a, b] of [[1, 1], [1, 2], [2, 1], [2, 2], [3, 3]]) {
    if (w * h > 12 && (misere || overline === "doesNotWin")) continue;
    const r = resolveRules("lines", { name: "t", width: w, height: h, k, gravity, pie, misere, overline, fullBoard, firstTurnStones: a, stonesPerTurn: b });
    const B = linesBounds(r);
    n++;
    for (const x of B.applied) applied.set(x, (applied.get(x) ?? 0) + 1);
    if (B.lo === B.hi) settled++; else if (B.lo > 0 || B.hi < 1) bounded++;
    const g = new Lines(r);
    let v: number;
    try { v = solveValue(g, g.initialState(), { maxPositions: 400_000 }); } catch { unsolved++; continue; }
    if (v < B.lo - 1e-9 || v > B.hi + 1e-9) { bad++; const key = B.applied.join(" + "); groups.set(key, [...(groups.get(key) ?? []), JSON.stringify({ w, h, k, gravity, pie, misere, overline, fullBoard, a, b, v, lo: B.lo, hi: B.hi })]); }
  }
}
for (const [g, xs] of groups) console.log("CONTRADICTIONS", xs.length, g, "e.g.", xs[0]);
console.log({ n, bad, settled, bounded, unsolved, s: (Date.now() - t0) / 1000 }, Object.fromEntries(applied));
