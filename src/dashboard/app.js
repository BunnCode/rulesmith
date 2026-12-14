// Ruleset Explorer dashboard client. Plain JS (no build step yet; M2 brings Vite + TS).
// Receives analysis snapshots from the dashboard server (Server-Sent Events) and draws
// everything with hand-built SVG. All numbers come from the server's analyzeSweep, the
// same code the CLI uses, so the page and `npm run analyze` always agree.

import { gamesOnRun, gamesOnSnapshot, gamesOpen } from "./games.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const state = {
  runs: [],
  run: null,          // name of the run shown
  follow: true,
  snap: null,
  source: null,
  selected: null,     // selected variant index
  metric: "firstPlayerShare",
};

// ---------------------------------------------------------------------------------------
// Formatting

let METRIC = {};
const isFinite_ = (x) => typeof x === "number" && Number.isFinite(x);
function fmt(metric, x, digits) {
  if (!isFinite_(x)) return "–";
  const def = METRIC[metric];
  if (def && def.format === "pct") return (x * 100).toFixed(digits ?? 0) + "%";
  return Math.abs(x) >= 100 ? x.toFixed(0) : x.toFixed(digits ?? 1);
}
const pct = (x, d = 0) => (isFinite_(x) ? (x * 100).toFixed(d) + "%" : "–");
function duration(sec) {
  if (!isFinite_(sec) || sec < 0) return "–";
  if (sec < 60) return `${Math.round(sec)}s`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m ${String(Math.round(sec % 60)).padStart(2, "0")}s`;
  return `${Math.floor(sec / 3600)}h ${String(Math.floor((sec % 3600) / 60)).padStart(2, "0")}m`;
}
const agentColor = (agent) => {
  const i = state.snap?.report.agents.indexOf(agent) ?? -1;
  return i >= 0 ? `var(--series-${Math.min(4, i + 1)})` : "var(--text-primary)";
};
const shortName = (s, n = 44) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

// ---------------------------------------------------------------------------------------
// Tooltip (event delegation on [data-tip], plus custom crosshair handlers)

const tip = $("tip");
function showTip(html, x, y) {
  tip.innerHTML = html;
  tip.hidden = false;
  const w = tip.offsetWidth, h = tip.offsetHeight;
  tip.style.left = Math.min(window.innerWidth - w - 8, x + 14) + "px";
  tip.style.top = (y + h + 20 > window.innerHeight ? y - h - 12 : y + 14) + "px";
}
const hideTip = () => { tip.hidden = true; };
document.addEventListener("mousemove", (e) => {
  const t = e.target.closest?.("[data-tip]");
  if (t) showTip(t.getAttribute("data-tip"), e.clientX, e.clientY);
  else if (!e.target.closest?.("[data-cross]")) hideTip();
});
document.addEventListener("mouseleave", hideTip);

// ---------------------------------------------------------------------------------------
// Scales and SVG helpers

const scale = (d0, d1, r0, r1) => (v) => r0 + ((v - d0) / (d1 - d0 || 1)) * (r1 - r0);
function niceTicks(lo, hi, count = 5) {
  const span = hi - lo || 1;
  const step0 = span / count;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count) ?? 10 * mag;
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}
function domainOf(values, pad = 0.06) {
  const xs = values.filter(isFinite_);
  if (!xs.length) return [0, 1];
  let lo = Math.min(...xs), hi = Math.max(...xs);
  if (lo === hi) { lo -= 0.5 * (Math.abs(lo) || 1); hi += 0.5 * (Math.abs(hi) || 1); }
  const p = (hi - lo) * pad;
  return [lo - p, hi + p];
}
const empty = (msg) => `<div class="empty">${esc(msg)}</div>`;

// ---------------------------------------------------------------------------------------
// Run list + stream

async function loadRuns() {
  try {
    const runs = await (await fetch("/api/runs")).json();
    state.runs = runs;
    const sel = $("runSelect");
    const current = state.run;
    sel.innerHTML = runs.length
      ? runs.map((r) => `<option value="${esc(r.name)}">${r.status === "running" ? "● " : ""}${esc(r.name)}</option>`).join("")
      : `<option value="">(no runs in results/)</option>`;
    if (state.follow && runs[0] && runs[0].name !== current) open(runs[0].name);
    else if (current) sel.value = current;
  } catch {
    $("conn").textContent = "server unreachable";
  }
}

function open(name) {
  if (!name) return;
  state.run = name;
  $("runSelect").value = name;
  if (state.source) state.source.close();
  state.snap = null;
  state.selected = null;
  gamesOnRun(name);
  $("conn").textContent = "connecting…";
  const es = new EventSource(`/api/stream?run=${encodeURIComponent(name)}`);
  state.source = es;
  es.onmessage = (ev) => {
    const snap = JSON.parse(ev.data);
    state.snap = snap;
    METRIC = Object.fromEntries(snap.metrics.map((m) => [m.id, m]));
    $("conn").textContent = `live · analysed ${snap.run.games.toLocaleString()} games in ${snap.analysisMs} ms`;
    render();
  };
  es.addEventListener("problem", (ev) => { $("conn").textContent = "analysis error: " + JSON.parse(ev.data); });
  es.onerror = () => { $("conn").textContent = "reconnecting…"; };
}

$("runSelect").addEventListener("change", (e) => {
  state.follow = false;
  $("follow").checked = false;
  open(e.target.value);
});
$("follow").addEventListener("change", (e) => { state.follow = e.target.checked; loadRuns(); });

// ---------------------------------------------------------------------------------------
// Render

function render() {
  const s = state.snap;
  if (!s) return;
  const vs = s.report.variants;
  if (state.selected === null || state.selected >= vs.length) {
    const b = vs.findIndex((v) => v.isBaseline);
    state.selected = b >= 0 ? b : 0;
  }
  renderHeader(s);
  renderTable(s);
  renderForest(s);
  renderSelected(s);
  renderFindings(s);
  renderFeed(s);
  gamesOnSnapshot(s);
}

function legendHtml(agents) {
  if (agents.length < 2) return "";
  return agents.map((a) => `<span class="key"><span class="sw" style="background:${agentColor(a)}"></span>${esc(a)} self-play</span>`).join("");
}

function renderHeader(s) {
  const r = s.run;
  document.title = `${r.status === "running" ? "● " : ""}${r.experiment} · Ruleset Explorer`;
  $("expName").textContent = r.experiment;
  $("expDesc").textContent = r.description;
  const label = { running: "Running", done: "Done", stalled: "No new games for " + duration(r.idleSec) }[r.status];
  $("statusPill").className = `pill ${r.status}`;
  $("statusPill").innerHTML = `<span class="dot"></span>${esc(label)}`;

  const started = r.startedAt ? new Date(r.startedAt) : null;
  const end = r.status === "done" && r.finishedAt ? new Date(r.finishedAt) : new Date();
  const elapsed = started ? (end - started) / 1000 : NaN;
  const conds = s.report.variants.length * s.report.agents.length;
  const checks = s.report.variants.flatMap((v) => v.conditions.flatMap((c) => c.checks));
  const flags = checks.filter((c) => c.status === "flag").length, watch = checks.filter((c) => c.status === "watch").length;
  const fs = s.report.findings;
  const conf = fs.filter((f) => f.status === "confirmed").length;
  const total = r.stages.reduce((a, st) => a + st.games, 0);
  const cur = r.stages.find((st) => st.done < st.games);
  const eta = r.status === "running" && cur && r.gamesPerSec > 0 ? (cur.games - cur.done) / r.gamesPerSec : NaN;
  const tiles = [
    ["Games played", r.games.toLocaleString(), total ? `of ${total.toLocaleString()} scheduled so far` : ""],
    ["Speed", r.status === "running" ? `${r.gamesPerSec.toFixed(1)}/s` : "–", r.status === "running" && isFinite_(eta) ? `current stage ≈ ${duration(eta)} left` : ""],
    [r.status === "done" ? "Duration" : "Elapsed", duration(elapsed), r.seed !== undefined ? `seed ${r.seed}` : ""],
    ["Conditions", `${s.report.variants.length} × ${s.report.agents.length}`, `variants × strengths (${s.report.agents.join(", ")})`],
    ["Brief flags", String(flags), `${watch} on watch · brief “${s.report.brief.name}”`],
    ["Findings", `${conf}`, `confirmed of ${fs.length} flags/differences`],
  ];
  $("tiles").innerHTML = tiles.map(([l, v, sub]) => `<div class="tile"><div class="label">${esc(l)}</div><div class="value">${esc(v)}</div><div class="sub">${esc(sub)}</div></div>`).join("");
  $("stages").innerHTML = r.stages.length
    ? r.stages.map((st) => `<div class="stage ${st.done >= st.games ? "done" : ""}"><span>${esc(st.label)}</span>` +
      `<div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="${st.games}" aria-valuenow="${st.done}"><span style="width:${(100 * st.done) / st.games}%"></span></div>` +
      `<span class="count">${st.done.toLocaleString()} / ${st.games.toLocaleString()}</span></div>`).join("") +
      (r.status === "running" && r.confirmEnabled ? `<div class="muted small">More stages may follow: adaptive rounds and confirmation runs are scheduled once earlier results are in.</div>` : "")
    : `<div class="muted small">No stage log (run made before live writing).</div>`;
}

/** Small inline CI bar: band, CI whisker, point. */
function miniCI(metric, est, band, color) {
  if (!est || !isFinite_(est.value)) return "–";
  const W = 92, H = 14;
  const lo = 0, hi = 1;
  const x = scale(lo, hi, 2, W - 2);
  const cl = (v) => Math.max(2, Math.min(W - 2, x(v)));
  const b = band ? `<rect class="band" x="${cl(band.min ?? lo)}" y="1" width="${cl(band.max ?? hi) - cl(band.min ?? lo)}" height="${H - 2}" rx="2"/>` : "";
  return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true">${b}
    <line class="axis" x1="${x(0.5)}" x2="${x(0.5)}" y1="2" y2="${H - 2}" stroke-dasharray="2 2"/>
    <line x1="${cl(est.ci[0])}" x2="${cl(est.ci[1])}" y1="${H / 2}" y2="${H / 2}" stroke="${color}" stroke-width="2" stroke-linecap="round"/>
    <circle cx="${cl(est.value)}" cy="${H / 2}" r="3.5" fill="${color}" stroke="var(--surface-1)" stroke-width="1.5"/></svg>`;
}

function chip(check) {
  const ico = check.status === "flag" ? "▲" : "●";
  const why = check.status === "flag" ? "flag: outside the brief band, significant after Holm correction" : "watch: point estimate outside the band, evidence not significant";
  return `<span class="chip ${check.status}" data-tip="${esc(`<b>${check.flag}</b> (${check.side})<br>${why}<br>band edge ${fmt(check.metric, check.edge)}${isFinite_(check.pAdj) ? `, p<sub>adj</sub> ${check.pAdj.toFixed(3)}` : ""}`)}"><span class="ico">${ico}</span>${esc(check.flag)}</span>`;
}

/** Metrics with a finite estimate in some self-play condition (families differ: no drama without two sides, no luck without chance). */
function metricsWithData(r) {
  const out = new Set();
  for (const v of r.variants) for (const c of v.conditions) for (const [id, e] of Object.entries(c.estimates)) if (isFinite_(e?.value)) out.add(id);
  return out;
}

function renderTable(s) {
  const r = s.report, brief = r.brief.metrics;
  $("legendTop").innerHTML = legendHtml(r.agents);
  const have = metricsWithData(r);
  // Seat balance: first-player share in two-sided games, else the first seat's mean result.
  const seat = have.has("firstPlayerShare") || !have.has("firstSeatResult") ? "firstPlayerShare" : "firstSeatResult";
  const cols = ["drawRate", "lengthMedian", "branchingMean", "decisionDensity", "leadChanges", "mopUpFraction", "luckyWinRate"]
    .filter((m) => METRIC[m] && (have.has(m) || ["drawRate", "lengthMedian", "branchingMean"].includes(m)));
  let html = `<thead><tr><th>Variant</th><th>Strength</th><th class="num">Games</th><th>${seat === "firstPlayerShare" ? "1st-player share" : "1st seat's result"} [95% CI]</th><th></th>` +
    cols.map((c) => `<th class="num" title="${esc(METRIC[c]?.description ?? "")}">${esc(METRIC[c]?.label ?? c)}</th>`).join("") +
    `<th class="num" title="${esc(METRIC.skill?.description ?? "")}">skill</th><th>Flags</th></tr></thead><tbody>`;
  r.variants.forEach((v, vi) => {
    const skill = v.conditions.find((c) => c.kind === "skill");
    const self = v.conditions.filter((c) => c.kind === "self");
    self.forEach((c, ci) => {
      const e = c.estimates, fs = e[seat];
      const checks = [...c.checks, ...(ci === 0 && skill ? skill.checks : [])].filter((k) => k.status !== "in");
      if (!c.games) {
        html += `<tr data-v="${vi}" class="${vi === state.selected ? "sel" : ""} ${ci === 0 ? "group-start" : ""}">` +
          `<td title="${esc(v.variant)}">${ci === 0 ? esc(shortName(v.variant)) + (v.isBaseline ? ' <span class="muted small">baseline</span>' : "") : ""}</td>` +
          `<td><span class="agent"><span class="sw" style="background:${agentColor(c.key)}"></span>${esc(c.key)}</span></td>` +
          `<td class="num">0</td><td colspan="${4 + cols.length}" class="muted">waiting for games…</td></tr>`;
        return;
      }
      html += `<tr data-v="${vi}" class="${vi === state.selected ? "sel" : ""} ${ci === 0 ? "group-start" : ""}">` +
        `<td title="${esc(v.variant)}">${ci === 0 ? esc(shortName(v.variant)) + (v.isBaseline ? ' <span class="muted small">baseline</span>' : "") : ""}</td>` +
        `<td><span class="agent"><span class="sw" style="background:${agentColor(c.key)}"></span>${esc(c.key)}</span></td>` +
        `<td class="num">${c.games.toLocaleString()}</td>` +
        `<td>${miniCI(seat, fs, brief[seat], agentColor(c.key))}</td>` +
        `<td class="num">${pct(fs.value)} <span class="muted">[${pct(fs.ci[0])}–${pct(fs.ci[1])}]</span></td>` +
        cols.map((m) => {
          const tipAttr = m === "drawRate" && c.reasons ? ` data-tip="${esc(`<b>How ${esc(c.key)} games ended</b><br>` +
            Object.entries(c.reasons).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${esc(k)}: ${n} (${pct(n / c.games)})`).join("<br>"))}"` : "";
          return `<td class="num"${tipAttr}>${fmt(m, e[m]?.value, m === "leadChanges" ? 2 : undefined)}${tipAttr ? ` <span class="muted">ⓘ</span>` : ""}</td>`;
        }).join("") +
        `<td class="num">${ci === 0 && skill ? pct(skill.estimates.skill.value) : ""}</td>` +
        `<td><div class="chips">${checks.map(chip).join("")}</div></td></tr>`;
    });
  });
  $("variantTable").innerHTML = html + "</tbody>";
  $("variantTable").querySelectorAll("tbody tr").forEach((tr) => tr.addEventListener("click", () => {
    state.selected = Number(tr.dataset.v);
    render();
  }));
  const anyFlag = r.variants.some((v) => v.conditions.some((c) => c.checks.some((k) => k.status !== "in")));
  $("tableNote").textContent = anyFlag ? "▲ flag = outside the design brief band and significant after Holm correction (still needs confirmation); ● watch = outside the band, not significant." : "";
}

const FOREST_METRICS = ["firstPlayerShare", "firstSeatResult", "lastSeatResult", "drawRate", "lengthMedian", "lengthMean", "branchingMean", "decisionDensity",
  "leadChanges", "comebackRate", "mopUpFraction", "earlyLeaderWins", "luckyWinRate", "skill"];

function renderForest(s) {
  const r = s.report;
  const have = metricsWithData(r);
  const shown = FOREST_METRICS.filter((m) => METRIC[m] && have.has(m));
  if (!shown.includes(state.metric) && shown.length) state.metric = shown[0];
  $("metricPicker").innerHTML = shown.map((m) =>
    `<button role="tab" aria-selected="${m === state.metric}" data-m="${m}" title="${esc(METRIC[m].description)}">${esc(METRIC[m].label)}</button>`).join("");
  $("metricPicker").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => { state.metric = b.dataset.m; render(); }));
  const metric = state.metric, def = METRIC[metric];
  const band = r.brief.metrics[metric];
  $("forestNote").textContent = def.description + (band ? ` Shaded: brief band (${band.min !== undefined ? fmt(metric, band.min) : "…"} to ${band.max !== undefined ? fmt(metric, band.max) : "…"}).` : "") +
    " Dashed: the baseline variant's value.";

  // Rows: per variant, one mark per condition that has this metric.
  const rows = r.variants.map((v, vi) => ({
    v, vi,
    marks: v.conditions.filter((c) => c.estimates[metric]).map((c) => ({ c, e: c.estimates[metric] })),
  }));
  const all = rows.flatMap((row) => row.marks.flatMap((m) => [m.e.ci[0], m.e.ci[1], m.e.value]));
  if (!all.some(isFinite_)) { $("forest").innerHTML = empty("No data for this metric yet."); return; }
  if (band) { if (band.min !== undefined) all.push(band.min); if (band.max !== undefined) all.push(band.max); }
  let [d0, d1] = domainOf(all);
  if (def.format === "pct") { d0 = Math.max(0, d0); d1 = Math.min(1, d1); }
  const W = 1200, L = 330, R = 40, T = 26, rowH = 30, B = 28;
  const H = T + rows.length * rowH + B;
  const x = scale(d0, d1, L, W - R);
  const cx = (v) => Math.max(L, Math.min(W - R, x(v)));
  const ticks = niceTicks(d0, d1, 8);
  let g = ticks.map((t) => `<line class="grid" x1="${x(t)}" x2="${x(t)}" y1="${T - 6}" y2="${H - B}"/><text x="${x(t)}" y="${H - B + 16}" text-anchor="middle">${esc(fmt(metric, t))}</text>`).join("");
  if (band) g += `<rect class="band" x="${cx(band.min ?? d0)}" y="${T - 6}" width="${cx(band.max ?? d1) - cx(band.min ?? d0)}" height="${H - B - T + 6}"/>`;
  // Baseline reference per condition.
  const base = rows.find((row) => row.v.isBaseline);
  if (base) for (const m of base.marks) {
    if (!isFinite_(m.e.value)) continue;
    const col = m.c.kind === "self" ? agentColor(m.c.key) : "var(--text-secondary)";
    g += `<line x1="${x(m.e.value)}" x2="${x(m.e.value)}" y1="${T - 6}" y2="${H - B}" stroke="${col}" stroke-width="1" stroke-dasharray="4 3" opacity="0.8"/>`;
  }
  rows.forEach((row, i) => {
    const y0 = T + i * rowH;
    if (row.vi === state.selected) g += `<rect class="rowsel" x="0" y="${y0}" width="${W}" height="${rowH}" rx="4"/>`;
    g += `<text class="ink" x="${L - 12}" y="${y0 + rowH / 2 + 4}" text-anchor="end">${esc(shortName(row.v.variant, 52))}${row.v.isBaseline ? " *" : ""}</text>`;
    const k = row.marks.length;
    row.marks.forEach((m, j) => {
      if (!isFinite_(m.e.value)) return;
      const y = y0 + rowH / 2 + (k > 1 ? (j - (k - 1) / 2) * 8 : 0);
      const col = m.c.kind === "self" ? agentColor(m.c.key) : "var(--text-primary)";
      const chk = m.c.checks.find((q) => q.metric === metric);
      const diff = m.c.diffs.find((d) => d.metric === metric);
      const tipHtml = `<b>${esc(row.v.variant)}</b><br>${esc(m.c.key)}: ${fmt(metric, m.e.value, 1)} [${fmt(metric, m.e.ci[0], 1)}–${fmt(metric, m.e.ci[1], 1)}], n = ${m.e.n}` +
        (chk ? `<br>brief: ${chk.status === "in" ? "in band" : `${chk.status} (${chk.side})`}` : "") +
        (diff ? `<br>vs baseline: ${diff.diff >= 0 ? "+" : ""}${fmt(metric, diff.diff, 1)}${diff.significant ? " (significant)" : " (n.s.)"}` : "");
      g += `<g data-tip="${esc(tipHtml)}"><rect class="hit" x="${cx(m.e.ci[0]) - 6}" y="${y - 6}" width="${cx(m.e.ci[1]) - cx(m.e.ci[0]) + 12}" height="12"/>` +
        `<line x1="${cx(m.e.ci[0])}" x2="${cx(m.e.ci[1])}" y1="${y}" y2="${y}" stroke="${col}" stroke-width="2" stroke-linecap="round"/>` +
        `<circle cx="${cx(m.e.value)}" cy="${y}" r="4.5" fill="${col}" stroke="var(--surface-1)" stroke-width="2"/>` +
        (chk && chk.status === "flag" ? `<text x="${cx(m.e.ci[1]) + 8}" y="${y + 4}" style="fill:var(--critical)">▲</text>` : "") + `</g>`;
    });
    g += `<rect class="hit" data-row="${row.vi}" x="0" y="${y0}" width="${L}" height="${rowH}" style="cursor:pointer"/>`;
  });
  g += `<line class="axis" x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}"/>`;
  $("forest").innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(def.label)} by variant with 95% confidence intervals">${g}</svg>`;
  $("forest").querySelectorAll("[data-row]").forEach((el) => el.addEventListener("click", () => { state.selected = Number(el.dataset.row); render(); }));
}

function renderSelected(s) {
  const v = s.report.variants[state.selected];
  $("selTitle").innerHTML = `Selected: ${esc(v.variant)}${v.isBaseline ? ' <span class="muted small">baseline</span>' : ""}`;
  $("legendSel").innerHTML = legendHtml(s.report.agents);
  renderConvergence(s, v);
  renderCalibration(s, v);
  renderLengths(s, v);
  renderLadder(s, v);
}

/** Crosshair: an overlay that reports the plot-x under the mouse to `onMove`. */
function crosshair(container, svgW, plotL, plotR, onMove) {
  const svg = container.querySelector("svg");
  const overlay = svg.querySelector(".cross-overlay");
  const rule = svg.querySelector(".cross-rule");
  if (!overlay) return;
  overlay.addEventListener("mousemove", (e) => {
    const box = svg.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * svgW;
    const res = onMove(Math.max(plotL, Math.min(plotR, px)));
    if (!res) return;
    rule.setAttribute("x1", res.x); rule.setAttribute("x2", res.x); rule.style.display = "";
    showTip(res.html, e.clientX, e.clientY);
  });
  overlay.addEventListener("mouseleave", () => { rule.style.display = "none"; hideTip(); });
}

function renderConvergence(s, v) {
  const agents = s.report.agents;
  const ser = agents.map((a) => ({ a, pts: (s.series[`${state.selected}|${a}`] ?? []).filter((p) => isFinite_(p.share)) }));
  if (!ser.some((x) => x.pts.length)) { $("convergence").innerHTML = empty("No self-play games for this variant yet."); return; }
  const W = 640, H = 280, L = 48, R = 16, T = 12, B = 34;
  const maxN = Math.max(...ser.flatMap((x) => x.pts.map((p) => p.n)));
  const band = s.report.brief.metrics.firstPlayerShare;
  let [y0, y1] = domainOf([0.5, ...ser.flatMap((x) => x.pts.filter((p) => p.n >= Math.min(20, maxN)).flatMap((p) => [p.lo, p.hi])), band?.min, band?.max].filter(isFinite_), 0.08);
  y0 = Math.max(0, y0); y1 = Math.min(1, y1);
  const x = scale(0, maxN, L, W - R), y = scale(y0, y1, H - B, T);
  const cy = (v) => Math.max(T, Math.min(H - B, y(v)));
  let g = niceTicks(y0, y1, 5).map((t) => `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}"/><text x="${L - 6}" y="${y(t) + 4}" text-anchor="end">${pct(t)}</text>`).join("");
  g += niceTicks(0, maxN, 6).map((t) => `<text x="${x(t)}" y="${H - B + 16}" text-anchor="middle">${t.toLocaleString()}</text>`).join("");
  g += `<text x="${(L + W - R) / 2}" y="${H - 4}" text-anchor="middle">self-play games</text>`;
  if (band) g += `<rect class="band" x="${L}" y="${cy(band.max ?? y1)}" width="${W - R - L}" height="${cy(band.min ?? y0) - cy(band.max ?? y1)}"/>`;
  g += `<line class="ref" x1="${L}" x2="${W - R}" y1="${y(0.5)}" y2="${y(0.5)}"/>`;
  for (const { a, pts } of ser) {
    if (!pts.length) continue;
    const col = agentColor(a);
    const area = pts.map((p) => `${x(p.n)},${cy(p.hi)}`).join(" ") + " " + [...pts].reverse().map((p) => `${x(p.n)},${cy(p.lo)}`).join(" ");
    g += `<polygon points="${area}" fill="${col}" opacity="0.12"/>`;
    g += `<polyline points="${pts.map((p) => `${x(p.n)},${cy(p.share)}`).join(" ")}" fill="none" stroke="${col}" stroke-width="2" stroke-linejoin="round"/>`;
  }
  g += `<line class="axis" x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}"/>`;
  g += `<line class="cross-rule axis" y1="${T}" y2="${H - B}" style="display:none"/><rect class="cross-overlay hit" data-cross x="${L}" y="${T}" width="${W - R - L}" height="${H - B - T}"/>`;
  $("convergence").innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="First-player share with 95% CI as games accumulate">${g}</svg>`;
  crosshair($("convergence"), W, L, W - R, (px) => {
    const n = (px - L) / (W - R - L) * maxN;
    const rows = ser.map(({ a, pts }) => {
      if (!pts.length) return null;
      const p = pts.reduce((best, q) => (Math.abs(q.n - n) < Math.abs(best.n - n) ? q : best), pts[0]);
      return { a, p };
    }).filter(Boolean);
    if (!rows.length) return null;
    return {
      x: x(rows[0].p.n),
      html: rows.map(({ a, p }) => `<div class="row"><span class="sw" style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${agentColor(a)}"></span><b>${esc(a)}</b> after ${p.n.toLocaleString()} games: ${pct(p.share, 1)} [${pct(p.lo, 1)}–${pct(p.hi, 1)}], draws ${pct(p.draw)}</div>`).join(""),
    };
  });
}

function renderCalibration(s, v) {
  const conds = v.conditions.filter((c) => c.kind === "self" && c.calibration && c.calibration.bins.length);
  if (!conds.length) { $("calibration").innerHTML = empty("Not enough games to calibrate yet."); return; }
  const W = 640, H = 280, L = 48, R = 140, T = 12, B = 34;
  const x = scale(0, 1, L, W - R), y = scale(0, 1, H - B, T);
  let g = [0, 0.25, 0.5, 0.75, 1].map((t) => `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}"/><text x="${L - 6}" y="${y(t) + 4}" text-anchor="end">${pct(t)}</text><text x="${x(t)}" y="${H - B + 16}" text-anchor="middle">${pct(t)}</text>`).join("");
  g += `<text x="${(L + W - R) / 2}" y="${H - 4}" text-anchor="middle">predicted</text>`;
  g += `<line class="ref" x1="${x(0)}" y1="${y(0)}" x2="${x(1)}" y2="${y(1)}"/>`;
  const maxN = Math.max(...conds.flatMap((c) => c.calibration.bins.map((b) => b.n)));
  conds.forEach((c, i) => {
    const col = agentColor(c.key), cal = c.calibration;
    g += `<polyline points="${cal.bins.map((b) => `${x(b.predicted)},${y(b.observed)}`).join(" ")}" fill="none" stroke="${col}" stroke-width="2" opacity="0.6"/>`;
    for (const b of cal.bins) {
      const r = 4 + 4 * Math.sqrt(b.n / maxN);
      g += `<circle cx="${x(b.predicted)}" cy="${y(b.observed)}" r="${r}" fill="${col}" stroke="var(--surface-1)" stroke-width="2" data-tip="${esc(`<b>${c.key}</b>: predicted ${pct(b.predicted, 1)}, observed ${pct(b.observed, 1)}<br>${b.n.toLocaleString()} positions`)}"/>`;
    }
    g += `<text x="${W - R + 12}" y="${T + 14 + i * 34}" class="ink">${esc(c.key)}</text><text x="${W - R + 12}" y="${T + 28 + i * 34}">Brier ${cal.brier.toFixed(3)} (vs ${cal.brierBase.toFixed(3)})</text>`;
  });
  g += `<line class="axis" x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}"/>`;
  $("calibration").innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Calibration reliability diagram">${g}</svg>`;
}

function renderLengths(s, v) {
  const agents = s.report.agents;
  const ser = agents.map((a) => ({ a, h: s.hist.counts[`${state.selected}|${a}`] })).filter((x) => x.h);
  if (!ser.length) { $("lengths").innerHTML = empty("No games yet."); return; }
  const bw = s.hist.binWidth;
  const nb = Math.max(...ser.map((x) => x.h.length));
  const shares = ser.map(({ a, h }) => { const tot = h.reduce((p, q) => p + q, 0) || 1; return { a, sh: h.map((c) => c / tot), tot }; });
  const W = 640, H = 280, L = 48, R = 16, T = 12, B = 34;
  const maxS = Math.max(...shares.flatMap((x) => x.sh));
  const x = scale(0, nb * bw, L, W - R), y = scale(0, maxS * 1.08, H - B, T);
  let g = niceTicks(0, maxS * 1.08, 4).map((t) => `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}"/><text x="${L - 6}" y="${y(t) + 4}" text-anchor="end">${pct(t)}</text>`).join("");
  g += niceTicks(0, nb * bw, 8).map((t) => `<text x="${x(t)}" y="${H - B + 16}" text-anchor="middle">${t}</text>`).join("");
  g += `<text x="${(L + W - R) / 2}" y="${H - 4}" text-anchor="middle">game length (plies)</text>`;
  for (const { a, sh } of shares) {
    let d = `M${x(0)},${y(0)}`;
    sh.forEach((v_, i) => { d += ` L${x(i * bw)},${y(v_)} L${x((i + 1) * bw)},${y(v_)}`; });
    d += ` L${x(sh.length * bw)},${y(0)}`;
    g += `<path d="${d}" fill="none" stroke="${agentColor(a)}" stroke-width="2" stroke-linejoin="round"/>`;
  }
  // Median markers from the report.
  for (const c of v.conditions.filter((c) => c.kind === "self")) {
    const m = c.estimates.lengthMedian?.value;
    if (isFinite_(m)) g += `<line x1="${x(m)}" x2="${x(m)}" y1="${T}" y2="${H - B}" stroke="${agentColor(c.key)}" stroke-width="1" stroke-dasharray="4 3"/>`;
  }
  g += `<line class="axis" x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}"/>`;
  g += `<line class="cross-rule axis" y1="${T}" y2="${H - B}" style="display:none"/><rect class="cross-overlay hit" data-cross x="${L}" y="${T}" width="${W - R - L}" height="${H - B - T}"/>`;
  $("lengths").innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Game length distribution; dashed lines are medians">${g}</svg>`;
  crosshair($("lengths"), W, L, W - R, (px) => {
    const i = Math.min(nb - 1, Math.max(0, Math.floor(((px - L) / (W - R - L)) * nb)));
    return {
      x: x((i + 0.5) * bw),
      html: `<b>${i * bw}–${(i + 1) * bw - 1} plies</b>` + shares.map(({ a, sh, tot }) =>
        `<div class="row"><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${agentColor(a)}"></span>${esc(a)}: ${pct(sh[i] ?? 0, 1)} of ${tot} games</div>`).join("") +
        `<div class="muted">dashed = median</div>`,
    };
  });
}

function renderLadder(s, v) {
  const L_ = v.ladder;
  if (!L_) {
    $("ladder").innerHTML = empty(s.run.ladderAgents ? "Ladder games not played yet (they run after self-play)." : "This experiment has no ladder. Add \"ladder\": {\"agents\": [...], \"games\": N} or run npm run ladder.");
    return;
  }
  const W = 640, Lm = 90, R = 30, T = 16, rowH = 40, B = 34;
  const H = T + L_.elo.length * rowH + B;
  const vals = L_.elo.flatMap((e) => [e.elo, e.ci[0], e.ci[1]]);
  const [d0, d1] = domainOf([0, ...vals]);
  const x = scale(d0, d1, Lm, W - R);
  let g = niceTicks(d0, d1, 6).map((t) => `<line class="grid" x1="${x(t)}" x2="${x(t)}" y1="${T}" y2="${H - B}"/><text x="${x(t)}" y="${H - B + 16}" text-anchor="middle">${t}</text>`).join("");
  g += `<text x="${(Lm + W - R) / 2}" y="${H - 4}" text-anchor="middle">Elo (weakest rung = 0)</text>`;
  L_.elo.forEach((e, i) => {
    const y = T + i * rowH + rowH / 2;
    const step = i > 0 ? L_.steps[i - 1] : null;
    const tipHtml = `<b>${esc(e.agent)}</b>: ${i === 0 ? "anchor (0)" : (e.lowerBound ? "≥ " : "") + e.elo.toFixed(0)}` +
      (i > 0 && !e.lowerBound ? ` [${e.ci[0].toFixed(0)}–${e.ci[1].toFixed(0)}]` : "") +
      (step ? `<br>vs ${esc(step.lower)}: ${pct(step.score)} [${pct(step.ci[0])}–${pct(step.ci[1])}] over ${step.games} games${step.distinct ? "" : " (not distinguishable)"}` : "") +
      (e.lowerBound ? "<br>a rung below never took a point: only a lower bound" : "");
    g += `<text class="ink" x="${Lm - 10}" y="${y + 4}" text-anchor="end">${esc(e.agent)}</text>`;
    g += `<g data-tip="${esc(tipHtml)}"><rect class="hit" x="${Lm}" y="${y - rowH / 2}" width="${W - R - Lm}" height="${rowH}"/>`;
    if (i > 0 && !e.lowerBound) g += `<line x1="${x(e.ci[0])}" x2="${x(e.ci[1])}" y1="${y}" y2="${y}" stroke="var(--text-primary)" stroke-width="2" stroke-linecap="round"/>`;
    g += `<circle cx="${x(e.elo)}" cy="${y}" r="5" fill="${e.lowerBound ? "var(--surface-1)" : "var(--text-primary)"}" stroke="var(--text-primary)" stroke-width="2"/>`;
    if (e.lowerBound) g += `<text x="${x(e.elo) + 10}" y="${y + 4}">≥ ${e.elo.toFixed(0)}</text>`;
    if (step) g += `<text x="${W - R}" y="${y - 10}" text-anchor="end" style="${step.distinct ? "" : "fill:var(--critical)"}">${step.distinct ? "" : "▲ "}${pct(step.score)} vs ${esc(step.lower)}</text>`;
    g += `</g>`;
  });
  g += `<line class="axis" x1="${Lm}" x2="${W - R}" y1="${H - B}" y2="${H - B}"/>`;
  $("ladder").innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Agent ladder Elo ratings">${g}</svg>` +
    `<div class="muted small">Skill-chain depth <b class="ink">${L_.depth}/${L_.agents.length}</b> · Elo range ${L_.eloRange.toFixed(0)} · ${L_.monotonic ? "monotonic" : "▲ not monotonic"} · hollow = lower bound</div>`;
}

const STATUS = {
  confirmed: ["confirmed", "✓", "confirmed"],
  "not-confirmed": ["notconf", "✗", "not confirmed"],
  unconfirmed: ["watch", "…", "awaiting confirmation"],
};

function renderFindings(s) {
  const fs = s.report.findings;
  if (!fs.length) {
    $("findings").innerHTML = `<p class="muted">No flags or baseline differences have survived correction${s.run.status === "running" ? " yet" : ""}.</p>`;
    return;
  }
  const agents = s.report.agents;
  let html = "";
  s.report.variants.forEach((v) => {
    const mine = fs.filter((f) => f.variant === v.variant);
    if (!mine.length) return;
    const groups = new Map();
    for (const f of mine) {
      const k = `${f.kind}|${f.metric}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(f);
    }
    html += `<div class="find-group"><h3>${esc(v.variant)}</h3>`;
    for (const [k, g] of groups) {
      const [kind, metric] = k.split("|");
      const title = kind === "brief" ? g[0].label.replace(/ \((low|high)\)$/, "") + " (brief)" : `${METRIC[metric]?.label ?? metric} vs baseline`;
      const conds = g[0].byStrength ? agents : [...new Set(g.map((f) => f.condition))];
      const cells = conds.map((cond) => {
        const f = g.find((x) => x.condition === cond);
        const sw = agents.includes(cond) ? `<span class="sw" style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${agentColor(cond)}"></span>` : "";
        if (!f) {
          const b = g[0].byStrength?.[cond];
          if (!b) return "";
          return `<span class="find-cell muted">${sw}${esc(cond)} ${fmt(metric, b.value)}${kind === "baseline" ? ` vs ${fmt(metric, b.reference)}` : ""} · ${esc(b.status)}</span>`;
        }
        const [cls, ico, word] = STATUS[f.status];
        const what = f.kind === "brief" ? `${fmt(metric, f.sweep.value)} (band ${f.direction === "high" ? "≤" : "≥"} ${fmt(metric, f.sweep.reference)})`
          : `${fmt(metric, f.sweep.value)} vs ${fmt(metric, f.sweep.reference)} ${f.direction === "high" ? "↑" : "↓"}`;
        const c = f.confirmation;
        const tipHtml = `<b>${esc(f.label)}</b> at ${esc(cond)}<br>sweep: ${fmt(metric, f.sweep.value, 1)} vs ${fmt(metric, f.sweep.reference, 1)}, p<sub>adj</sub> ${f.sweep.pAdj.toFixed(4)}` +
          (c ? `<br>confirmation (${c.games} fresh games): ${fmt(metric, c.value, 1)} vs ${fmt(metric, c.reference, 1)}, p<sub>adj</sub> ${c.pAdj.toFixed(4)}` : "<br>no confirmation run yet") +
          (f.scope && f.scope !== "n/a" ? `<br>scope: ${esc(f.scope)}` : "");
        return `<span class="find-cell" data-tip="${esc(tipHtml)}">${sw}${esc(cond)} ${what} <span class="chip ${cls}"><span class="ico">${ico}</span>${word}</span></span>`;
      }).join("");
      html += `<div class="find-row"><span>${esc(title)}</span><div class="find-cells">${cells}</div></div>`;
    }
    html += `</div>`;
  });
  const count = (st) => fs.filter((f) => f.status === st).length;
  html += `<p class="muted small">${count("confirmed")} confirmed · ${count("not-confirmed")} not confirmed (likely false positives) · ${count("unconfirmed")} awaiting confirmation</p>`;
  $("findings").innerHTML = html;
}

function renderFeed(s) {
  const kindLabel = { self: "self-play", skill: "skill", ladder: "ladder", confirm: "confirm", "confirm-skill": "confirm skill" };
  const many = s.recent.some((g) => g.agents.length > 2);
  const result = (g) => g.winner === null ? "draw" : g.agents.length > 2 ? `P${g.winner + 1} wins` : g.winner === 0 ? "first player wins" : "second player wins";
  $("feed").innerHTML = `<thead><tr><th>Variant</th><th>Stage</th>${many ? "<th>Players</th>" : "<th>First player</th><th>Second player</th>"}<th>Result</th><th class="num">Plies</th><th>Ending</th><th class="num">Seed</th></tr></thead><tbody>` +
    s.recent.map((g) => `<tr class="${s.watch ? "pick" : ""}" data-i="${g.i}" title="${s.watch ? "Click to replay this game" : ""}"><td title="${esc(g.variant)}">${esc(shortName(g.variant, 40))}</td><td>${esc(kindLabel[g.kind] ?? g.kind)}</td>` +
      (many ? `<td>${esc(g.agents.join(" · "))}</td>` : `<td>${esc(g.agents[0])}</td><td>${esc(g.agents[1] ?? "")}</td>`) +
      `<td>${result(g)}</td>` +
      `<td class="num">${g.plies}</td><td>${esc(g.reason)}</td><td class="num">${g.seed}</td></tr>`).join("") + "</tbody>";
}

$("feed").addEventListener("click", (e) => {
  const tr = e.target.closest("tr[data-i]");
  if (tr && state.snap?.watch) gamesOpen(Number(tr.dataset.i));
});

// ---------------------------------------------------------------------------------------

loadRuns();
setInterval(loadRuns, 3000);
setInterval(() => { if (state.snap?.run.status === "running") renderHeader(state.snap); }, 1000);
