import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Brief } from "../analysis/brief.js";
import type { TaggedRecord } from "../analysis/report.js";
import { expandVariants, parseExperiment, type Experiment, type Variant } from "../experiments/experiment.js";
import { loadBrief } from "./experiments.js";

export const RESULTS_DIR = "results";

/** A saved (or still running) sweep: its header file and everything needed to analyse it. */
export interface SavedRun {
  /** Path of the .json file. */
  path: string;
  saved: any;
  exp: Experiment;
  variants: Variant[];
  brief: Brief;
  seed: number;
  /** "stopped": ended early from the app (the records so far are kept and can be analysed). */
  status: "running" | "done" | "stopped";
}

export const recordsPathOf = (jsonPath: string) => jsonPath.replace(/\.json$/, ".records.jsonl");

/** Load a run's header (results/<run>.json); `brief`/`alpha` override what it was run with. */
export function loadRun(jsonPath: string, opts: { brief?: string; alpha?: number } = {}): SavedRun {
  const saved = JSON.parse(readFileSync(jsonPath, "utf8"));
  if (!saved.definition) throw new Error(`${jsonPath} has no experiment definition (made before M1a?)`);
  const exp = parseExperiment(saved.definition);
  if (opts.alpha !== undefined) exp.alpha = opts.alpha;
  if (saved.overrides?.confirmEnabled === false) exp.confirm.enabled = false;
  return {
    path: jsonPath, saved, exp,
    variants: expandVariants(exp),
    brief: loadBrief(opts.brief || saved.brief || exp.brief),
    seed: saved.seed ?? 0,
    // Files from before live writing have no status: they were written when the run ended.
    status: saved.status === "running" || saved.status === "stopped" ? saved.status : "done",
  };
}

/** Parse complete lines of a records file (a trailing partial line from a live run is ignored). */
export function parseRecords(text: string): { records: TaggedRecord[]; consumed: number } {
  const end = text.lastIndexOf("\n") + 1;
  const records = text.slice(0, end).split("\n").filter(Boolean).map((l) => JSON.parse(l) as TaggedRecord);
  return { records, consumed: end };
}

export function readRecords(jsonPath: string): TaggedRecord[] {
  const p = recordsPathOf(jsonPath);
  if (!existsSync(p)) throw new Error(`No records file ${p}; this run can't be re-analysed`);
  return parseRecords(readFileSync(p, "utf8")).records;
}

/** Sweep runs in results/ that can be analysed (they have a records file), newest first. */
export function listRuns(dir = RESULTS_DIR): { name: string; path: string; mtime: number; experiment: string; status: string }[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json") && existsSync(join(dir, f.replace(/\.json$/, ".records.jsonl"))))
    .map((f) => {
      const path = join(dir, f);
      let experiment = "?", status = "done";
      try {
        const head = JSON.parse(readFileSync(path, "utf8"));
        experiment = head.experiment ?? "?";
        status = head.status === "running" || head.status === "stopped" ? head.status : "done";
        if (!head.definition) return null;
      } catch { return null; }
      const mtime = Math.max(statSync(path).mtimeMs, statSync(recordsPathOf(path)).mtimeMs);
      return { name: f.replace(/\.json$/, ""), path, mtime, experiment, status };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => b.mtime - a.mtime);
}

/**
 * Byte ranges [start, end) of the complete lines in `buf`, which starts at byte `base` of its
 * file. Lets a server keep records without their moves and read one game back on demand.
 */
export function lineRanges(buf: Uint8Array, base: number): { starts: number[]; ends: number[]; consumed: number } {
  const starts: number[] = [], ends: number[] = [];
  let from = 0;
  for (let k = 0; k < buf.length; k++) {
    if (buf[k] !== 0x0a) continue;
    if (k > from) { starts.push(base + from); ends.push(base + k); }
    from = k + 1;
  }
  return { starts, ends, consumed: from };
}

/** Read one record (with its moves) from a records file by byte range. */
export function readRecordAt(recordsPath: string, start: number, end: number): TaggedRecord {
  const fd = openSync(recordsPath, "r");
  try {
    const buf = Buffer.alloc(end - start);
    readSync(fd, buf, 0, buf.length, start);
    return JSON.parse(buf.toString("utf8")) as TaggedRecord;
  } finally {
    closeSync(fd);
  }
}
