import type { MetricInfo } from "./api.js";

/** Display formatting only: no statistics are computed in the page. */

export const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

export const esc = (s: unknown) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export const pct = (x: unknown, d = 0) => (isNum(x) ? (x * 100).toFixed(d) + "%" : "–");

export function fmtMetric(def: MetricInfo | undefined, x: unknown, digits?: number): string {
  if (!isNum(x)) return "–";
  if (def?.format === "pct") return (x * 100).toFixed(digits ?? 0) + "%";
  return Math.abs(x) >= 100 ? x.toFixed(0) : x.toFixed(digits ?? 1);
}

export function duration(sec: number): string {
  if (!isNum(sec) || sec < 0) return "–";
  if (sec < 60) return `${Math.round(sec)}s`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m ${String(Math.round(sec % 60)).padStart(2, "0")}s`;
  return `${Math.floor(sec / 3600)}h ${String(Math.floor((sec % 3600) / 60)).padStart(2, "0")}m`;
}

export const shortName = (s: string, n = 44) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

export const KIND_LABEL: Record<string, string> = {
  self: "self-play", skill: "skill", ladder: "ladder", luck: "luck", meta: "meta", confirm: "confirm", "confirm-skill": "confirm skill",
  "confirm-luck": "confirm luck", "confirm-meta": "confirm meta",
};

/** "first player" / "second player" for two players, P1…Pn otherwise; undefined for chance (-1). */
export function seatName(p: number, n: number): string | undefined {
  if (p < 0) return undefined;
  if (n > 2) return `P${p + 1}`;
  return ["first player", "second player"][p] ?? `player ${p + 1}`;
}

/** Players of a game: the agents, and for meta games each seat's entry (deck). */
export function playersText(agents: string[], lineup?: string[], sep = " vs "): string {
  if (!lineup) return agents.join(sep);
  return agents.every((a) => a === agents[0]) ? `${lineup.join(sep)} · ${agents[0]}` : lineup.map((e, p) => `${e} (${agents[p]})`).join(sep);
}

export const resultText = (winner: number | null, n: number) => (winner === null ? "draw" : `${seatName(winner, n)} wins`);

export const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

export function ago(ms: number): string {
  const s = (Date.now() - ms) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(ms).toLocaleDateString();
}
