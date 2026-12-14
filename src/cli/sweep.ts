/**
 * Run an experiment: every variant gets self-play (balance/feel metrics)
 * and an optional strong-vs-weak skill test. Results go to results/.
 *
 *   npm run sweep -- --exp mini6-rules                 (experiments/mini6-rules.json)
 *   npm run sweep -- --exp path/to/my-exp.json --games 400 --seed 5000
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { expandVariants } from "../experiments/experiment.js";
import { listExperiments, loadExperiment } from "../node/experiments.js";
import { runJobs, type Job } from "../node/pool.js";
import { selfPlayMetrics, skillScore } from "../sim/metrics.js";
import { diagnose } from "../sim/diagnose.js";
import { parseArgs } from "./args.js";

const args = parseArgs(process.argv.slice(2), { exp: "", games: "", seed: "1000", threads: "" });
if (!args.exp) {
  console.log("Experiments:\n" + listExperiments().map((n) => `  ${n}: ${loadExperiment(n).exp.description}`).join("\n"));
  process.exit(0);
}
const { exp, raw: rawExperiment } = loadExperiment(args.exp);
const selfGames = Number(args.games || exp.selfPlay.games);
const seed0 = Number(args.seed);
const variants = expandVariants(exp);

// Build every game as an independent job so all cores stay busy.
interface Tag { v: number; kind: "self" | "skill" }
const jobs: Job[] = [];
const tags: Tag[] = [];
variants.forEach((v, vi) => {
  for (let g = 0; g < selfGames; g++) {
    jobs.push({ family: exp.family, rules: v.rules, agents: [exp.selfPlay.agent, exp.selfPlay.agent], seed: seed0 + g });
    tags.push({ v: vi, kind: "self" });
  }
  if (exp.skill) {
    for (let g = 0; g < exp.skill.games; g++) {
      const pair = g % 2 === 0 ? [exp.skill.strong, exp.skill.weak] : [exp.skill.weak, exp.skill.strong];
      jobs.push({ family: exp.family, rules: v.rules, agents: pair, seed: seed0 + 100000 + g });
      tags.push({ v: vi, kind: "skill" });
    }
  }
});

console.log(`${exp.name}: ${exp.description}`);
console.log(`${variants.length} variants, ${jobs.length} games`);
const t0 = performance.now();
const records = await runJobs(jobs, (d, t) => {
  if (d % 50 === 0 || d === t) process.stdout.write(process.stdout.isTTY ? `\r  ${d}/${t} games` : (d === t ? `  ${t} games done` : ""));
}, args.threads ? Number(args.threads) : undefined);
console.log(`  (${((performance.now() - t0) / 1000).toFixed(1)}s)\n`);

const rows = variants.map((v, vi) => {
  const self = records.filter((_, i) => tags[i].v === vi && tags[i].kind === "self");
  const skillRecs = records.filter((_, i) => tags[i].v === vi && tags[i].kind === "skill");
  const m = selfPlayMetrics(self);
  const skill = exp.skill ? skillScore(skillRecs, exp.skill.strong).score : undefined;
  return { variant: v.name, labels: v.labels, metrics: m, skill, flags: diagnose(m, skill) };
});

// Console table
const pct = (x: number) => (x * 100).toFixed(0).padStart(3) + "%";
const nameW = Math.max(...rows.map((r) => r.variant.length), 7);
console.log(
  "variant".padEnd(nameW) + "   P1win  P2win  draw  1st-share  len(med)  branch  leadchg  mopup  skill  flags",
);
for (const r of rows) {
  const m = r.metrics;
  console.log(
    r.variant.padEnd(nameW) +
    `   ${pct(m.seat0WinRate)}   ${pct(m.seat1WinRate)}  ${pct(m.drawRate)}     ${pct(m.firstPlayerShare)}` +
    `     ${String(Math.round(m.lengthMedian)).padStart(4)}    ${m.branchingMean.toFixed(1).padStart(5)}` +
    `     ${m.leadChangesMean.toFixed(2)}   ${pct(m.mopUpFraction)}   ${r.skill === undefined ? "  -" : pct(r.skill)}` +
    `  ${r.flags.map((f) => f.flag).join(" ")}`,
  );
}

// Files
mkdirSync("results", { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const base = `results/${exp.name}-${stamp}`;
writeFileSync(`${base}.json`, JSON.stringify({
  experiment: exp.name, description: exp.description, family: exp.family, selfPlayAgent: exp.selfPlay.agent,
  selfPlayGames: selfGames, skill: exp.skill, seed: seed0,
  /** The experiment exactly as written, so the run can be repeated or edited later. */
  definition: rawExperiment,
  provenance: provenance(),
  variants: rows.map((r, i) => ({ ...r, rules: variants[i].rules })),
}, null, 2));
// Raw games, one per line: enough to replay any game or recompute new metrics later.
writeFileSync(`${base}.records.jsonl`, records.map((r, i) => JSON.stringify({
  variant: tags[i].v, kind: tags[i].kind, ...r,
  evalTrace: r.evalTrace.map((e) => e.map((v) => Math.round(v * 1000) / 1000)),
  searchTrace: r.searchTrace.map((v) => (v === null ? null : Math.round(v * 1000) / 1000)),
})).join("\n") + "\n");
const csvHead = [...exp.axes.map((a) => a.name), "p1_win", "p2_win", "draw", "first_share", "len_mean",
  "len_median", "branching", "lead_changes", "comeback_rate", "mopup", "skill", "flags"];
const csv = [csvHead.join(",")].concat(rows.map((r) => {
  const m = r.metrics;
  return [...exp.axes.map((a) => JSON.stringify(r.labels[a.name])), m.seat0WinRate, m.seat1WinRate, m.drawRate,
    m.firstPlayerShare, m.lengthMean, m.lengthMedian, m.branchingMean, m.leadChangesMean, m.comebackRate,
    m.mopUpFraction, r.skill ?? "", JSON.stringify(r.flags.map((f) => f.flag).join(" "))].join(",");
}));
writeFileSync(`${base}.csv`, csv.join("\n"));
console.log(`\nSaved ${base}.json, .csv and .records.jsonl`);
for (const r of rows.filter((r) => r.flags.length)) {
  console.log(`  ${r.variant}: ${r.flags.map((f) => `${f.flag} (${f.detail})`).join("; ")}`);
}

/** Which code produced these results, so old runs stay interpretable after the engine changes. */
function provenance() {
  const git = (cmd: string) => {
    try { return execSync(`git ${cmd}`, { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); }
    catch { return null; }
  };
  return {
    createdAt: new Date().toISOString(),
    gitCommit: git("rev-parse HEAD"),
    gitDirty: (git("status --porcelain") ?? "") !== "",
    node: process.version,
  };
}
