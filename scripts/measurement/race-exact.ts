// Exact first-mover advantage in a race without interaction (docs/measurement-strategy.md, P2).
// Without hitting or blockades the players never affect each other, so each player's number of
// turns T is a single-player problem. Solve the policy that minimises expected turns exactly
// (dynamic programming over token positions), then
//   P(first mover wins) = sum over t of P(T = t) · P(T ≥ t)   (the first mover wins ties).
// No bots, no sampling. Run: npx tsx scripts/measurement/race-exact.ts [preset=race24]
import { resolveRules } from "../../src/games/registry.js";
import type { RaceRules } from "../../src/games/race/rules.js";

const preset = process.argv[2] ?? "race24";
const base = resolveRules("race", preset) as RaceRules;
if (base.blockades || base.exactFinish || base.enterOn !== "any" || base.bonusTurn !== "none") {
  console.log(`${preset}: this model covers races without blockades, exact finish, entry rolls or bonus turns.`);
  process.exit(1);
}
const L = base.trackLength + 1; // pips from the start to the finish (overshoot allowed)

/** Every roll as an ordered tuple of dice, all equally likely. */
function allRolls(dice: number, faces: number): number[][] {
  let out: number[][] = [[]];
  for (let i = 0; i < dice; i++) out = out.flatMap((r) => Array.from({ length: faces }, (_, f) => [...r, f + 1]));
  return out;
}
function orders(r: number[]): number[][] {
  if (r.length <= 1) return [r];
  const seen = new Set<string>();
  const out: number[][] = [];
  r.forEach((d, i) => {
    for (const rest of orders([...r.slice(0, i), ...r.slice(i + 1)])) {
      const o = [d, ...rest];
      if (!seen.has(o.join())) { seen.add(o.join()); out.push(o); }
    }
  });
  return out;
}
const key = (rs: number[]) => rs.slice().sort((a, b) => a - b).join(",");

/** States reachable with one die: move any unfinished token (remaining distance) by d. */
function moveOne(rs: number[], d: number): number[][] {
  if (!rs.length) return [rs];
  const out: number[][] = [];
  for (const r of new Set(rs)) {
    const next = rs.slice();
    const i = next.indexOf(r);
    if (r - d <= 0) next.splice(i, 1); else next[i] = r - d;
    out.push(next);
  }
  return out;
}

function analyse(split: boolean) {
  const rolls = allRolls(base.dice, base.faces);
  const successors = (rs: number[], roll: number[]): number[][] => {
    if (!split) return moveOne(rs, roll.reduce((a, b) => a + b, 0));
    let states: number[][] = [];
    for (const o of orders(roll)) {
      let cur: number[][] = [rs];
      for (const d of o) cur = cur.flatMap((s) => moveOne(s, d));
      states = states.concat(cur);
    }
    return states;
  };
  const memo = new Map<string, number>();
  const expectedTurns = (rs: number[]): number => {
    if (!rs.length) return 0;
    const k = key(rs);
    const hit = memo.get(k);
    if (hit !== undefined) return hit;
    let e = 1;
    for (const r of rolls) e += Math.min(...successors(rs, r).map(expectedTurns)) / rolls.length;
    memo.set(k, e);
    return e;
  };
  const start = new Array<number>(base.tokens).fill(L);
  const expected = expectedTurns(start);
  // Distribution of T under that policy.
  let dist = new Map<string, number>([[key(start), 1]]);
  const pT: number[] = [0];
  for (let t = 1; dist.size > 0 && t <= base.maxTurns; t++) {
    const next = new Map<string, number>();
    let done = 0;
    for (const [k, p] of dist) {
      const rs = k.split(",").map(Number);
      for (const r of rolls) {
        let best = rs, bv = Infinity;
        for (const s of successors(rs, r)) { const v = expectedTurns(s); if (v < bv) { bv = v; best = s; } }
        const q = p / rolls.length;
        if (!best.length) done += q; else next.set(key(best), (next.get(key(best)) ?? 0) + q);
      }
    }
    pT.push(done);
    dist = next;
  }
  let firstMover = 0, notYet = 1;
  for (let t = 1; t < pT.length; t++) { firstMover += pT[t] * notYet; notYet -= pT[t]; }
  return { expected, firstMover };
}

console.log(`${preset} without hitting: ${base.tokens} tokens, ${base.dice}d${base.faces}, ${base.trackLength} cells`);
for (const split of [true, false]) {
  const a = analyse(split);
  console.log(`  ${split ? "split dice " : "summed dice"}: expected turns ${a.expected.toFixed(2)}, P(first mover wins) ${(100 * a.firstMover).toFixed(1)}%`);
}
