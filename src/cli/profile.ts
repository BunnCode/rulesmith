/**
 * A ruleset's rule profile (docs/measurement-strategy.md P1): exact rule properties, models
 * with their assumptions, and predictions for sweep metrics. Plays no bot games.
 *
 *   npm run profile -- --family duel --rules blockade
 *   npm run profile -- --family duel --rules my-duel.json --samples 2000
 *   npm run profile -- --family race --rules race24 --set '{"hitting":false}'   (JSON merge patch)
 *   npm run profile -- --family race --rules long40 --budget 4000000           (larger exact solves)
 */
import { readFileSync } from "node:fs";
import type { CellFormat, ProfileSection } from "../core/profile.js";
import { mergePatch } from "../experiments/experiment.js";
import { getFamily, resolveRules } from "../games/registry.js";
import { parseArgs } from "./args.js";

const args = parseArgs(process.argv.slice(2), { family: "duel", rules: "", samples: "", budget: "", set: "" });
if (!args.rules) throw new Error("Pass --rules <preset name or file.json> (and --family)");
const family = getFamily(args.family);
if (!family.profile) throw new Error(`The ${args.family} family has no rule profile yet`);
let rules = resolveRules(args.family, args.rules.endsWith(".json") ? JSON.parse(readFileSync(args.rules, "utf8")) : args.rules);
if (args.set) rules = resolveRules(args.family, mergePatch(rules, JSON.parse(args.set)) as object);
const profile = family.profile(rules, {
  samples: args.samples ? Number(args.samples) : undefined,
  budget: args.budget ? Number(args.budget) : undefined,
});

const cell = (x: string | number | null, f: CellFormat | undefined) => {
  if (x === null || x === undefined) return "-";
  if (typeof x === "string") return x;
  if (!Number.isFinite(x)) return "-";
  if (f === "pct") return `${(x * 100).toFixed(0)}%`;
  if (f === "int") return String(Math.round(x));
  return Math.abs(x) >= 100 ? x.toFixed(0) : x.toFixed(1);
};

function print(s: ProfileSection) {
  console.log(`\n== ${s.title} (${s.kind === "rule" ? "rule property" : s.kind}, ${s.method})`);
  console.log(s.note);
  if (s.assumptions.length) console.log(`Assumes: ${s.assumptions.join("; ")}.`);
  if (s.table) {
    const t = s.table;
    const cells = [t.columns, ...t.rows.map((r) => r.map((x, i) => cell(x, t.formats?.[i])))];
    const w = t.columns.map((_, i) => Math.max(...cells.map((r) => String(r[i] ?? "").length)));
    for (const r of cells) console.log("  " + r.map((x, i) => (i === 0 ? String(x).padEnd(w[i]) : String(x).padStart(w[i]))).join("  "));
  }
  for (const it of s.items ?? []) console.log(`  ${it.level === "warn" ? "!" : "-"} ${it.text}`);
  for (const p of s.predictions ?? []) {
    const f = p.format ?? "pct";
    console.log(`  prediction: ${p.metric} ${p.bound === "atLeast" ? "≥ " : p.bound === "atMost" ? "≤ " : ""}${cell(p.value, f)}${p.interval ? ` [${cell(p.interval[0], f)}-${cell(p.interval[1], f)}]` : ""} (${p.basis})`);
  }
}

console.log(`${rules.name} (${args.family}): rule profile in ${profile.ms ?? "?"} ms`);
profile.sections.forEach(print);
