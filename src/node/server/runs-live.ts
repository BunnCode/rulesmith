import type { IncomingMessage, ServerResponse } from "node:http";
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { analyzeSweep, type SweepReport, type TaggedRecord } from "../../analysis/report.js";
import { internContent } from "../../analysis/cards.js";
import { wilson } from "../../analysis/stats.js";
import { METRICS } from "../../analysis/metrics.js";
import { calibrationCache, GAME_ORDERS, listGames, type GameFilter, type GameOrder } from "../../analysis/games.js";
import type { Calibration } from "../../analysis/calibration.js";
import type { AnyGame } from "../../core/game.js";
import { analyzeInput } from "../../experiments/driver.js";
import { getFamily } from "../../games/registry.js";
import { gameBuilder, gameDetail } from "../games.js";
import { lineRanges, listRuns, loadRun, readRecordAt, recordsPathOf, RESULTS_DIR, type SavedRun } from "../runs.js";
import { HttpError } from "./http.js";

/**
 * Sweep runs as the app shows them (the M1b/M1c dashboard protocol, unchanged): it tails
 * results/<run>.json and .records.jsonl as a sweep writes them, re-runs the same pure
 * analysis the CLI uses (analyzeSweep) on the growing records, and streams snapshots to
 * the page over Server-Sent Events. Finished runs open the same way.
 */

const TICK_MS = 1000;
/** A running sweep that has written nothing for this long is shown as stalled. */
const STALL_SEC = 120;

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
  gameOf: (variant: number, lineup?: string[]) => AnyGame;
  /** One string per card name across the run's content logs (memory). */
  names: Map<string, string>;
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

export interface RunsOptions {
  dir?: string;
  /** Re-judge every run against this brief instead of the one it was run with. */
  brief?: string;
  /** false: statistics only (no replays, no live boards). */
  watch?: boolean;
}

const condKey = (r: TaggedRecord, skillKey: string | null) => (r.kind === "skill" ? skillKey : r.kind === "self" ? r.agents[0] : null);

export class RunsService {
  private runs = new Map<string, RunState>();
  private timers: NodeJS.Timeout[] = [];
  readonly dir: string;
  readonly watch: boolean;
  private brief?: string;

  constructor(opts: RunsOptions = {}) {
    this.dir = opts.dir ?? RESULTS_DIR;
    this.watch = opts.watch ?? true;
    this.brief = opts.brief || undefined;
  }

  /** Start pushing snapshots to connected pages (once a second, when something changed). */
  start(): void {
    this.timers.push(setInterval(() => {
      for (const st of this.runs.values()) {
        if (!st.clients.size) continue;
        try {
          this.refresh(st);
          const before = st.snapshot;
          const snap = this.ensureSnapshot(st);
          if (snap !== before) for (const c of st.clients) send(c, snap);
        } catch (e) {
          for (const c of st.clients) c.write(`event: problem\ndata: ${JSON.stringify(String((e as Error).message))}\n\n`);
        }
      }
    }, TICK_MS));
    this.timers.push(setInterval(() => { for (const st of this.runs.values()) for (const c of st.clients) c.write(": keep-alive\n\n"); }, 15000));
  }

  stop(): void {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    for (const st of this.runs.values()) for (const c of st.clients) c.end();
  }

  list() {
    return listRuns(this.dir).map(({ name, experiment, status, mtime }) => ({ name, experiment, status, mtime }));
  }

  private runPath(name: string): string | null {
    if (!name || /[\\/]|\.\./.test(name)) return null;
    const path = join(this.dir, `${name}.json`);
    return existsSync(path) && existsSync(recordsPathOf(path)) ? path : null;
  }

  /** The run's state (loading it on first use), or a 404. */
  state(name: string): RunState {
    const path = this.runPath(name);
    if (!path) throw new HttpError(404, `no run "${name}"`);
    let st = this.runs.get(name);
    if (!st) {
      const run = loadRun(path, { brief: this.brief });
      st = {
        name, path, run, jsonMtime: statSync(path).mtimeMs,
        offset: 0, leftover: Buffer.alloc(0), records: [], starts: [], ends: [], cal: null, gameOf: gameBuilder(run), names: new Map(),
        rate: [], lastChange: Date.now(),
        analyzedCount: -1, analyzedJsonMtime: -1, analysisMs: 0, lastAnalysisAt: 0, snapshot: null, clients: new Set(),
      };
      this.runs.set(name, st);
    }
    return st;
  }

  /** Pick up header changes and newly appended records. Returns true if anything changed. */
  refresh(st: RunState): boolean {
    let changed = false;
    const m = statSync(st.path).mtimeMs;
    if (m !== st.jsonMtime) {
      try {
        st.run = loadRun(st.path, { brief: this.brief });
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
      const parse = getFamily(st.run.exp.family).content;
      starts.forEach((start, k) => {
        const r = JSON.parse(all.subarray(start - base, ends[k] - base).toString("utf8")) as TaggedRecord;
        // Moves aren't needed for analysis; dropping them keeps memory down on big runs. The viewer
        // reads a game's moves back from the file by its byte range. Card impact needs what each
        // game dealt and played: read that first (families with a content parser).
        const content = parse && r.moves ? parse(r.moves, r.actors) : null;
        if (content) r.content = internContent(content, st.names);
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

  /** The current analysis snapshot of a run (JSON text), as the page receives it. */
  snapshotOf(name: string): string {
    const st = this.state(name);
    this.refresh(st);
    return this.ensureSnapshot(st, true);
  }

  private snapshot(st: RunState): string {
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
    const status = run.status !== "running" ? run.status : idleSec > STALL_SEC ? "stalled" : "running";

    const recent = records.slice(-25).map((r, k) => ({
      i: records.length - Math.min(25, records.length) + k,
      variant: run.variants[r.variant]?.name ?? String(r.variant), kind: r.kind, agents: r.agents,
      ...(r.lineup ? { lineup: r.lineup } : {}), winner: r.winner, plies: r.plies, reason: r.reason, seed: r.seed,
    })).reverse();
    // Choices for the game viewer's filters.
    const kinds = new Set<string>(), agentSet = new Set<string>(), reasons = new Set<string>(), entries = new Set<string>();
    for (const r of records) {
      kinds.add(r.kind); for (const a of r.agents) agentSet.add(a); reasons.add(r.reason);
      for (const e of r.lineup ?? []) entries.add(e);
    }
    st.analysisMs = performance.now() - t0;
    return JSON.stringify({
      run: {
        name: st.name, experiment: run.exp.name, description: run.exp.description, family: run.exp.family,
        status, startedAt: started, finishedAt: run.saved.finishedAt, idleSec, games: records.length, gamesPerSec,
        stages: progress, seed: run.seed, provenance: run.saved.provenance,
        axes: run.exp.axes.map((a) => ({ name: a.name, values: a.values.map((v) => v.label) })),
        confirmEnabled: run.exp.confirm.enabled,
        skillKey, ladderAgents: run.exp.ladder?.agents ?? null,
        definition: run.saved.definition,
      },
      metrics: METRICS.map(({ id, label, description, stat, source, format, kind }) => ({ id, label, description, stat, source, format, kind })),
      report, series, hist: { binWidth: binW, counts: hist }, recent,
      watch: this.watch ? {
        variants: run.variants.map((v) => v.name), kinds: [...kinds], agents: [...agentSet], reasons: [...reasons].sort(),
        entries: [...entries].sort(),
        orders: GAME_ORDERS, liveEnabled: run.saved.watch !== false,
      } : null,
      analysisMs: Math.round(st.analysisMs),
    });
  }

  private ensureSnapshot(st: RunState, force = false): string {
    const now = Date.now();
    const stale = st.records.length !== st.analyzedCount || st.jsonMtime !== st.analyzedJsonMtime;
    // Throttle: re-analyse at most every max(1 s, 3 × the last analysis time).
    if (!st.snapshot || (stale && (force || now - st.lastAnalysisAt >= Math.max(TICK_MS, 3 * st.analysisMs)))) {
      st.snapshot = this.snapshot(st);
      st.analyzedCount = st.records.length;
      st.analyzedJsonMtime = st.jsonMtime;
      st.lastAnalysisAt = now;
    }
    return st.snapshot;
  }

  /** Server-Sent Events: the current snapshot now, then each new one. */
  stream(req: IncomingMessage, res: ServerResponse, name: string): void {
    const st = this.state(name);
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
    this.refresh(st);
    send(res, this.ensureSnapshot(st, true));
    st.clients.add(res);
    req.on("close", () => st.clients.delete(res));
  }

  private requireWatch() {
    if (!this.watch) throw new HttpError(404, "the game viewer is off (started with --watch 0)");
  }

  /** Per-group win-probability calibrations, refitted when new records arrive. */
  private calibrations(st: RunState): (r: TaggedRecord) => Calibration {
    if (!st.cal || st.cal.n !== st.records.length) st.cal = { n: st.records.length, of: calibrationCache(st.records) };
    return st.cal.of;
  }

  games(name: string, q: URLSearchParams) {
    this.requireWatch();
    const st = this.state(name);
    this.refresh(st);
    const filter: GameFilter = {
      variant: q.get("variant") ? Number(q.get("variant")) : undefined,
      kind: q.get("kind") || undefined, agent: q.get("agent") || undefined, reason: q.get("reason") || undefined,
      result: (q.get("result") || undefined) as GameFilter["result"],
      entry: q.get("entry") || undefined,
    };
    const order = (q.get("order") || "newest") as GameOrder;
    if (!(order in GAME_ORDERS)) throw new HttpError(400, `unknown order ${order}`);
    return listGames(st.records, filter, order, Math.min(200, Number(q.get("limit") || 40)), this.calibrations(st));
  }

  game(name: string, i: number) {
    this.requireWatch();
    const st = this.state(name);
    this.refresh(st);
    if (!Number.isInteger(i) || i < 0 || i >= st.records.length) throw new HttpError(404, `no game ${i}`);
    const full = readRecordAt(recordsPathOf(st.path), st.starts[i], st.ends[i]);
    return gameDetail(st.run, i, full, this.calibrations(st)(st.records[i]), st.gameOf);
  }

  /** Games in progress, from the sweep's <run>.live.json (absent, stale or finished run = none). */
  live(name: string): { enabled: boolean; games: unknown[]; ageMs: number | null } {
    this.requireWatch();
    const st = this.state(name);
    const enabled = st.run.saved.watch !== false;
    const path = st.path.replace(/\.json$/, ".live.json");
    if (!enabled || st.run.status !== "running" || !existsSync(path)) return { enabled, games: [], ageMs: null };
    try {
      const live = JSON.parse(readFileSync(path, "utf8"));
      const ageMs = Date.now() - live.updatedAt;
      // A sweep that died leaves its file behind: ignore it once it stops changing.
      return { enabled, games: ageMs < STALL_SEC * 1000 ? live.games : [], ageMs };
    } catch {
      return { enabled, games: [], ageMs: null }; // caught mid-write: the page asks again shortly
    }
  }

  /** The run's saved report (finished runs) or the live analysis (running ones), parsed. */
  report(name: string): { report: SweepReport; experiment: string; variants: number } {
    const snap = JSON.parse(this.snapshotOf(name));
    return { report: snap.report, experiment: snap.run.experiment, variants: snap.report.variants.length };
  }
}

const send = (res: ServerResponse, data: string) => res.write(`data: ${data}\n\n`);
