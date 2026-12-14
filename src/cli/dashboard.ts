/**
 * Live dashboard for sweeps: a small, dependency-free web server. It tails results/<run>.json
 * and .records.jsonl as a sweep writes them, re-runs the same pure analysis the CLI uses
 * (analyzeSweep) on the growing records, and streams snapshots to the browser
 * (Server-Sent Events). Finished runs open the same way.
 *
 *   npm run dashboard                       then open http://localhost:5178
 *   npm run dashboard -- --port 8080 --brief example
 *   npm run dashboard -- --watch 0         statistics only: no game viewer, replays or live boards
 *
 * Start a sweep in another terminal (npm run sweep -- --exp mini6-rules); the page follows
 * the newest run unless you pick one.
 */
import { createServer, type ServerResponse } from "node:http";
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeSweep, type SweepReport, type TaggedRecord } from "../analysis/report.js";
import { wilson } from "../analysis/stats.js";
import { METRICS } from "../analysis/metrics.js";
import { calibrationCache, GAME_ORDERS, listGames, type GameFilter, type GameOrder } from "../analysis/games.js";
import type { Calibration } from "../analysis/calibration.js";
import type { AnyGame } from "../core/game.js";
import { analyzeInput } from "../experiments/driver.js";
import { gameBuilder, gameDetail } from "../node/games.js";
import { lineRanges, listRuns, loadRun, readRecordAt, recordsPathOf, RESULTS_DIR, type SavedRun } from "../node/runs.js";
import { parseArgs } from "./args.js";

const args = parseArgs(process.argv.slice(2), { port: "5178", brief: "", watch: "1" });
/** --watch 0: statistics only (no replays, no live boards), e.g. when the dashboard shares cores with a sweep. */
const WATCH = args.watch !== "0" && args.watch !== "false";
const STATIC_DIR = fileURLToPath(new URL("../dashboard/", import.meta.url));
const TICK_MS = 1000;

interface RunState {
  name: string;
  path: string;
  run: SavedRun;
  jsonMtime: number;
  offset: number;
  leftover: Buffer;
  records: TaggedRecord[];
  /** Byte range of each record in records.jsonl, to read a game's moves back on demand. */
  starts: number[];
  ends: number[];
  /** Per-group calibrations for the current records (rebuilt when records arrive). */
  cal: { n: number; of: (r: TaggedRecord) => Calibration } | null;
  gameOf: (variant: number) => AnyGame;
  /** (time, games) samples for the rate estimate. */
  rate: { t: number; n: number }[];
  lastChange: number;
  analyzedCount: number;
  analyzedJsonMtime: number;
  analysisMs: number;
  lastAnalysisAt: number;
  snapshot: string | null;
  clients: Set<ServerResponse>;
}
const runs = new Map<string, RunState>();

function runPath(name: string): string | null {
  const path = join(RESULTS_DIR, `${name}.json`);
  if (normalize(path) !== path || name.includes("/") || name.includes("\\") || name.includes("..")) return null;
  return existsSync(path) && existsSync(recordsPathOf(path)) ? path : null;
}

function getState(name: string): RunState | null {
  const path = runPath(name);
  if (!path) return null;
  let st = runs.get(name);
  if (!st) {
    st = {
      name, path, run: loadRun(path, { brief: args.brief || undefined }), jsonMtime: statSync(path).mtimeMs,
      offset: 0, leftover: Buffer.alloc(0), records: [], starts: [], ends: [], cal: null, gameOf: () => { throw new Error("unreachable"); },
      rate: [], lastChange: Date.now(),
      analyzedCount: -1, analyzedJsonMtime: -1, analysisMs: 0, lastAnalysisAt: 0, snapshot: null, clients: new Set(),
    };
    st.gameOf = gameBuilder(st.run);
    runs.set(name, st);
  }
  return st;
}

/** Pick up header changes and newly appended records. Returns true if anything changed. */
function refresh(st: RunState): boolean {
  let changed = false;
  const m = statSync(st.path).mtimeMs;
  if (m !== st.jsonMtime) {
    try {
      st.run = loadRun(st.path, { brief: args.brief || undefined });
      st.gameOf = gameBuilder(st.run);
      st.jsonMtime = m;
      changed = true;
    } catch { /* being rewritten: try next tick */ }
  }
  const rp = recordsPathOf(st.path);
  const size = statSync(rp).size;
  if (size > st.offset) {
    const fd = openSync(rp, "r");
    const buf = Buffer.alloc(size - st.offset);
    readSync(fd, buf, 0, buf.length, st.offset);
    closeSync(fd);
    const base = st.offset - st.leftover.length;
    st.offset = size;
    const all = Buffer.concat([st.leftover, buf]);
    const { starts, ends, consumed } = lineRanges(all, base);
    st.leftover = all.subarray(consumed);
    starts.forEach((start, k) => {
      const r = JSON.parse(all.subarray(start - base, ends[k] - base).toString("utf8")) as TaggedRecord;
      // Moves aren't needed for analysis; dropping them keeps memory down on big runs. The viewer
      // reads a game's moves back from the file by its byte range.
      delete r.moves;
      st.records.push(r);
      st.starts.push(start);
      st.ends.push(ends[k]);
    });
    if (starts.length) changed = true;
  }
  if (changed) st.lastChange = Date.now();
  st.rate.push({ t: Date.now(), n: st.records.length });
  while (st.rate.length > 2 && st.rate[0].t < Date.now() - 15000) st.rate.shift();
  return changed;
}

const condKey = (r: TaggedRecord, skillKey: string | null) => (r.kind === "skill" ? skillKey : r.kind === "self" ? r.agents[0] : null);

function snapshot(st: RunState): string {
  const t0 = performance.now();
  const { run, records } = st;
  const report: SweepReport = analyzeSweep(analyzeInput(run.exp, run.variants, run.brief, records, run.seed));
  const skillKey = run.exp.skill ? `${run.exp.skill.strong}>${run.exp.skill.weak}` : null;

  // CI convergence: first-player share and draw rate as self-play games arrive, per condition.
  const series: Record<string, { n: number; share: number; lo: number; hi: number; draw: number }[]> = {};
  const counts: Record<string, { n: number; w0: number; dec: number; draws: number }> = {};
  const selfTotal: Record<string, number> = {};
  for (const r of records) if (r.kind === "self") { const k = `${r.variant}|${r.agents[0]}`; selfTotal[k] = (selfTotal[k] ?? 0) + 1; }
  for (const r of records) {
    if (r.kind !== "self") continue;
    const k = `${r.variant}|${r.agents[0]}`;
    const c = (counts[k] ??= { n: 0, w0: 0, dec: 0, draws: 0 });
    c.n++;
    if (r.winner === null) c.draws++; else { c.dec++; if (r.winner === 0) c.w0++; }
    const every = Math.max(1, Math.ceil(selfTotal[k] / 120));
    if (c.n % every === 0 || c.n === selfTotal[k]) {
      const [lo, hi] = wilson(c.w0, c.dec);
      (series[k] ??= []).push({ n: c.n, share: c.dec ? c.w0 / c.dec : NaN, lo, hi, draw: c.draws / c.n });
    }
  }
  // Length histograms per condition (shared bins per variant so strengths compare).
  const lengths: Record<string, number[]> = {};
  for (const r of records) {
    const key = condKey(r, skillKey);
    if (key) (lengths[`${r.variant}|${key}`] ??= []).push(r.plies);
  }
  const maxLen = Math.max(10, ...Object.values(lengths).flat());
  const binW = Math.max(5, Math.ceil(maxLen / 40 / 5) * 5);
  const hist: Record<string, number[]> = {};
  for (const [k, xs] of Object.entries(lengths)) {
    const h = new Array(Math.ceil((maxLen + 1) / binW)).fill(0);
    for (const x of xs) h[Math.floor(x / binW)]++;
    hist[k] = h;
  }

  // Progress: records are appended stage by stage, so stage i has the games after earlier stages.
  const stages = (run.saved.stages ?? []) as { label: string; games: number; startedAt: string }[];
  let before = 0;
  const progress = stages.map((s) => {
    const done = Math.max(0, Math.min(s.games, records.length - before));
    before += s.games;
    return { ...s, done };
  });
  const r0 = st.rate[0], r1 = st.rate[st.rate.length - 1];
  const gamesPerSec = r0 && r1 && r1.t > r0.t ? ((r1.n - r0.n) * 1000) / (r1.t - r0.t) : 0;
  const started = run.saved.provenance?.createdAt ?? stages[0]?.startedAt;
  const idleSec = (Date.now() - st.lastChange) / 1000;
  const status = run.status === "done" ? "done" : idleSec > 120 ? "stalled" : "running";

  const recent = records.slice(-25).map((r, k) => ({
    i: records.length - Math.min(25, records.length) + k,
    variant: run.variants[r.variant]?.name ?? String(r.variant), kind: r.kind, agents: r.agents,
    winner: r.winner, plies: r.plies, reason: r.reason, seed: r.seed,
  })).reverse();
  // Choices for the game viewer's filters.
  const kinds = new Set<string>(), agentSet = new Set<string>(), reasons = new Set<string>();
  for (const r of records) { kinds.add(r.kind); for (const a of r.agents) agentSet.add(a); reasons.add(r.reason); }
  st.analysisMs = performance.now() - t0;
  return JSON.stringify({
    run: {
      name: st.name, experiment: run.exp.name, description: run.exp.description, family: run.exp.family,
      status, startedAt: started, finishedAt: run.saved.finishedAt, idleSec, games: records.length, gamesPerSec,
      stages: progress, seed: run.seed, provenance: run.saved.provenance,
      axes: run.exp.axes.map((a) => a.name), confirmEnabled: run.exp.confirm.enabled,
      skillKey, ladderAgents: run.exp.ladder?.agents ?? null,
    },
    metrics: METRICS.map(({ id, label, description, stat, source, format }) => ({ id, label, description, stat, source, format })),
    report, series, hist: { binWidth: binW, counts: hist }, recent,
    watch: WATCH ? {
      variants: run.variants.map((v) => v.name), kinds: [...kinds], agents: [...agentSet], reasons: [...reasons].sort(),
      orders: GAME_ORDERS, liveEnabled: run.saved.watch !== false,
    } : null,
    analysisMs: Math.round(st.analysisMs),
  });
}

function ensureSnapshot(st: RunState, force = false): string {
  const now = Date.now();
  const stale = st.records.length !== st.analyzedCount || st.jsonMtime !== st.analyzedJsonMtime;
  // Throttle: re-analyse at most every max(1 s, 3 × the last analysis time).
  if (!st.snapshot || (stale && (force || now - st.lastAnalysisAt >= Math.max(TICK_MS, 3 * st.analysisMs)))) {
    st.snapshot = snapshot(st);
    st.analyzedCount = st.records.length;
    st.analyzedJsonMtime = st.jsonMtime;
    st.lastAnalysisAt = now;
  }
  return st.snapshot;
}

const send = (res: ServerResponse, data: string) => res.write(`data: ${data}\n\n`);

setInterval(() => {
  for (const st of runs.values()) {
    if (!st.clients.size) continue;
    try {
      refresh(st);
      const before = st.snapshot;
      const snap = ensureSnapshot(st);
      if (snap !== before) for (const c of st.clients) send(c, snap);
    } catch (e) {
      for (const c of st.clients) c.write(`event: problem\ndata: ${JSON.stringify(String((e as Error).message))}\n\n`);
    }
  }
}, TICK_MS);
setInterval(() => { for (const st of runs.values()) for (const c of st.clients) c.write(": keep-alive\n\n"); }, 15000);

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

/** Per-group win-probability calibrations, refitted when new records arrive. */
function calibrations(st: RunState): (r: TaggedRecord) => Calibration {
  if (!st.cal || st.cal.n !== st.records.length) st.cal = { n: st.records.length, of: calibrationCache(st.records) };
  return st.cal.of;
}

/** Games in progress, from the sweep's <run>.live.json (absent, stale or finished run = none). */
function readLive(st: RunState): { enabled: boolean; games: unknown[]; ageMs: number | null } {
  const enabled = st.run.saved.watch !== false;
  const path = st.path.replace(/\.json$/, ".live.json");
  if (!enabled || st.run.status === "done" || !existsSync(path)) return { enabled, games: [], ageMs: null };
  try {
    const live = JSON.parse(readFileSync(path, "utf8"));
    const ageMs = Date.now() - live.updatedAt;
    // A sweep that died leaves its file behind: ignore it once it stops changing.
    return { enabled, games: ageMs < 120000 ? live.games : [], ageMs };
  } catch {
    return { enabled, games: [], ageMs: null }; // caught mid-write: the page asks again shortly
  }
}

const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" };

createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  try {
    if (url.pathname === "/api/runs") {
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify(listRuns().map(({ name, experiment, status, mtime }) => ({ name, experiment, status, mtime }))));
      return;
    }
    if (url.pathname === "/api/game" || url.pathname === "/api/games" || url.pathname === "/api/live") {
      if (!WATCH) { json(res, 404, { error: "the game viewer is off (dashboard --watch 0)" }); return; }
      const st = getState(url.searchParams.get("run") ?? "");
      if (!st) { json(res, 404, { error: "no such run" }); return; }
      if (url.pathname === "/api/live") { json(res, 200, readLive(st)); return; }
      refresh(st);
      const calOf = calibrations(st);
      if (url.pathname === "/api/games") {
        const q = url.searchParams;
        const filter: GameFilter = {
          variant: q.get("variant") ? Number(q.get("variant")) : undefined,
          kind: q.get("kind") || undefined, agent: q.get("agent") || undefined, reason: q.get("reason") || undefined,
          result: (q.get("result") || undefined) as GameFilter["result"],
        };
        const order = (q.get("order") || "newest") as GameOrder;
        if (!(order in GAME_ORDERS)) { json(res, 400, { error: `unknown order ${order}` }); return; }
        json(res, 200, listGames(st.records, filter, order, Math.min(200, Number(q.get("limit") || 40)), calOf));
        return;
      }
      const i = Number(url.searchParams.get("i"));
      if (!Number.isInteger(i) || i < 0 || i >= st.records.length) { json(res, 404, { error: `no game ${url.searchParams.get("i")}` }); return; }
      const full = readRecordAt(recordsPathOf(st.path), st.starts[i], st.ends[i]);
      json(res, 200, gameDetail(st.run, i, full, calOf(st.records[i]), st.gameOf));
      return;
    }
    if (url.pathname === "/api/stream") {
      const st = getState(url.searchParams.get("run") ?? "");
      if (!st) { res.writeHead(404).end("no such run"); return; }
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
      refresh(st);
      send(res, ensureSnapshot(st, true));
      st.clients.add(res);
      req.on("close", () => st.clients.delete(res));
      return;
    }
    const file = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    const ext = file.slice(file.lastIndexOf("."));
    if (!/^[\w.-]+$/.test(file) || !TYPES[ext] || !existsSync(join(STATIC_DIR, file))) { res.writeHead(404).end("not found"); return; }
    res.writeHead(200, { "content-type": TYPES[ext], "cache-control": "no-store" });
    res.end(readFileSync(join(STATIC_DIR, file)));
  } catch (e) {
    res.writeHead(500).end(String((e as Error).message));
  }
}).listen(Number(args.port), "127.0.0.1", () => {
  console.log(`Ruleset Explorer dashboard: http://localhost:${args.port}`);
  console.log(`Watching ${RESULTS_DIR}/ (start a sweep in another terminal: npm run sweep -- --exp mini6-rules)`);
});
