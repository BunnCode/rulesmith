import { solve } from "./stats.js";

/**
 * Nash equilibria of a symmetric two-player zero-sum game such as a matchup matrix: entry i
 * scores M[i][j] against entry j, with M[j][i] = 1 − M[i][j]. A = M − ½ is antisymmetric and
 * the game's value is ½ (0 in A).
 *
 * The equilibrium is not unique in general (ties, pairs that dominate each other's rivals);
 * this returns the one with the most entropy, the most diverse meta that is still optimal
 * (the choice Balduzzi et al. 2018 make for Nash averaging). It is the limit, as τ → 0, of
 * the logit (quantal response) equilibrium p_τ = softmax(A p_τ / τ):
 *   for any equilibrium p*, A p* ≤ 0, so p*ᵀ A p_τ ≥ 0; with log p_τ = A p_τ / τ − log Z,
 *   Σ p* log p_τ ≥ −log Z = Σ p_τ log p_τ (as p_τᵀ A p_τ = 0), and by Gibbs' inequality
 *   H(p*) ≤ H(p_τ) for every τ; a limit of logit equilibria is an equilibrium, so the limit
 *   is the (unique) maximum-entropy one.
 * Solved by Newton's method on the logits, continuing from τ = 1 (near uniform) down to
 * `tauMin`. Weights the limit sends to zero shrink like τ or faster and are set to 0.
 */
export function maxEntNash(A: number[][], opts: { tauMin?: number } = {}): number[] {
  const m = A.length;
  if (m === 0) return [];
  if (m === 1) return [1];
  const tauMin = opts.tauMin ?? 1e-7;
  let z = new Array<number>(m).fill(0);
  for (let tau = 1; ; tau = Math.max(tauMin, tau / 10)) {
    z = logitEquilibrium(A, tau, z);
    if (tau <= tauMin) break;
  }
  const p = softmax(z).map((x) => (x < 1e-5 ? 0 : x));
  const s = p.reduce((a, b) => a + b, 0);
  return p.map((x) => x / s);
}

export function softmax(z: number[]): number[] {
  const hi = Math.max(...z);
  const e = z.map((x) => Math.exp(x - hi));
  const s = e.reduce((a, b) => a + b, 0);
  return e.map((x) => x / s);
}

/** Entropy (nats) of a distribution; exp of it is the effective number of entries. */
export const entropy = (p: number[]) => -p.reduce((a, x) => a + (x > 0 ? x * Math.log(x) : 0), 0);

const matVec = (A: number[][], p: number[]) => A.map((row) => row.reduce((a, x, j) => a + x * p[j], 0));

/**
 * The logit equilibrium at temperature τ: solves F(z) = z − A softmax(z) / τ = 0 by Newton's
 * method from z0. The Jacobian I − (A/τ)(diag p − p pᵀ) is always invertible (xᵀSx = 0 for the
 * PSD S = diag p − p pᵀ whenever x = (A/τ) S x, as A is antisymmetric, so Sx = 0 and x = 0).
 */
function logitEquilibrium(A: number[][], tau: number, z0: number[]): number[] {
  const m = A.length;
  const residual = (z: number[]) => {
    const p = softmax(z);
    const Ap = matVec(A, p);
    return { p, Ap, F: z.map((zi, i) => zi - Ap[i] / tau) };
  };
  const norm = (F: number[]) => Math.sqrt(F.reduce((a, f) => a + f * f, 0));
  let z = [...z0];
  let r = residual(z);
  for (let it = 0; it < 100; it++) {
    // τF = τz − Ap is on the scale of the payoffs; below 1e-12 it is rounding noise.
    if (r.F.every((f) => Math.abs(f) * tau <= 1e-12)) break;
    const J = Array.from({ length: m }, (_, i) => Array.from({ length: m }, (_, k) =>
      (i === k ? 1 : 0) - (r.p[k] * (A[i][k] - r.Ap[i])) / tau));
    const step = solve(J, r.F.map((f) => -f));
    if (!step.every(Number.isFinite)) break;
    const n0 = norm(r.F);
    let t = 1;
    let moved = false;
    for (let k = 0; k < 30; k++, t /= 2) {
      const zt = z.map((zi, i) => zi + t * step[i]);
      const rt = residual(zt);
      if (norm(rt.F) < n0 * (1 - 1e-4 * t)) { z = zt; r = rt; moved = true; break; }
    }
    if (!moved) break;
  }
  return z;
}

/** Entry i's expected score against the mix p: Σ_j M[i][j] p_j (½ for entries in the support of an equilibrium). */
export const mixScores = (M: number[][], p: number[]) => matVec(M, p);
