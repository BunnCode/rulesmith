import { isNum } from "../lib/format.js";

/** Scales and ticks for the hand-built SVG charts. */

export const scale = (d0: number, d1: number, r0: number, r1: number) => (v: number) => r0 + ((v - d0) / (d1 - d0 || 1)) * (r1 - r0);

export function niceTicks(lo: number, hi: number, count = 5): number[] {
  const span = hi - lo || 1;
  const step0 = span / count;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count) ?? 10 * mag;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}

/** Integer ticks 0..n for ply axes. */
export function plyTicks(n: number): number[] {
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500].find((s) => n / s <= 8) ?? 1000;
  const out: number[] = [];
  for (let t = 0; t <= n; t += step) out.push(t);
  return out;
}

export function domainOf(values: (number | undefined)[], pad = 0.06): [number, number] {
  const xs = values.filter(isNum);
  if (!xs.length) return [0, 1];
  let lo = Math.min(...xs), hi = Math.max(...xs);
  if (lo === hi) { lo -= 0.5 * (Math.abs(lo) || 1); hi += 0.5 * (Math.abs(hi) || 1); }
  const p = (hi - lo) * pad;
  return [lo - p, hi + p];
}

/** CSS colour of a self-play strength by its position in the report's agent list. */
export const agentColor = (agents: string[], agent: string) => {
  const i = agents.indexOf(agent);
  return i >= 0 ? `var(--series-${Math.min(4, i + 1)})` : "var(--text-primary)";
};

/** Convert a mouse event to the SVG's own x coordinate (viewBox units). */
export function svgX(e: { clientX: number; currentTarget: Element }, svgWidth: number): number {
  const svg = (e.currentTarget as Element).closest("svg")!;
  const box = svg.getBoundingClientRect();
  return ((e.clientX - box.left) / box.width) * svgWidth;
}
