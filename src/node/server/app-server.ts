import { createServer, type Server } from "node:http";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { compareReports } from "../../analysis/compare.js";
import { summarizePlaytests } from "../../analysis/playtests.js";
import type { SweepReport } from "../../analysis/report.js";
import { listArt, sendArt } from "./card-art.js";
import { HttpError, readJson, Router, sendJson } from "./http.js";
import { Library } from "./library.js";
import { RunsService } from "./runs-live.js";
import { SweepManager, type SweepRequest } from "./sweeps.js";

/**
 * The app's local server: a JSON API over the repo's files (rulesets, experiments, briefs,
 * playtests, sweep results) plus the React app itself, served by Vite in middleware mode
 * (one process, one port, hot reload, no build step).
 *
 * API (all JSON):
 *   GET  /api/runs                         sweep runs in results/, newest first
 *   GET  /api/stream?run=                  analysis snapshots of a run (Server-Sent Events)
 *   GET  /api/games?run=&variant=&kind=&agent=&entry=&reason=&result=&order=&limit=   (entry: a deck, or "a|b" = that matchup)
 *   GET  /api/game?run=&i=                 one game replayed: views, win probability, drama events
 *   GET  /api/live?run=                    games in progress (the sweep's .live.json)
 *   GET  /api/reports                      runs and baselines that can be compared
 *   GET  /api/compare?a=&b=&alpha=         compare two reports (refs: run:<name> or baseline:<dir>/<name>)
 *   GET  /api/library                      rulesets (presets + files), experiments, briefs
 *   GET|PUT|DELETE /api/rulesets/:family/:name   (a battle game also comes as `files`, a folder with its `problems`)
 *   PUT  /api/rulesets/:family/:name/files { files, base }   save a game's folder; base = the files as opened, null = new
 *   GET  /api/rulesets/:family/:name/art   pictures of the cards, { picture name: address }; …/art/:file is one of them
 *   GET|PUT|DELETE /api/experiments/:name
 *   POST /api/experiments-validate         validate a definition without saving it
 *   GET|PUT /api/briefs/:name
 *   GET|POST /api/playtests               games people played (GET: with per-ruleset summaries)
 *   GET|POST /api/sweeps                   sweeps started from the app; POST starts one
 *   POST /api/sweeps/:run/stop
 */

export interface AppServerOptions {
  port?: number;
  host?: string;
  /** Repo root: where rulesets/, experiments/, briefs/, playtests/ and baselines/ live. */
  root?: string;
  resultsDir?: string;
  /** false: statistics only (no replays, no live boards). */
  watch?: boolean;
  /** Re-judge every run against this brief. */
  brief?: string;
  /** Serve the React app through Vite (off in API tests). */
  ui?: boolean;
}

export interface AppServer {
  server: Server;
  url: string;
  library: Library;
  sweeps: SweepManager;
  runs: RunsService;
  close(): Promise<void>;
}

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

export async function startAppServer(opts: AppServerOptions = {}): Promise<AppServer> {
  const root = opts.root ?? ".";
  const resultsDir = opts.resultsDir ?? join(root, "results");
  const library = new Library(root);
  const runs = new RunsService({ dir: resultsDir, watch: opts.watch ?? true, brief: opts.brief });
  const sweeps = new SweepManager(library, resultsDir);
  const baselinesDir = join(root, "baselines");

  /** A comparable report: run:<name> (results/) or baseline:<dir>/<name> (baselines/). */
  function loadReport(ref: string): { label: string; report: SweepReport } {
    const [kind, ...rest] = ref.split(":");
    const id = rest.join(":");
    if (kind === "run") return { label: id, report: runs.report(id).report };
    if (kind === "baseline") {
      if (!/^[\w.-]+\/[\w.-]+$/.test(id) || id.includes("..")) throw new HttpError(400, `bad baseline id ${id}`);
      const path = join(baselinesDir, `${id}.json`);
      if (!existsSync(path)) throw new HttpError(404, `no baseline ${id}`);
      const saved = JSON.parse(readFileSync(path, "utf8"));
      if (!saved.report) throw new HttpError(422, `baseline ${id} is in the old (pre-M1b) format and has no report`);
      return { label: `baselines/${id}`, report: saved.report };
    }
    throw new HttpError(400, `report refs look like run:<name> or baseline:<dir>/<name>, not ${ref}`);
  }

  function listBaselines() {
    if (!existsSync(baselinesDir)) return [];
    return readdirSync(baselinesDir).filter((d) => statSync(join(baselinesDir, d)).isDirectory()).flatMap((d) =>
      readdirSync(join(baselinesDir, d)).filter((f) => f.endsWith(".json")).flatMap((f) => {
        try {
          const saved = JSON.parse(readFileSync(join(baselinesDir, d, f), "utf8"));
          return saved.report ? [{ ref: `baseline:${d}/${f.slice(0, -5)}`, label: `baselines/${d}/${f.slice(0, -5)}`, experiment: saved.experiment ?? "?" }] : [];
        } catch { return []; }
      }));
  }

  const body = async (req: Parameters<typeof readJson>[0]) => {
    const b = await readJson(req);
    if (b === undefined) throw new HttpError(400, "missing JSON body");
    return b;
  };
  const q = (url: URL, key: string) => {
    const v = url.searchParams.get(key);
    if (!v) throw new HttpError(400, `missing ?${key}=`);
    return v;
  };

  const api = new Router()
    .on("GET", "/api/config", () => ({ watch: runs.watch }))
    .on("GET", "/api/runs", () => runs.list())
    .on("GET", "/api/stream", ({ req, res, url }) => { runs.stream(req, res, q(url, "run")); return undefined; })
    .on("GET", "/api/games", ({ url }) => runs.games(q(url, "run"), url.searchParams))
    .on("GET", "/api/game", ({ url }) => runs.game(q(url, "run"), Number(q(url, "i"))))
    .on("GET", "/api/live", ({ url }) => runs.live(q(url, "run")))
    .on("GET", "/api/reports", () => ({
      runs: runs.list().map((r) => ({ ref: `run:${r.name}`, label: r.name, experiment: r.experiment, status: r.status })),
      baselines: listBaselines(),
    }))
    .on("GET", "/api/compare", ({ url }) => {
      const a = loadReport(q(url, "a")), b = loadReport(q(url, "b"));
      const alpha = Number(url.searchParams.get("alpha") ?? 0.05);
      return { a: a.label, b: b.label, agentsA: a.report.agents, agentsB: b.report.agents, comparison: compareReports(a.report, b.report, alpha) };
    })
    .on("GET", "/api/library", () => ({
      rulesets: library.listRulesets(), experiments: library.listExperiments(), briefs: library.listBriefs(),
    }))
    .on("GET", "/api/rulesets/:family/:name", ({ params }) => library.getRuleset(params.family, params.name))
    .on("PUT", "/api/rulesets/:family/:name", async ({ req, params }) => library.saveRuleset(params.family, params.name, await body(req)))
    .on("PUT", "/api/rulesets/:family/:name/files", async ({ req, params }) => library.saveFiles(params.family, params.name, await body(req)))
    .on("GET", "/api/rulesets/:family/:name/art", ({ url, params }) => {
      const folder = library.artFolder(params.family, params.name);
      return folder ? listArt(folder, url.pathname) : {};
    })
    .on("GET", "/api/rulesets/:family/:name/art/:file", ({ res, params }) => {
      const folder = library.artFolder(params.family, params.name);
      if (!folder) throw new HttpError(404, "this ruleset has no pictures");
      sendArt(res, folder, params.file);
    })
    .on("DELETE", "/api/rulesets/:family/:name", ({ params }) => library.deleteRuleset(params.family, params.name))
    .on("GET", "/api/experiments/:name", ({ params }) => library.getExperiment(params.name))
    .on("PUT", "/api/experiments/:name", async ({ req, params }) => library.saveExperiment(params.name, await body(req)))
    .on("DELETE", "/api/experiments/:name", ({ params }) => library.deleteExperiment(params.name))
    .on("POST", "/api/experiments-validate", async ({ req }) => library.validateExperiment(await body(req)))
    .on("GET", "/api/briefs/:name", ({ params }) => library.getBrief(params.name))
    .on("PUT", "/api/briefs/:name", async ({ req, params }) => library.saveBrief(params.name, await body(req)))
    .on("GET", "/api/playtests", () => {
      const playtests = library.listPlaytests();
      return { playtests, summary: summarizePlaytests(playtests) };
    })
    .on("POST", "/api/playtests", async ({ req }) => library.addPlaytest(await body(req)))
    .on("GET", "/api/sweeps", () => sweeps.list())
    .on("POST", "/api/sweeps", async ({ req }) => sweeps.start((await body(req)) as SweepRequest))
    .on("POST", "/api/sweeps/:run/stop", ({ params }) => sweeps.stop(params.run));

  const server = createServer();
  let vite: { middlewares: (req: any, res: any, next: () => void) => void; close(): Promise<void> } | null = null;
  if (opts.ui !== false) {
    const { createServer: createVite } = await import("vite");
    vite = await createVite({
      configFile: join(REPO_ROOT, "vite.config.ts"),
      server: { middlewareMode: true, hmr: { server } },
      appType: "spa",
    });
  }
  server.on("request", async (req, res) => {
    try {
      if (req.url?.startsWith("/api/")) {
        if (!(await api.handle(req, res))) sendJson(res, 404, { error: `no API route ${req.method} ${req.url.split("?")[0]}` });
        return;
      }
      if (vite) vite.middlewares(req, res, () => { res.writeHead(404).end("not found"); });
      else res.writeHead(404).end("not found (UI off)");
    } catch (e) {
      if (!res.headersSent) sendJson(res, 500, { error: (e as Error).message });
    }
  });
  runs.start();
  const port = opts.port ?? 5178, host = opts.host ?? "127.0.0.1";
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolve());
  });
  const addr = server.address();
  const url = `http://localhost:${typeof addr === "object" && addr ? addr.port : port}`;
  return {
    server, url, library, sweeps, runs,
    async close() {
      sweeps.stopAll();
      runs.stop();
      await vite?.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
