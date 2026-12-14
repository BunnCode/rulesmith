/**
 * Small, dependency-free statistics used by the analysis layer. Everything here is
 * deterministic (bootstrap helpers take a seeded Rng), so reports reproduce exactly.
 */

export const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);

export function variance(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1);
}

export function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return NaN;
  const i = (sorted.length - 1) * q;
  const lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

/** Standard normal CDF (Abramowitz & Stegun 7.1.26, |error| < 1.5e-7). */
export function normCdf(z: number): number {
  const sign = z < 0 ? -1 : 1;
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))))
    * Math.exp(-x * x);
  return 0.5 * (1 + sign * erf);
}

/** Inverse standard normal CDF (Acklam's rational approximation, rel. error < 1.2e-9). */
export function normQuantile(p: number): number {
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const lo = 0.02425;
  if (p < lo) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > 1 - lo) return -normQuantile(1 - p);
  const q = p - 0.5, r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
    (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

/** z for a two-sided interval at confidence 1 - alpha. */
export const zFor = (alpha: number) => normQuantile(1 - alpha / 2);

/** Wilson score interval for a proportion (successes may be fractional, e.g. draws = ½). */
export function wilson(successes: number, n: number, z = 1.96): [number, number] {
  if (n === 0) return [0, 1];
  const p = successes / n;
  const denom = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

/** Normal-approximation interval for a mean. */
export function meanCI(xs: number[], z = 1.96): [number, number] {
  const m = mean(xs);
  const se = Math.sqrt(variance(xs) / Math.max(1, xs.length));
  return [m - z * se, m + z * se];
}

/**
 * Distribution-free interval for the median from order statistics (binomial, normal
 * approximation): ranks n/2 ± z·√n/2.
 */
export function medianCI(sorted: number[], z = 1.96): [number, number] {
  const n = sorted.length;
  if (n === 0) return [NaN, NaN];
  const half = (z * Math.sqrt(n)) / 2;
  const lo = Math.max(0, Math.floor(n / 2 - half));
  const hi = Math.min(n - 1, Math.ceil(n / 2 + half) - 1);
  return [sorted[lo], sorted[Math.max(lo, hi)]];
}

/** Two-sided p-value of a z statistic. */
export const pTwoSided = (z: number) => (Number.isFinite(z) ? 2 * (1 - normCdf(Math.abs(z))) : z === 0 ? 1 : 0);
/** One-sided p-value for H1: statistic > 0. */
export const pGreater = (z: number) => 1 - normCdf(z);

/**
 * z statistic for "mean of xs differs from mean of ys" (Welch / unpooled, normal
 * approximation; fine for the hundreds of games per variant we use). For 0/1 data
 * this is the unpooled two-proportion test.
 */
export function twoSampleZ(xs: number[], ys: number[]): { diff: number; se: number; z: number } {
  const diff = mean(xs) - mean(ys);
  let se = Math.sqrt(variance(xs) / xs.length + variance(ys) / ys.length);
  if (!(se > 0)) {
    // Degenerate (e.g. all 0s vs all 1s): fall back to the pooled binomial-style SE.
    const p = mean([...xs, ...ys]);
    se = Math.sqrt(Math.max(p * (1 - p), 1e-12) * (1 / xs.length + 1 / ys.length));
  }
  return { diff, se, z: diff / se };
}

/**
 * Holm step-down correction. Returns, for each input p-value, whether it is rejected
 * at family-wise error rate `alpha`, and its Holm-adjusted p-value.
 */
export function holm(ps: number[], alpha = 0.05): { reject: boolean[]; adjusted: number[] } {
  const order = ps.map((p, i) => [p, i] as const).sort((a, b) => a[0] - b[0]);
  const reject = new Array<boolean>(ps.length).fill(false);
  const adjusted = new Array<number>(ps.length).fill(1);
  let running = 0, stopped = false;
  order.forEach(([p, i], k) => {
    running = Math.max(running, Math.min(1, p * (ps.length - k)));
    adjusted[i] = running;
    if (!stopped && p <= alpha / (ps.length - k)) reject[i] = true;
    else stopped = true;
  });
  return { reject, adjusted };
}

/**
 * Logistic regression y ~ sigmoid(X·β) by Newton–Raphson (IRLS). y may be fractional
 * (draws = 0.5): this is the quasi-binomial fit, whose point estimate is still right.
 * A small ridge term keeps it finite on separable data.
 */
export function fitLogistic(X: number[][], y: number[], opts: { ridge?: number; iters?: number } = {}): number[] {
  const k = X[0]?.length ?? 0;
  const ridge = opts.ridge ?? 1e-3;
  let beta = new Array<number>(k).fill(0);
  for (let it = 0; it < (opts.iters ?? 50); it++) {
    const g = new Array<number>(k).fill(0);
    const H = Array.from({ length: k }, () => new Array<number>(k).fill(0));
    for (let i = 0; i < X.length; i++) {
      const p = sigmoid(dot(X[i], beta));
      const w = p * (1 - p);
      for (let a = 0; a < k; a++) {
        g[a] += (y[i] - p) * X[i][a];
        for (let b = 0; b < k; b++) H[a][b] += w * X[i][a] * X[i][b];
      }
    }
    for (let a = 0; a < k; a++) { g[a] -= ridge * beta[a]; H[a][a] += ridge; }
    const step = solve(H, g);
    beta = beta.map((b, a) => b + step[a]);
    if (Math.max(...step.map(Math.abs)) < 1e-9) break;
  }
  return beta;
}

export const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
export const logit = (p: number, eps = 1e-3) => {
  const q = Math.min(1 - eps, Math.max(eps, p));
  return Math.log(q / (1 - q));
};
const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0);

/** Solve A x = b by Gaussian elimination with partial pivoting (small dense systems). */
export function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const piv = M[c][c] || 1e-12;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / piv;
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / (row[i] || 1e-12));
}
