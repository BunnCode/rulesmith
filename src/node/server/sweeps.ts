import { fork, type ChildProcess } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseExperiment } from "../../experiments/experiment.js";
import { HttpError } from "./http.js";
import type { Library } from "./library.js";

/**
 * Sweeps started from the app. Each one is the `sweep` CLI in a child process (the same
 * code, the same worker pool and the same results/ files as `npm run sweep`), so the app
 * and the terminal are interchangeable. The child gets an IPC channel: "stop" makes it
 * mark the run as stopped and exit, keeping every game finished so far.
 *
 * One sweep at a time: each already uses every core.
 */

export interface SweepRequest {
  /** An experiment in experiments/ by name, or a full definition (e.g. a quick check). */
  experiment: string | Record<string, unknown>;
  games?: number;
  seed?: number;
  confirm?: boolean;
  watch?: boolean;
  threads?: number;
}

export interface SweepInfo {
  run: string;
  experiment: string;
  pid: number | null;
  state: "running" | "done" | "failed" | "stopped";
  exitCode: number | null;
  startedAt: string;
  endedAt: string | null;
  /** The command, for reproducing it in a terminal. */
  command: string;
  /** The last lines the sweep printed. */
  log: string[];
}

const LOG_LINES = 400;
const SWEEP_CLI = fileURLToPath(new URL("../../cli/sweep.ts", import.meta.url));
/** tsx's loader by absolute URL, so the child starts from any working directory. */
const TSX = import.meta.resolve("tsx");

export class SweepManager {
  private sweeps = new Map<string, { info: SweepInfo; child: ChildProcess | null; stopping: boolean }>();

  private resultsDir: string;

  constructor(private library: Library, resultsDir = "results") {
    this.resultsDir = resolve(resultsDir);
  }

  list(): SweepInfo[] {
    return [...this.sweeps.values()].map((s) => s.info).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  get(run: string): SweepInfo {
    const s = this.sweeps.get(run);
    if (!s) throw new HttpError(404, `no sweep "${run}" was started by this server`);
    return s.info;
  }

  running(): SweepInfo | undefined {
    return this.list().find((s) => s.state === "running");
  }

  start(req: SweepRequest): SweepInfo {
    const busy = this.running();
    if (busy) throw new HttpError(409, `sweep ${busy.run} is still running (it uses every core): stop it or wait for it to finish`);
    // Validate everything here, so mistakes show in the app instead of in a dead child process.
    let expArg: string, expName: string;
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    if (typeof req.experiment === "string") {
      const def = this.library.getExperiment(req.experiment);
      this.library.validateExperiment(def);
      expName = req.experiment;
      expArg = resolve(this.library.root, "experiments", `${req.experiment}.json`);
    } else {
      this.library.validateExperiment(req.experiment);
      expName = parseExperiment(req.experiment).name;
      expArg = "";
    }
    let run = `${expName}-${stamp}`;
    for (let k = 2; this.sweeps.has(run); k++) run = `${expName}-${stamp}-${k}`;
    if (!expArg) {
      mkdirSync(this.resultsDir, { recursive: true });
      expArg = join(this.resultsDir, `${run}.experiment.json`);
      writeFileSync(expArg, JSON.stringify(req.experiment, null, 2));
    }
    const args = ["--exp", expArg, "--out", run, "--dir", this.resultsDir];
    if (req.games) args.push("--games", String(Math.floor(req.games)));
    if (req.seed !== undefined) args.push("--seed", String(Math.floor(req.seed)));
    if (req.confirm === false) args.push("--no-confirm", "1");
    if (req.watch === false) args.push("--watch", "0");
    if (req.threads) args.push("--threads", String(Math.floor(req.threads)));

    const child = fork(SWEEP_CLI, args, {
      cwd: this.library.root,
      execArgv: ["--import", TSX],
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    });
    const info: SweepInfo = {
      run, experiment: expName, pid: child.pid ?? null, state: "running", exitCode: null,
      startedAt: new Date().toISOString(), endedAt: null,
      command: `npm run sweep -- ${args.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(" ")}`,
      log: [],
    };
    const entry = { info, child: child as ChildProcess | null, stopping: false };
    this.sweeps.set(run, entry);
    let partial = "";
    const onData = (buf: Buffer) => {
      const lines = (partial + buf.toString("utf8")).split(/\r?\n|\r/);
      partial = lines.pop() ?? "";
      for (const l of lines) if (l.trim()) info.log.push(l);
      if (info.log.length > LOG_LINES) info.log.splice(0, info.log.length - LOG_LINES);
    };
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.on("message", (m) => { if (m === "stopped") entry.stopping = true; });
    child.on("exit", (code) => {
      if (partial.trim()) info.log.push(partial);
      info.exitCode = code;
      info.endedAt = new Date().toISOString();
      info.state = entry.stopping ? "stopped" : code === 0 ? "done" : "failed";
      entry.child = null;
    });
    child.on("error", (e) => { info.log.push(`could not start the sweep: ${e.message}`); });
    return info;
  }

  /** Ask a running sweep to stop (it keeps the games finished so far); kill it if it doesn't. */
  stop(run: string): SweepInfo {
    const s = this.sweeps.get(run);
    if (!s) throw new HttpError(404, `no sweep "${run}" was started by this server`);
    const child = s.child;
    if (!child || s.info.state !== "running") return s.info;
    s.stopping = true;
    if (child.connected) child.send("stop");
    const t = setTimeout(() => { if (s.child) s.child.kill(); }, 5000);
    child.once("exit", () => clearTimeout(t));
    return s.info;
  }

  /** Stop every sweep (server shutdown). */
  stopAll(): void {
    for (const [run, s] of this.sweeps) if (s.child) this.stop(run);
  }
}
