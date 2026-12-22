import { useState } from "react";
import type { ConditionReport, VariantReport } from "../../analysis/report.js";
import type { MetricInfo, Snapshot } from "../lib/api.js";
import { esc, fmtMetric, isNum, pct, shortName } from "../lib/format.js";
import { agentColor, domainOf, niceTicks, scale, svgX } from "../ui/chart.js";
import { Empty } from "../ui/common.js";
import { hideTip, showTip } from "../ui/Tip.js";

/** The Runs page's charts. All values come from the server's analysis snapshot. */

export type MetricMap = Record<string, MetricInfo>;

/** Metrics with a finite estimate in some condition (families differ: no drama without two sides, no luck without chance). */
export function metricsWithData(s: Snapshot): Set<string> {
  const out = new Set<string>();
  for (const v of s.report.variants) for (const c of v.conditions) for (const [id, e] of Object.entries(c.estimates)) if (isNum(e?.value)) out.add(id);
  return out;
}

export const FOREST_METRICS = ["firstPlayerShare", "firstSeatResult", "lastSeatResult", "drawRate", "lengthMedian", "lengthMean", "turnsMedian", "branchingMean", "decisionDensity",
  "leadChanges", "comebackRate", "mopUpFraction", "earlyLeaderWins", "luckyWinRate", "luckShare", "skill", "duplicateLuck"];

/** A vertical rule + tooltip that follows the mouse over a chart's plot area. */
function Crosshair({ L, R, T, B, W, H, onMove }: { L: number; R: number; T: number; B: number; W: number; H: number; onMove: (px: number) => { x: number; html: string } | null }) {
  const [x, setX] = useState<number | null>(null);
  return (
    <>
      {x !== null && <line className="axis" x1={x} x2={x} y1={T} y2={H - B} />}
      <rect className="hit" data-cross x={L} y={T} width={W - R - L} height={H - B - T}
        onMouseMove={(e) => {
          const res = onMove(Math.max(L, Math.min(W - R, svgX(e, W))));
          if (!res) return;
          setX(res.x);
          showTip(res.html, e.clientX, e.clientY);
        }}
        onMouseLeave={() => { setX(null); hideTip(); }} />
    </>
  );
}

/** A colour dot inside tooltip HTML. */
const swatch = (color: string) => `<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${color}"></span>`;

// ---------------------------------------------------------------------------------------
// Forest plot: one row per variant, one mark per condition (strength), with CI and brief band.

export function Forest({ s, metric, M, selected, onSelect }: { s: Snapshot; metric: string; M: MetricMap; selected: number; onSelect: (v: number) => void }) {
  const r = s.report, def = M[metric];
  const band = r.brief.metrics[metric];
  const rows = r.variants.map((v, vi) => ({ v, vi, marks: v.conditions.filter((c) => c.estimates[metric]).map((c) => ({ c, e: c.estimates[metric] })) }));
  const all: number[] = rows.flatMap((row) => row.marks.flatMap((m) => [m.e.ci[0], m.e.ci[1], m.e.value]));
  if (!all.some(isNum)) return <Empty>No data for this metric yet.</Empty>;
  if (band) { if (band.min !== undefined) all.push(band.min); if (band.max !== undefined) all.push(band.max); }
  let [d0, d1] = domainOf(all);
  if (def?.format === "pct") { d0 = Math.max(0, d0); d1 = Math.min(1, d1); }
  const W = 1200, L = 330, R = 40, T = 26, rowH = 30, B = 28;
  const H = T + rows.length * rowH + B;
  const x = scale(d0, d1, L, W - R);
  const cx = (v: number) => Math.max(L, Math.min(W - R, x(v)));
  const colorOf = (c: ConditionReport) => (c.kind === "self" ? agentColor(r.agents, c.key) : "var(--text-primary)");
  const base = rows.find((row) => row.v.isBaseline);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${def?.label ?? metric} by variant with 95% confidence intervals`}>
      {niceTicks(d0, d1, 8).map((t) => (
        <g key={t}><line className="grid" x1={x(t)} x2={x(t)} y1={T - 6} y2={H - B} /><text x={x(t)} y={H - B + 16} textAnchor="middle">{fmtMetric(def, t)}</text></g>
      ))}
      {band && <rect className="band" x={cx(band.min ?? d0)} y={T - 6} width={cx(band.max ?? d1) - cx(band.min ?? d0)} height={H - B - T + 6} />}
      {base?.marks.filter((m) => isNum(m.e.value)).map((m, k) => (
        <line key={`b${k}`} x1={x(m.e.value)} x2={x(m.e.value)} y1={T - 6} y2={H - B} stroke={m.c.kind === "self" ? colorOf(m.c) : "var(--text-secondary)"} strokeWidth={1} strokeDasharray="4 3" opacity={0.8} />
      ))}
      {rows.map((row, i) => {
        const y0 = T + i * rowH, k = row.marks.length;
        return (
          <g key={row.vi}>
            {row.vi === selected && <rect className="rowsel" x={0} y={y0} width={W} height={rowH} rx={4} />}
            <text className="ink" x={L - 12} y={y0 + rowH / 2 + 4} textAnchor="end">{shortName(row.v.variant, 52)}{row.v.isBaseline ? " *" : ""}</text>
            {row.marks.map((m, j) => {
              if (!isNum(m.e.value)) return null;
              const y = y0 + rowH / 2 + (k > 1 ? (j - (k - 1) / 2) * 8 : 0);
              const col = colorOf(m.c);
              const chk = m.c.checks.find((q) => q.metric === metric);
              const diff = m.c.diffs.find((d) => d.metric === metric);
              const tip = `<b>${esc(row.v.variant)}</b><br>${esc(m.c.key)}: ${fmtMetric(def, m.e.value, 1)} [${fmtMetric(def, m.e.ci[0], 1)}–${fmtMetric(def, m.e.ci[1], 1)}], n = ${m.e.n}` +
                (chk ? `<br>brief: ${chk.status === "in" ? "in band" : `${chk.status} (${chk.side})`}` : "") +
                (diff ? `<br>vs baseline: ${diff.diff >= 0 ? "+" : ""}${fmtMetric(def, diff.diff, 1)}${diff.significant ? " (significant)" : " (n.s.)"}` : "");
              return (
                <g key={j} data-tip={tip}>
                  <rect className="hit" x={cx(m.e.ci[0]) - 6} y={y - 6} width={cx(m.e.ci[1]) - cx(m.e.ci[0]) + 12} height={12} />
                  <line x1={cx(m.e.ci[0])} x2={cx(m.e.ci[1])} y1={y} y2={y} stroke={col} strokeWidth={2} strokeLinecap="round" />
                  <circle cx={cx(m.e.value)} cy={y} r={4.5} fill={col} stroke="var(--surface-1)" strokeWidth={2} />
                  {chk?.status === "flag" && <text x={cx(m.e.ci[1]) + 8} y={y + 4} style={{ fill: "var(--critical)" }}>▲</text>}
                </g>
              );
            })}
            <rect className="hit" x={0} y={y0} width={L} height={rowH} style={{ cursor: "pointer" }} onClick={() => onSelect(row.vi)} />
          </g>
        );
      })}
      <line className="axis" x1={L} x2={W - R} y1={H - B} y2={H - B} />
    </svg>
  );
}

// ---------------------------------------------------------------------------------------
// Heatmap: a metric over two axes (rows × columns); other axes are averaged out by picking
// one value each. Cell colour = distance from the brief band (or from the baseline).

export function Heatmap({ s, metric, M, agent, rowAxis, colAxis, fixed, onSelect }: {
  s: Snapshot; metric: string; M: MetricMap; agent: string; rowAxis: string; colAxis: string; fixed: Record<string, string>; onSelect: (v: number) => void;
}) {
  const axes = s.run.axes;
  const ra = axes.find((a) => a.name === rowAxis), ca = axes.find((a) => a.name === colAxis);
  if (!ra || !ca) return <Empty>Pick two axes.</Empty>;
  const def = M[metric];
  const band = s.report.brief.metrics[metric];
  const cellOf = (rv: string, cv: string) => {
    const vi = s.report.variants.findIndex((v) => v.labels[rowAxis] === rv && v.labels[colAxis] === cv &&
      Object.entries(fixed).every(([a, val]) => a === rowAxis || a === colAxis || v.labels[a] === val));
    if (vi < 0) return null;
    const v = s.report.variants[vi];
    const c = metric === "skill" ? v.conditions.find((x) => x.kind === "skill") : v.conditions.find((x) => x.kind === "self" && x.key === agent);
    return { vi, v, c, e: c?.estimates[metric] };
  };
  const cells = ra.values.flatMap((rv) => ca.values.map((cv) => cellOf(rv, cv)));
  const vals = cells.map((c) => c?.e?.value).filter(isNum);
  if (!vals.length) return <Empty>No data for this metric and strength yet.</Empty>;
  const [lo, hi] = [Math.min(...vals), Math.max(...vals)];
  /** 0 = inside the band (or at the low end without one), 1 = farthest outside. */
  const badness = (x: number) => {
    if (band) {
      const span = Math.max(hi - lo, 1e-9);
      if (band.min !== undefined && x < band.min) return Math.min(1, 0.25 + (band.min - x) / span);
      if (band.max !== undefined && x > band.max) return Math.min(1, 0.25 + (x - band.max) / span);
      return 0;
    }
    return hi > lo ? (x - lo) / (hi - lo) : 0;
  };
  const cw = 130, ch = 46, L = 170, T = 46;
  const W = L + ca.values.length * cw + 10, H = T + ra.values.length * ch + 10;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${def?.label ?? metric} by ${rowAxis} and ${colAxis}`} style={{ maxWidth: W * 1.1 }}>
      <text x={L} y={14} className="ink">{colAxis} →</text>
      <text x={8} y={T - 8} className="ink">{rowAxis} ↓</text>
      {ca.values.map((cv, j) => <text key={cv} x={L + j * cw + cw / 2} y={T - 8} textAnchor="middle">{shortName(cv, 18)}</text>)}
      {ra.values.map((rv, i) => (
        <g key={rv}>
          <text x={L - 10} y={T + i * ch + ch / 2 + 4} textAnchor="end">{shortName(rv, 22)}</text>
          {ca.values.map((cv, j) => {
            const c = cellOf(rv, cv);
            const x0 = L + j * cw, y0 = T + i * ch;
            const e = c?.e;
            if (!c || !e || !isNum(e.value)) return <rect key={cv} x={x0} y={y0} width={cw} height={ch} fill="var(--wash)" className="hm-cell" />;
            const b = badness(e.value);
            const fill = band ? (b === 0 ? "var(--band)" : `color-mix(in srgb, var(--critical) ${Math.round(15 + 55 * b)}%, transparent)`)
              : `color-mix(in srgb, var(--series-1) ${Math.round(10 + 60 * b)}%, transparent)`;
            const chk = c.c?.checks.find((q) => q.metric === metric);
            const diff = c.c?.diffs.find((d) => d.metric === metric);
            const tip = `<b>${esc(c.v.variant)}</b><br>${esc(c.c!.key)}: ${fmtMetric(def, e.value, 1)} [${fmtMetric(def, e.ci[0], 1)}–${fmtMetric(def, e.ci[1], 1)}], n = ${e.n}` +
              (chk ? `<br>brief: ${chk.status === "in" ? "in band" : `${chk.status} (${chk.side})`}` : "") +
              (diff ? `<br>vs baseline: ${diff.diff >= 0 ? "+" : ""}${fmtMetric(def, diff.diff, 1)}${diff.significant ? " (significant)" : " (n.s.)"}` : "") +
              "<br><i>click to select this variant</i>";
            return (
              <g key={cv} data-tip={tip} onClick={() => onSelect(c.vi)} style={{ cursor: "pointer" }}>
                <rect x={x0} y={y0} width={cw} height={ch} fill={fill} className="hm-cell" />
                {chk?.status === "flag" && <rect x={x0 + 2} y={y0 + 2} width={cw - 4} height={ch - 4} className="hm-flag" />}
                <text x={x0 + cw / 2} y={y0 + ch / 2 - 1} textAnchor="middle" className="ink hm-val">{fmtMetric(def, e.value, 1)}{c.v.isBaseline ? " *" : ""}</text>
                <text x={x0 + cw / 2} y={y0 + ch / 2 + 13} textAnchor="middle">[{fmtMetric(def, e.ci[0])}–{fmtMetric(def, e.ci[1])}]</text>
              </g>
            );
          })}
        </g>
      ))}
    </svg>
  );
}

// ---------------------------------------------------------------------------------------
// Selected-variant charts.

export function Convergence({ s, vi }: { s: Snapshot; vi: number }) {
  const agents = s.report.agents;
  const ser = agents.map((a) => ({ a, pts: (s.series[`${vi}|${a}`] ?? []).filter((p) => isNum(p.share)) }));
  if (!ser.some((x) => x.pts.length)) return <Empty>No self-play games for this variant yet (or no decisive two-sided games).</Empty>;
  const W = 640, H = 280, L = 48, R = 16, T = 12, B = 34;
  const maxN = Math.max(...ser.flatMap((x) => x.pts.map((p) => p.n)));
  const band = s.report.brief.metrics.firstPlayerShare;
  let [y0, y1] = domainOf([0.5, ...ser.flatMap((x) => x.pts.filter((p) => p.n >= Math.min(20, maxN)).flatMap((p) => [p.lo, p.hi])), band?.min, band?.max], 0.08);
  y0 = Math.max(0, y0); y1 = Math.min(1, y1);
  const x = scale(0, maxN, L, W - R), y = scale(y0, y1, H - B, T);
  const cy = (v: number) => Math.max(T, Math.min(H - B, y(v)));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="First-player share with 95% CI as games accumulate">
      {niceTicks(y0, y1, 5).map((t) => <g key={t}><line className="grid" x1={L} x2={W - R} y1={y(t)} y2={y(t)} /><text x={L - 6} y={y(t) + 4} textAnchor="end">{pct(t)}</text></g>)}
      {niceTicks(0, maxN, 6).map((t) => <text key={t} x={x(t)} y={H - B + 16} textAnchor="middle">{t.toLocaleString()}</text>)}
      <text x={(L + W - R) / 2} y={H - 4} textAnchor="middle">self-play games</text>
      {band && <rect className="band" x={L} y={cy(band.max ?? y1)} width={W - R - L} height={cy(band.min ?? y0) - cy(band.max ?? y1)} />}
      <line className="ref" x1={L} x2={W - R} y1={y(0.5)} y2={y(0.5)} />
      {ser.filter((q) => q.pts.length).map(({ a, pts }) => {
        const col = agentColor(agents, a);
        const area = pts.map((p) => `${x(p.n)},${cy(p.hi)}`).join(" ") + " " + [...pts].reverse().map((p) => `${x(p.n)},${cy(p.lo)}`).join(" ");
        return (
          <g key={a}>
            <polygon points={area} fill={col} opacity={0.12} />
            <polyline points={pts.map((p) => `${x(p.n)},${cy(p.share)}`).join(" ")} fill="none" stroke={col} strokeWidth={2} strokeLinejoin="round" />
          </g>
        );
      })}
      <line className="axis" x1={L} x2={W - R} y1={H - B} y2={H - B} />
      <Crosshair L={L} R={R} T={T} B={B} W={W} H={H} onMove={(px) => {
        const n = ((px - L) / (W - R - L)) * maxN;
        const rows = ser.filter((q) => q.pts.length).map(({ a, pts }) => ({ a, p: pts.reduce((best, q) => (Math.abs(q.n - n) < Math.abs(best.n - n) ? q : best), pts[0]) }));
        if (!rows.length) return null;
        return {
          x: x(rows[0].p.n),
          html: rows.map(({ a, p }) => `<div class="row">${swatch(agentColor(agents, a))}<b>${esc(a)}</b> after ${p.n.toLocaleString()} games: ${pct(p.share, 1)} [${pct(p.lo, 1)}–${pct(p.hi, 1)}], draws ${pct(p.draw)}</div>`).join(""),
        };
      }} />
    </svg>
  );
}

export function CalibrationChart({ s, v }: { s: Snapshot; v: VariantReport }) {
  const conds = v.conditions.filter((c) => c.kind === "self" && c.calibration && c.calibration.bins.length);
  if (!conds.length) return <Empty>Not enough games to calibrate yet (or not a two-sided game).</Empty>;
  const W = 640, H = 280, L = 48, R = 140, T = 12, B = 34;
  const x = scale(0, 1, L, W - R), y = scale(0, 1, H - B, T);
  const maxN = Math.max(...conds.flatMap((c) => c.calibration!.bins.map((b) => b.n)));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Calibration reliability diagram">
      {[0, 0.25, 0.5, 0.75, 1].map((t) => (
        <g key={t}><line className="grid" x1={L} x2={W - R} y1={y(t)} y2={y(t)} /><text x={L - 6} y={y(t) + 4} textAnchor="end">{pct(t)}</text><text x={x(t)} y={H - B + 16} textAnchor="middle">{pct(t)}</text></g>
      ))}
      <text x={(L + W - R) / 2} y={H - 4} textAnchor="middle">predicted</text>
      <line className="ref" x1={x(0)} y1={y(0)} x2={x(1)} y2={y(1)} />
      {conds.map((c, i) => {
        const col = agentColor(s.report.agents, c.key), cal = c.calibration!;
        return (
          <g key={c.key}>
            <polyline points={cal.bins.map((b) => `${x(b.predicted)},${y(b.observed)}`).join(" ")} fill="none" stroke={col} strokeWidth={2} opacity={0.6} />
            {cal.bins.map((b, k) => (
              <circle key={k} cx={x(b.predicted)} cy={y(b.observed)} r={4 + 4 * Math.sqrt(b.n / maxN)} fill={col} stroke="var(--surface-1)" strokeWidth={2}
                data-tip={`<b>${esc(c.key)}</b>: predicted ${pct(b.predicted, 1)}, observed ${pct(b.observed, 1)}<br>${b.n.toLocaleString()} positions`} />
            ))}
            <text x={W - R + 12} y={T + 14 + i * 34} className="ink">{c.key}</text>
            <text x={W - R + 12} y={T + 28 + i * 34}>Brier {cal.brier.toFixed(3)} (vs {cal.brierBase.toFixed(3)})</text>
          </g>
        );
      })}
      <line className="axis" x1={L} x2={W - R} y1={H - B} y2={H - B} />
    </svg>
  );
}

export function Lengths({ s, v, vi }: { s: Snapshot; v: VariantReport; vi: number }) {
  const agents = s.report.agents;
  const ser = agents.map((a) => ({ a, h: s.hist.counts[`${vi}|${a}`] })).filter((q): q is { a: string; h: number[] } => !!q.h);
  if (!ser.length) return <Empty>No games yet.</Empty>;
  const bw = s.hist.binWidth;
  const nb = Math.max(...ser.map((q) => q.h.length));
  const shares = ser.map(({ a, h }) => { const tot = h.reduce((p, q) => p + q, 0) || 1; return { a, sh: h.map((c) => c / tot), tot }; });
  const W = 640, H = 280, L = 48, R = 16, T = 12, B = 34;
  const maxS = Math.max(...shares.flatMap((q) => q.sh));
  const x = scale(0, nb * bw, L, W - R), y = scale(0, maxS * 1.08, H - B, T);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Game length distribution; dashed lines are medians">
      {niceTicks(0, maxS * 1.08, 4).map((t) => <g key={t}><line className="grid" x1={L} x2={W - R} y1={y(t)} y2={y(t)} /><text x={L - 6} y={y(t) + 4} textAnchor="end">{pct(t)}</text></g>)}
      {niceTicks(0, nb * bw, 8).map((t) => <text key={t} x={x(t)} y={H - B + 16} textAnchor="middle">{t}</text>)}
      <text x={(L + W - R) / 2} y={H - 4} textAnchor="middle">game length (plies)</text>
      {shares.map(({ a, sh }) => {
        let d = `M${x(0)},${y(0)}`;
        sh.forEach((q, i) => { d += ` L${x(i * bw)},${y(q)} L${x((i + 1) * bw)},${y(q)}`; });
        d += ` L${x(sh.length * bw)},${y(0)}`;
        return <path key={a} d={d} fill="none" stroke={agentColor(agents, a)} strokeWidth={2} strokeLinejoin="round" />;
      })}
      {v.conditions.filter((c) => c.kind === "self" && isNum(c.estimates.lengthMedian?.value)).map((c) => (
        <line key={c.key} x1={x(c.estimates.lengthMedian.value)} x2={x(c.estimates.lengthMedian.value)} y1={T} y2={H - B} stroke={agentColor(agents, c.key)} strokeWidth={1} strokeDasharray="4 3" />
      ))}
      <line className="axis" x1={L} x2={W - R} y1={H - B} y2={H - B} />
      <Crosshair L={L} R={R} T={T} B={B} W={W} H={H} onMove={(px) => {
        const i = Math.min(nb - 1, Math.max(0, Math.floor(((px - L) / (W - R - L)) * nb)));
        return {
          x: x((i + 0.5) * bw),
          html: `<b>${i * bw}–${(i + 1) * bw - 1} plies</b>` + shares.map(({ a, sh, tot }) =>
            `<div class="row">${swatch(agentColor(agents, a))}${esc(a)}: ${pct(sh[i] ?? 0, 1)} of ${tot} games</div>`).join("") + `<div class="muted">dashed = median</div>`,
        };
      }} />
    </svg>
  );
}

export function LadderChart({ s, v }: { s: Snapshot; v: VariantReport }) {
  const L_ = v.ladder;
  if (!L_) {
    return <Empty>{s.run.ladderAgents ? "Ladder games not played yet (they run after self-play)." : "This experiment has no ladder. Add one in the experiment (agents weakest first, games per pair)."}</Empty>;
  }
  const W = 640, Lm = 90, R = 30, T = 16, rowH = 40, B = 34;
  const H = T + L_.elo.length * rowH + B;
  const [d0, d1] = domainOf([0, ...L_.elo.flatMap((e) => [e.elo, e.ci[0], e.ci[1]])]);
  const x = scale(d0, d1, Lm, W - R);
  return (
    <>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Agent ladder Elo ratings">
        {niceTicks(d0, d1, 6).map((t) => <g key={t}><line className="grid" x1={x(t)} x2={x(t)} y1={T} y2={H - B} /><text x={x(t)} y={H - B + 16} textAnchor="middle">{t}</text></g>)}
        <text x={(Lm + W - R) / 2} y={H - 4} textAnchor="middle">Elo (weakest rung = 0)</text>
        {L_.elo.map((e, i) => {
          const y = T + i * rowH + rowH / 2;
          const step = i > 0 ? L_.steps[i - 1] : null;
          const tip = `<b>${esc(e.agent)}</b>: ${i === 0 ? "anchor (0)" : (e.lowerBound ? "≥ " : "") + e.elo.toFixed(0)}` +
            (i > 0 && !e.lowerBound ? ` [${e.ci[0].toFixed(0)}–${e.ci[1].toFixed(0)}]` : "") +
            (step ? `<br>vs ${esc(step.lower)}: ${pct(step.score)} [${pct(step.ci[0])}–${pct(step.ci[1])}] over ${step.games} games${step.distinct ? "" : " (not distinguishable)"}` : "") +
            (e.lowerBound ? "<br>a rung below never took a point: only a lower bound" : "");
          return (
            <g key={e.agent}>
              <text className="ink" x={Lm - 10} y={y + 4} textAnchor="end">{e.agent}</text>
              <g data-tip={tip}>
                <rect className="hit" x={Lm} y={y - rowH / 2} width={W - R - Lm} height={rowH} />
                {i > 0 && !e.lowerBound && <line x1={x(e.ci[0])} x2={x(e.ci[1])} y1={y} y2={y} stroke="var(--text-primary)" strokeWidth={2} strokeLinecap="round" />}
                <circle cx={x(e.elo)} cy={y} r={5} fill={e.lowerBound ? "var(--surface-1)" : "var(--text-primary)"} stroke="var(--text-primary)" strokeWidth={2} />
                {e.lowerBound && <text x={x(e.elo) + 10} y={y + 4}>≥ {e.elo.toFixed(0)}</text>}
                {step && <text x={W - R} y={y - 10} textAnchor="end" style={step.distinct ? undefined : { fill: "var(--critical)" }}>{step.distinct ? "" : "▲ "}{pct(step.score)} vs {step.lower}</text>}
              </g>
            </g>
          );
        })}
        <line className="axis" x1={Lm} x2={W - R} y1={H - B} y2={H - B} />
      </svg>
      <div className="muted small">Skill-chain depth <b className="ink">{L_.depth}/{L_.agents.length}</b> · Elo range {L_.eloRange.toFixed(0)} · {L_.monotonic ? "monotonic" : "▲ not monotonic"} · hollow = lower bound</div>
    </>
  );
}
