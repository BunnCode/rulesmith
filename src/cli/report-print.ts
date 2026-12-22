import { execSync } from "node:child_process";
import { GRADES, type Grade } from "../analysis/evidence.js";
import { METRIC_BY_ID } from "../analysis/metrics.js";
import { limitLine, type Finding, type SweepReport } from "../analysis/report.js";

const pct = (x: number) => (Number.isFinite(x) ? (x * 100).toFixed(0) + "%" : "-");
const num = (x: number, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : "-");
/** Meta finding metrics (meta.ts): all scores in [0, 1]. */
const META_METRICS = new Set(["matchup", "deck", "dominance", "deckVsBaseline"]);
const fmt = (metric: string, x: number) => (METRIC_BY_ID[metric]?.format === "pct" || META_METRICS.has(metric) ? pct(x) : num(x));
/** Findings checked against a band (brief metrics; meta matchups, field scores and dominance) rather than the baseline. */
const isBand = (f: Pick<Finding, "kind" | "metric">) => f.kind === "brief" || (f.kind === "meta" && f.metric !== "deckVsBaseline");

/**
 * One row per variant × self-play strength (plus skill), with brief flags. Columns adapt
 * to the family: seat balance is the first player's share of wins in two-sided games and
 * the first seat's mean result otherwise; drama, choice and luck columns appear only
 * when some condition has them.
 */
export function printReport(r: SweepReport): void {
  const nameW = Math.max(...r.variants.map((v) => v.variant.length), 7);
  const agentW = Math.max(...r.agents.map((a) => a.length), 5);
  const selfConds = r.variants.flatMap((v) => v.conditions.filter((c) => c.kind === "self"));
  const has = (id: string) => selfConds.some((c) => Number.isFinite(c.estimates[id]?.value));
  const dupLuck = r.variants.some((v) => v.conditions.some((c) => c.kind === "skill" && Number.isFinite(c.estimates.duplicateLuck?.value)));
  const seat = has("firstPlayerShare") ? "firstPlayerShare" : "firstSeatResult";
  const cols: { id: string; head: string; w: number; d?: number }[] = [
    { id: "drawRate", head: "draw", w: 5 },
    { id: "lengthMedian", head: "len(med)", w: 8, d: 0 },
    ...(has("turnsMedian") ? [{ id: "turnsMedian", head: "turns", w: 5, d: 0 }] : []),
    { id: "branchingMean", head: "branch", w: 6 },
    ...(has("decisionDensity") && has("luckyWinRate") ? [{ id: "decisionDensity", head: "choice", w: 6 }] : []),
    ...(has("leadChanges") ? [{ id: "leadChanges", head: "leadchg", w: 7, d: 2 }] : []),
    ...(has("mopUpFraction") ? [{ id: "mopUpFraction", head: "mopup", w: 5 }] : []),
    ...(has("luckyWinRate") ? [{ id: "luckyWinRate", head: "lucky", w: 5 }] : []),
    ...(has("luckShare") ? [{ id: "luckShare", head: "luck", w: 4 }] : []),
  ];
  const cell = (id: string, x: number | undefined, d = 1) =>
    METRIC_BY_ID[id].format === "pct" ? pct(x ?? NaN) : num(x ?? NaN, d);
  console.log(`brief "${r.brief.name}", baseline "${r.baseline}", alpha ${r.alpha} (Holm)\n`);
  const seatHead = seat === "firstPlayerShare" ? "1st-share [95% CI]" : "seat-1 [95% CI]";
  console.log("variant".padEnd(nameW) + "  " + "agent".padEnd(agentW) + "  games  " + seatHead.padEnd(19) +
    cols.map((c) => c.head.padStart(c.w)).join("  ") + "  skill" + (dupLuck ? "  dup-luck" : "") + "   flags (! = flag, ? = watch)");
  for (const v of r.variants) {
    const skill = v.conditions.find((c) => c.kind === "skill");
    for (const c of v.conditions.filter((c) => c.kind === "self" && (c.games > 0 || c.luckGames))) {
      const e = c.estimates;
      const fs = e[seat];
      const flags = [...c.checks, ...(c === v.conditions[0] && skill ? skill.checks : [])]
        .filter((k) => k.status !== "in").map((k) => (k.status === "flag" ? "!" : "?") + k.flag);
      console.log(
        (v.variant + (v.isBaseline ? " *" : "")).padEnd(nameW) + "  " + c.key.padEnd(agentW) +
        `  ${String(c.games).padStart(5)}  ${pct(fs.value).padStart(4)} [${pct(fs.ci[0])}-${pct(fs.ci[1])}]`.padEnd(27) +
        cols.map((col) => cell(col.id, e[col.id]?.value, col.d).padStart(col.w)).join("  ") +
        `  ${(c === v.conditions[0] && skill ? pct(skill.estimates.skill.value) : "").padStart(5)}` +
        (dupLuck ? `  ${(c === v.conditions[0] && skill ? pct(skill.estimates.duplicateLuck?.value ?? NaN) : "").padStart(8)}` : "") +
        `   ${flags.join(" ")}`,
      );
    }
  }
  console.log(selfConds.some((c) => c.games > 0 || c.luckGames) ? "(* = baseline)" : "(no self-play of the rulesets' own seats: see the meta stage below)");
  for (const v of r.variants) {
    for (const c of v.conditions) {
      const line = limitLine(c.reasons);
      if (line) console.log(`${v.variant} | ${c.key}: ${line}`);
    }
  }
  if (r.notes) console.log(`\nWhat this game simplifies:\n${r.notes.map((n) => `  - ${n}`).join("\n")}`);
}

export function printLadders(r: SweepReport): void {
  for (const v of r.variants) {
    const L = v.ladder;
    if (!L) continue;
    console.log(`\nLadder ${v.variant}: skill-chain depth ${L.depth}/${L.agents.length}, Elo range ${num(L.eloRange, 0)}` +
      (L.monotonic ? "" : "  NOT MONOTONIC"));
    console.log("  " + L.elo.map((e, i) => i === 0 ? `${e.agent} 0 (anchor)`
      : e.lowerBound ? `${e.agent} >=${num(e.elo, 0)}` : `${e.agent} ${num(e.elo, 0)} [${num(e.ci[0], 0)}..${num(e.ci[1], 0)}]`).join("  "));
    console.log("  " + L.steps.map((s) => `${s.higher}>${s.lower} ${pct(s.score)}${s.distinct ? "" : " (n.s.)"}`).join("  "));
  }
  if (r.variants.some((v) => v.ladder?.elo.some((e) => e.lowerBound))) {
    console.log("(>= : a rung below never took a point, so the gap is only a lower bound set by the rating prior)");
  }
}

const STATUS_WORD = { confirmed: "confirmed", "not-confirmed": "NOT confirmed", unconfirmed: "awaiting confirmation" };

/** One cell: how this metric looked under one condition (strength), with or without a finding. */
function findingCell(f: Finding): string {
  const v = fmt(f.metric, f.sweep.value), ref = fmt(f.metric, f.sweep.reference);
  const what = f.metric === "dominance" ? `worst matchup ${v} (> ${ref})`
    : isBand(f) ? `${v} (band ${f.direction === "high" ? "<=" : ">="} ${ref})` : `${v} vs ${ref} ${f.direction === "high" ? "higher" : "lower"}`;
  return `${f.condition} ${what}, ${STATUS_WORD[f.status]}`;
}

/**
 * Findings grouped by variant and metric, one cell per strength, so effects that hold at
 * one search depth only (or flip direction with skill) are visible at a glance.
 */
export function printFindings(r: SweepReport): void {
  if (!r.findings.length) {
    console.log("\nNo flags or baseline differences survived correction.");
    return;
  }
  console.log("\nFlags and differences from the baseline (re-tested on fresh seeds; only \"confirmed\" ones are findings):");
  for (const v of r.variants) {
    const fs = r.findings.filter((f) => f.variant === v.variant);
    if (!fs.length) continue;
    console.log(`  ${v.variant}`);
    const groups = new Map<string, Finding[]>();
    for (const f of fs) {
      const key = `${f.kind}|${f.metric}|${f.subject ?? ""}`;
      (groups.get(key) ?? groups.set(key, []).get(key)!).push(f);
    }
    for (const [key, g] of groups) {
      const [kind, metric] = key.split("|");
      const title = kind === "brief" ? g[0].label.replace(/ \((low|high)\)$/, "") : kind === "meta" ? g[0].label : `${metric} vs baseline`;
      const cells = (g[0].byStrength ? r.agents : [...new Set(g.map((f) => f.condition))]).flatMap((cond) => {
        const here = g.filter((f) => f.condition === cond);
        if (here.length) return here.map(findingCell);
        const b = g[0].byStrength?.[cond];
        if (!b) return [];
        const ref = isBand(g[0]) ? "" : ` vs ${fmt(metric, b.reference)}`;
        return [`${cond} ${fmt(metric, b.value)}${ref}, ${b.status}`];
      });
      console.log(`    ${title.padEnd(26)} ${cells.join(" | ")}`);
      const best = groupGrade(g);
      if (best) console.log(`    ${"".padEnd(26)} grade ${best.grade}: ${best.gradeReason}`);
    }
  }
  const count = (s: Finding["status"]) => r.findings.filter((f) => f.status === s).length;
  const confirmed = r.findings.filter((f) => f.status === "confirmed");
  const graded = (g: Grade) => confirmed.filter((f) => f.grade === g).length;
  console.log(`  ${count("confirmed")} confirmed (${graded("C")} grade C, ${graded("D")} grade D), ${count("not-confirmed")} not confirmed ` +
    `(likely false positives), ${count("unconfirmed")} awaiting confirmation. p-values are in the .json report.`);
  console.log(`  Grade C = ${GRADES.C}: a finding. Grade D = ${GRADES.D}.`);
}

/** The best-graded confirmed finding of a group (same variant, kind and metric), if any. */
export function groupGrade(g: Finding[]): Finding | undefined {
  return g.filter((f) => f.status === "confirmed").sort((a, b) => a.grade.localeCompare(b.grade))[0];
}

const VERDICT_MARK = { converged: "=", diverged: "≠", unresolved: "?" } as const;

/**
 * Do the two strongest self-play strengths agree? One line per variant: the game values
 * (seat balance, draws), then the player-relative metrics that change with strength.
 */
export function printConvergence(r: SweepReport): void {
  const withData = r.variants.filter((v) => v.convergence?.length);
  if (!withData.length) return;
  const [a, b] = withData[0].convergence[0].strengths;
  const has = (id: string) => withData.some((v) => v.convergence.some((c) => c.metric === id));
  const values = (has("firstPlayerShare") ? ["firstPlayerShare", "drawRate"] : ["firstSeatResult", "drawRate"]).filter(has);
  const nameW = Math.max(...r.variants.map((v) => v.variant.length), 7);
  console.log(`\nDo ${a} and ${b} agree? (= converged within the tolerance, ≠ differ after Holm, ? not settled: games per strength needed)`);
  console.log("  " + "variant".padEnd(nameW) + "  " + values.map((m) => METRIC_BY_ID[m].label.padEnd(24)).join("") + "player-relative metrics that change with strength");
  for (const v of withData) {
    const cells = values.map((m) => {
      const c = v.convergence.find((x) => x.metric === m);
      if (!c) return "-".padEnd(24);
      const need = c.verdict === "unresolved" ? (c.gamesNeeded ? ` ~${c.gamesNeeded}` : " gap>=tol") : "";
      return `${fmt(m, c.values[0])} ${VERDICT_MARK[c.verdict]} ${fmt(m, c.values[1])}${need}`.padEnd(24);
    });
    const moving = v.convergence.filter((c) => c.verdict === "diverged" && METRIC_BY_ID[c.metric].kind === "player")
      .map((c) => `${METRIC_BY_ID[c.metric].label} ${fmt(c.metric, c.values[0])}→${fmt(c.metric, c.values[1])}`);
    console.log("  " + (v.variant + (v.isBaseline ? " *" : "")).padEnd(nameW) + "  " + cells.join("") + (moving.join(", ") || "-"));
  }
}

/** Which code produced these results, so old runs stay interpretable after the engine changes. */
export function provenance() {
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

/** One row per variant × condition. */
export function reportCsv(r: SweepReport, axes: string[]): string {
  const ids = ["firstPlayerShare", "drawRate", "lengthMedian", "lengthMean", "branchingMean", "leadChanges",
    "comebackRate", "mopUpFraction", "skill"];
  const head = [...axes, "condition", "games", ...ids.flatMap((id) => [id, `${id}_lo`, `${id}_hi`]), "flags", "watch"];
  const rows = r.variants.flatMap((v) => v.conditions.map((c) => [
    ...axes.map((a) => JSON.stringify(v.labels[a] ?? "")), JSON.stringify(c.key), c.games,
    ...ids.flatMap((id): (string | number)[] => {
      const e = c.estimates[id];
      return e ? [e.value, e.ci[0], e.ci[1]] : ["", "", ""];
    }),
    JSON.stringify(c.checks.filter((k) => k.status === "flag").map((k) => k.flag).join(" ")),
    JSON.stringify(c.checks.filter((k) => k.status === "watch").map((k) => k.flag).join(" ")),
  ].join(",")));
  return [head.join(","), ...rows].join("\n") + "\n";
}

const mark = (status?: string) => (status === "flag" ? "!" : status === "watch" ? "?" : " ");

/**
 * The meta stage per variant and strength: the matchup matrix (row's score against the
 * column, both seatings averaged), each entry's field score, its weight in the
 * maximum-entropy Nash equilibrium (how often it is in the bootstrap equilibria) and its
 * rating against the Nash mix, and the seat split.
 */
export function printMeta(r: SweepReport): void {
  const M = r.meta;
  if (!M) return;
  const noun = M.noun;
  const w = Math.max(...M.entries.map((e) => e.length), 5);
  const cw = w + 2; // matrix cell: value, its mark, padding
  const range = (ci: [number, number]) => `[${pct(ci[0]).replace("%", "")}-${pct(ci[1])}]`;
  console.log(`\nMeta: ${M.entries.length} ${noun}s, row's score against column (both seatings of each seed; ! = flag, ? = watch)`);
  for (const v of M.variants) {
    for (const c of v.conditions) {
      const n = c.nash;
      const div = n ? `diversity ${num(n.diversity, 2)}${n.diversityCi ? ` [${num(n.diversityCi[0], 2)}-${num(n.diversityCi[1], 2)}]` : ""} effective ${noun}s` : "Nash: not every matchup played yet";
      console.log(`  ${v.variant}${v.isBaseline ? " *" : ""} | ${c.agent}: ${c.games} games, first seat ${pct(c.firstSeat.value)}, ${div}`);
      // Ban tests: every deck's field score minus the baseline's, paired by seed, shown whether or not it is significant
      // (a null result with a narrow interval is an answer too).
      const hasDiff = c.decks.some((d) => d.diff);
      const pts = (x: number) => (x > 0 ? "+" : "") + num(x * 100, 1);
      console.log("    " + "".padEnd(w) + M.entries.map((e) => e.padStart(cw - 1) + " ").join("") +
        " | " + "field [95% CI]".padEnd(17) + "meta (in eq.)".padStart(14) + "vs meta".padStart(9) + "1st/2nd".padStart(10) +
        (hasDiff ? "vs base [95% CI]".padStart(22) : "") + "  flags");
      c.decks.forEach((d, i) => {
        const cells = M.entries.map((_, j) => {
          if (i === j) return "-".padStart(cw - 1) + " ";
          const p = c.pairs.find((x) => x.a === Math.min(i, j) && x.b === Math.max(i, j));
          const fav = p?.check?.side === (i < j ? "high" : "low");
          return pct(c.matrix[i][j]).padStart(cw - 1) + (fav ? mark(p?.check?.status) : " ");
        }).join("");
        const field = `${pct(d.field).padStart(4)} ${range(d.ci)}`;
        const meta = d.weight === undefined ? "-" : `${pct(d.weight).padStart(4)}${d.support !== undefined ? ` (${pct(d.support).padStart(4)})` : ""}`;
        const flags = [
          d.check && d.check.status !== "in" ? `${d.check.side === "high" ? "over" : "under"}${mark(d.check.status)}` : "",
          d.dominance && d.dominance.status !== "in" ? `dominant${mark(d.dominance.status)}` : "",
        ].filter(Boolean).join(" ");
        const base = d.diff ? `${pts(d.diff.diff)} [${pts(d.diff.ci[0])}, ${pts(d.diff.ci[1])}]${d.diff.significant ? "!" : " "}` : "";
        console.log("    " + d.entry.padEnd(w) + cells + " | " + field.padEnd(17) + meta.padStart(14) +
          pct(d.rating ?? NaN).padStart(9) + `${pct(d.first)}/${pct(d.second)}`.padStart(10) +
          (hasDiff ? base.padStart(22) : "") + (flags ? "  " + flags : ""));
      });
    }
  }
  const anyDiff = M.variants.some((v) => v.conditions.some((c) => c.decks.some((d) => d.diff)));
  console.log(`  field = mean score against the other ${noun}s; meta = weight in the maximum-entropy Nash equilibrium (in eq. = share of ` +
    `bootstrap resamples it is part of); vs meta = score against that mix; ` +
    (anyDiff ? `vs base = field score minus the baseline's, paired by seed, in points (! = significant after Holm across all of the run's baseline differences); ` : "") +
    `flags: over/under = outside the brief's ${noun} band, dominant = beats every other ${noun}.`);
  const conv = M.variants.flatMap((v) => v.convergence.map((c) => ({ v: v.variant, c })));
  if (conv.length) {
    const count = (k: string) => conv.filter((x) => x.c.verdict === k).length;
    console.log(`  Strengths ${conv[0].c.strengths.join(" vs ")}: ${count("converged")} matchups and field scores agree, ` +
      `${count("diverged")} differ, ${count("unresolved")} not settled.`);
  }
}

/** Card impact: per entry, the cards whose opening deal moves the result most (causal), with how they are used. */
export function printCards(r: SweepReport, top = 3): void {
  const C = r.cards;
  if (!C || !C.conditions.length) return;
  console.log(`\nCard impact: opening-deal effect on the ${r.meta?.noun ?? "deck"}'s result (with − without, stratified by opponent and seat; ` +
    `! = significant after Holm across ${C.tests} cards). Seen/played results are associations.`);
  const variantName = (i: number) => r.variants[i]?.variant ?? String(i);
  for (const c of C.conditions) {
    console.log(`  ${variantName(c.variant)} | ${c.agent}`);
    for (const d of c.decks) {
      const ranked = d.cards.filter((x) => x.opening).sort((a, b) => Math.abs(b.opening!.effect) - Math.abs(a.opening!.effect)).slice(0, top);
      const cells = ranked.map((x) => {
        const o = x.opening!;
        const sign = (v: number) => `${v > 0 ? "+" : ""}${num(v * 100, 0)}`;
        return `${x.card} ${sign(o.effect)} [${sign(o.ci[0])},${sign(o.ci[1])}]${o.significant ? "!" : ""} (played in ${pct(x.played)})`;
      });
      console.log(`    ${d.entry.padEnd(10)} ${String(d.games).padStart(5)} games, ${pct(d.result)}  ${cells.join("  ") || "-"}`);
    }
  }
}
