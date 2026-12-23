import type { SweepReport } from "../../analysis/report.js";
import type { Comparison } from "../../analysis/compare.js";
import type { GameView } from "../../core/game.js";
import type { GameAnalysis, GameSummary } from "../../analysis/games.js";
import type { Issue } from "../../games/battle/check.js";
import type { FileText } from "../../games/battle/files.js";
import type { Playtest } from "../../sim/playtest.js";
import type { PlaytestSummary } from "../../analysis/playtests.js";

/**
 * The server's JSON API (src/node/server/app-server.ts). Every reported number comes from
 * the server's analysis code; the page only draws.
 */

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data: any = undefined;
  try { data = text ? JSON.parse(text) : undefined; } catch { /* not JSON */ }
  if (!res.ok) throw new ApiError(res.status, data?.error ?? (text || res.statusText));
  return data as T;
}

export const api = {
  get: <T>(url: string) => call<T>("GET", url),
  put: <T>(url: string, body: unknown) => call<T>("PUT", url, body),
  post: <T>(url: string, body?: unknown) => call<T>("POST", url, body ?? {}),
  del: <T>(url: string) => call<T>("DELETE", url),
};

const enc = encodeURIComponent;

// ---- runs -------------------------------------------------------------------------------

export interface RunEntry { name: string; experiment: string; status: string; mtime: number }

export interface MetricInfo { id: string; label: string; description: string; stat: string; source: string; format: "pct" | "num"; kind: "rule" | "value" | "player" }

export interface Snapshot {
  run: {
    name: string; experiment: string; description: string; family: string;
    status: "running" | "done" | "stalled" | "stopped"; startedAt?: string; finishedAt?: string; idleSec: number;
    games: number; gamesPerSec: number; stages: { label: string; games: number; startedAt: string; done: number }[];
    seed: number; provenance?: { commit?: string; dirty?: boolean; node?: string; createdAt?: string };
    axes: { name: string; values: string[] }[]; confirmEnabled: boolean; skillKey: string | null; ladderAgents: string[] | null;
    /** The experiment as saved with the run (raw JSON), e.g. to draft a follow-up experiment. */
    definition?: Record<string, unknown>;
  };
  metrics: MetricInfo[];
  report: SweepReport;
  series: Record<string, { n: number; share: number; lo: number; hi: number; draw: number }[]>;
  hist: { binWidth: number; counts: Record<string, number[]> };
  recent: { i: number; variant: string; kind: string; agents: string[]; lineup?: string[]; winner: number | null; plies: number; reason: string; seed: number }[];
  watch: null | { variants: string[]; kinds: string[]; agents: string[]; reasons: string[]; entries?: string[]; orders: Record<string, string>; liveEnabled: boolean };
  analysisMs: number;
}

export interface GameDetail extends GameAnalysis {
  i: number;
  variant: { index: number; name: string };
  kind: string; agents: string[]; seed: number; winner: number | null; reason: string; plies: number;
  /** Meta games: each seat's entry (deck). */
  lineup?: string[];
  scores: number[] | null; moves: string[]; actors: number[]; branching: (number | null)[]; searchTrace: (number | null)[];
  views: GameView[];
}

export interface LiveGameInfo {
  worker: number;
  job: { variant: string; kind: string; agents: string[]; seed: number; lineup?: string[] };
  stage: string;
  game: { ply: number; moves: string[]; view: GameView; actor: number | null };
}

/** `entry`: meta games where either seat has this entry (deck); two entries joined by "|": that matchup. */
export interface GameFilters { variant?: string; kind?: string; agent?: string; entry?: string; reason?: string; result?: string; order?: string }

export const runsApi = {
  list: () => api.get<RunEntry[]>("/api/runs"),
  streamUrl: (run: string) => `/api/stream?run=${enc(run)}`,
  games: (run: string, f: GameFilters, limit = 60) => {
    const q = new URLSearchParams({ run, limit: String(limit) });
    for (const [k, v] of Object.entries(f)) if (v) q.set(k, v);
    return api.get<{ total: number; games: GameSummary[] }>(`/api/games?${q}`);
  },
  game: (run: string, i: number) => api.get<GameDetail>(`/api/game?run=${enc(run)}&i=${i}`),
  live: (run: string) => api.get<{ enabled: boolean; games: LiveGameInfo[]; ageMs: number | null }>(`/api/live?run=${enc(run)}`),
  reports: () => api.get<{ runs: { ref: string; label: string; experiment: string; status: string }[]; baselines: { ref: string; label: string; experiment: string }[] }>("/api/reports"),
  compare: (a: string, b: string, alpha = 0.05) =>
    api.get<{ a: string; b: string; agentsA: string[]; agentsB: string[]; comparison: Comparison }>(`/api/compare?a=${enc(a)}&b=${enc(b)}&alpha=${alpha}`),
};

// ---- library ----------------------------------------------------------------------------

export interface RulesetEntry { family: string; name: string; title?: string; preset: boolean; folder?: boolean; mtime?: number; error?: string }
export interface ExperimentEntry { name: string; description: string; family: string; variants: number; mtime: number; error?: string }
export interface BriefEntry { name: string; description: string; builtin: boolean; error?: string }
export interface LibraryList { rulesets: RulesetEntry[]; experiments: ExperimentEntry[]; briefs: BriefEntry[] }

export const libraryApi = {
  list: () => api.get<LibraryList>("/api/library"),
  ruleset: (family: string, name: string) =>
    api.get<{ rules: Record<string, unknown>; preset: boolean; files?: FileText[]; problems?: Issue[] }>(`/api/rulesets/${enc(family)}/${enc(name)}`),
  art: (family: string, name: string) => api.get<Record<string, string>>(`/api/rulesets/${enc(family)}/${enc(name)}/art`),
  saveFiles: (family: string, name: string, files: FileText[], base: FileText[] | null) =>
    api.put<{ name: string; files: FileText[] }>(`/api/rulesets/${enc(family)}/${enc(name)}/files`, { files, base }),
  saveRuleset: (family: string, name: string, rules: unknown) => api.put<{ family: string; name: string }>(`/api/rulesets/${enc(family)}/${enc(name)}`, rules),
  deleteRuleset: (family: string, name: string) => api.del(`/api/rulesets/${enc(family)}/${enc(name)}`),
  experiment: (name: string) => api.get<Record<string, unknown>>(`/api/experiments/${enc(name)}`),
  saveExperiment: (name: string, def: unknown) => api.put<{ name: string; variants: number }>(`/api/experiments/${enc(name)}`, def),
  deleteExperiment: (name: string) => api.del(`/api/experiments/${enc(name)}`),
  validateExperiment: (def: unknown) => api.post<{ variants: number }>("/api/experiments-validate", def),
  brief: (name: string) => api.get<Record<string, unknown>>(`/api/briefs/${enc(name)}`),
  playtests: () => api.get<{ playtests: (Playtest & { index: number })[]; summary: PlaytestSummary[] }>("/api/playtests"),
  addPlaytest: (p: Playtest) => api.post<{ family: string; index: number }>("/api/playtests", p),
};

// ---- sweeps -----------------------------------------------------------------------------

export interface SweepInfo {
  run: string; experiment: string; pid: number | null; state: "running" | "done" | "failed" | "stopped";
  exitCode: number | null; startedAt: string; endedAt: string | null; command: string; log: string[];
}
export interface SweepRequest { experiment: string | Record<string, unknown>; games?: number; seed?: number; confirm?: boolean; watch?: boolean }

export const sweepsApi = {
  list: () => api.get<SweepInfo[]>("/api/sweeps"),
  start: (req: SweepRequest) => api.post<SweepInfo>("/api/sweeps", req),
  stop: (run: string) => api.post<SweepInfo>(`/api/sweeps/${enc(run)}/stop`),
};
