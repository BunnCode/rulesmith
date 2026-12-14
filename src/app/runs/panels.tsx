import type { BriefCheck, Finding } from "../../analysis/report.js";
import type { GameFilters, Snapshot } from "../lib/api.js";
import { esc, fmtMetric, isNum, KIND_LABEL, pct, shortName } from "../lib/format.js";
import { agentColor } from "../ui/chart.js";
import type { MetricMap } from "./charts.js";
import { metricsWithData } from "./charts.js";

/** Tables of the Runs page: variants × strengths, findings, and the latest games. */

/** Ask the game viewer to show games (filters) or open one game. */
export type ShowGames = (req: { filters?: GameFilters; open?: number }) => void;

function Chip({ check, M }: { check: BriefCheck; M: MetricMap }) {
  const why = check.status === "flag" ? "flag: outside the brief band, significant after Holm correction" : "watch: point estimate outside the band, evidence not significant";
  const tip = `<b>${esc(check.flag)}</b> (${check.side})<br>${why}<br>band edge ${fmtMetric(M[check.metric], check.edge)}${isNum(check.pAdj) ? `, p<sub>adj</sub> ${check.pAdj.toFixed(3)}` : ""}`;
  return <span className={`chip ${check.status}`} data-tip={tip}><span className="ico">{check.status === "flag" ? "▲" : "●"}</span>{check.flag}</span>;
}

/** Small inline CI bar: band, CI whisker, point (proportions on 0..1). */
function MiniCI({ est, band, color }: { est?: { value: number; ci: [number, number] }; band?: { min?: number; max?: number }; color: string }) {
  if (!est || !isNum(est.value)) return <>–</>;
  const W = 92, H = 14;
  const x = (v: number) => 2 + v * (W - 4);
  const cl = (v: number) => Math.max(2, Math.min(W - 2, x(v)));
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      {band && <rect className="band" x={cl(band.min ?? 0)} y={1} width={cl(band.max ?? 1) - cl(band.min ?? 0)} height={H - 2} rx={2} />}
      <line className="axis" x1={x(0.5)} x2={x(0.5)} y1={2} y2={H - 2} strokeDasharray="2 2" />
      <line x1={cl(est.ci[0])} x2={cl(est.ci[1])} y1={H / 2} y2={H / 2} stroke={color} strokeWidth={2} strokeLinecap="round" />
      <circle cx={cl(est.value)} cy={H / 2} r={3.5} fill={color} stroke="var(--surface-1)" strokeWidth={1.5} />
    </svg>
  );
}

export function VariantTable({ s, M, selected, onSelect, showGames }: { s: Snapshot; M: MetricMap; selected: number; onSelect: (v: number) => void; showGames: ShowGames | null }) {
  const r = s.report, brief = r.brief.metrics;
  const have = metricsWithData(s);
  // Seat balance: first-player share in two-sided games, else the first seat's mean result.
  const seat = have.has("firstPlayerShare") || !have.has("firstSeatResult") ? "firstPlayerShare" : "firstSeatResult";
  const cols = ["drawRate", "lengthMedian", "branchingMean", "decisionDensity", "leadChanges", "mopUpFraction", "luckyWinRate"]
    .filter((m) => M[m] && (have.has(m) || ["drawRate", "lengthMedian", "branchingMean"].includes(m)));
  const anyFlag = r.variants.some((v) => v.conditions.some((c) => c.checks.some((k) => k.status !== "in")));
  return (
    <>
      <div className="table-wrap">
        <table className="data">
          <thead>
            <tr>
              <th>Variant</th><th>Strength</th><th className="num">Games</th>
              <th>{seat === "firstPlayerShare" ? "1st-player share" : "1st seat's result"} [95% CI]</th><th />
              {cols.map((c) => <th key={c} className="num" title={M[c]?.description}>{M[c]?.label ?? c}</th>)}
              <th className="num" title={M.skill?.description}>skill</th><th>Flags</th>{showGames && <th />}
            </tr>
          </thead>
          <tbody>
            {r.variants.flatMap((v, vi) => {
              const skill = v.conditions.find((c) => c.kind === "skill");
              return v.conditions.filter((c) => c.kind === "self").map((c, ci) => {
                const e = c.estimates, fs = e[seat];
                const checks = [...c.checks, ...(ci === 0 && skill ? skill.checks : [])].filter((k) => k.status !== "in");
                const name = ci === 0 ? <>{shortName(v.variant)}{v.isBaseline && <span className="muted small"> baseline</span>}</> : null;
                const strength = <span className="agent"><span className="sw" style={{ background: agentColor(r.agents, c.key) }} />{c.key}</span>;
                const cls = `${vi === selected ? "sel" : ""} ${ci === 0 ? "group-start" : ""}`;
                if (!c.games) {
                  return (
                    <tr key={`${vi}|${c.key}`} className={cls} onClick={() => onSelect(vi)}>
                      <td title={v.variant}>{name}</td><td>{strength}</td><td className="num">0</td>
                      <td colSpan={4 + cols.length} className="muted">waiting for games…</td>{showGames && <td />}
                    </tr>
                  );
                }
                const reasonsTip = c.reasons ? `<b>How ${esc(c.key)} games ended</b><br>` +
                  Object.entries(c.reasons).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${esc(k)}: ${n} (${pct(n / c.games)})`).join("<br>") : undefined;
                return (
                  <tr key={`${vi}|${c.key}`} className={cls} onClick={() => onSelect(vi)}>
                    <td title={v.variant}>{name}</td><td>{strength}</td>
                    <td className="num">{c.games.toLocaleString()}</td>
                    <td><MiniCI est={fs} band={brief[seat]} color={agentColor(r.agents, c.key)} /></td>
                    <td className="num">{pct(fs?.value)} <span className="muted">[{pct(fs?.ci[0])}–{pct(fs?.ci[1])}]</span></td>
                    {cols.map((m) => (
                      <td key={m} className="num" data-tip={m === "drawRate" ? reasonsTip : undefined}>
                        {fmtMetric(M[m], e[m]?.value, m === "leadChanges" ? 2 : undefined)}{m === "drawRate" && reasonsTip ? <span className="muted"> ⓘ</span> : null}
                      </td>
                    ))}
                    <td className="num">{ci === 0 && skill ? pct(skill.estimates.skill?.value) : ""}</td>
                    <td><div className="chips">{checks.map((k, i) => <Chip key={i} check={k} M={M} />)}</div></td>
                    {showGames && (
                      <td><button className="link" title="Watch this variant's games at this strength"
                        onClick={(ev) => { ev.stopPropagation(); showGames({ filters: { variant: String(vi), agent: c.key, kind: "self" } }); }}>games</button></td>
                    )}
                  </tr>
                );
              });
            })}
          </tbody>
        </table>
      </div>
      {anyFlag && <p className="muted small">▲ flag = outside the design brief band and significant after Holm correction (still needs confirmation); ● watch = outside the band, not significant.</p>}
    </>
  );
}

const STATUS: Record<Finding["status"], [string, string, string]> = {
  confirmed: ["confirmed", "✓", "confirmed"],
  "not-confirmed": ["notconf", "✗", "not confirmed"],
  unconfirmed: ["watch", "…", "awaiting confirmation"],
};

export function Findings({ s, M, showGames }: { s: Snapshot; M: MetricMap; showGames: ShowGames | null }) {
  const fs = s.report.findings;
  if (!fs.length) return <p className="muted">No flags or baseline differences have survived correction{s.run.status === "running" ? " yet" : ""}.</p>;
  const agents = s.report.agents;
  const count = (st: string) => fs.filter((f) => f.status === st).length;
  return (
    <>
      {s.report.variants.map((v, vi) => {
        const mine = fs.filter((f) => f.variant === v.variant);
        if (!mine.length) return null;
        const groups = new Map<string, Finding[]>();
        for (const f of mine) {
          const k = `${f.kind}|${f.metric}`;
          if (!groups.has(k)) groups.set(k, []);
          groups.get(k)!.push(f);
        }
        return (
          <div className="find-group" key={v.variant}>
            <h3>{v.variant}</h3>
            {[...groups].map(([k, g]) => {
              const [kind, metric] = k.split("|");
              const title = kind === "brief" ? g[0].label.replace(/ \((low|high)\)$/, "") + " (brief)" : `${M[metric]?.label ?? metric} vs baseline`;
              const conds = g[0].byStrength ? agents : [...new Set(g.map((f) => f.condition))];
              return (
                <div className="find-row" key={k}>
                  <span>{title}</span>
                  <div className="find-cells">
                    {conds.map((cond) => {
                      const f = g.find((x) => x.condition === cond);
                      const sw = agents.includes(cond) ? <span style={{ display: "inline-block", width: 8, height: 8, borderRadius: "50%", background: agentColor(agents, cond) }} /> : null;
                      if (!f) {
                        const b = g[0].byStrength?.[cond];
                        if (!b) return null;
                        return <span key={cond} className="find-cell muted">{sw}{cond} {fmtMetric(M[metric], b.value)}{kind === "baseline" ? ` vs ${fmtMetric(M[metric], b.reference)}` : ""} · {b.status}</span>;
                      }
                      const [cls, ico, word] = STATUS[f.status];
                      const what = f.kind === "brief" ? `${fmtMetric(M[metric], f.sweep.value)} (band ${f.direction === "high" ? "≤" : "≥"} ${fmtMetric(M[metric], f.sweep.reference)})`
                        : `${fmtMetric(M[metric], f.sweep.value)} vs ${fmtMetric(M[metric], f.sweep.reference)} ${f.direction === "high" ? "↑" : "↓"}`;
                      const c = f.confirmation;
                      const tip = `<b>${esc(f.label)}</b> at ${esc(cond)}<br>sweep: ${fmtMetric(M[metric], f.sweep.value, 1)} vs ${fmtMetric(M[metric], f.sweep.reference, 1)}, p<sub>adj</sub> ${f.sweep.pAdj.toFixed(4)}` +
                        (c ? `<br>confirmation (${c.games} fresh games): ${fmtMetric(M[metric], c.value, 1)} vs ${fmtMetric(M[metric], c.reference, 1)}, p<sub>adj</sub> ${c.pAdj.toFixed(4)}` : "<br>no confirmation run yet") +
                        (f.scope && f.scope !== "n/a" ? `<br>scope: ${esc(f.scope)}` : "");
                      const isSkill = !agents.includes(cond);
                      return (
                        <span key={cond} className="find-cell">
                          <span data-tip={tip} className="find-cell">{sw}{cond} {what} <span className={`chip ${cls}`}><span className="ico">{ico}</span>{word}</span></span>
                          {showGames && (
                            <button className="link small" title="Watch the games behind this result"
                              onClick={() => showGames({ filters: isSkill ? { variant: String(vi), kind: "skill" } : { variant: String(vi), agent: cond, kind: f.confirmation ? "confirm" : "self" } })}>games</button>
                          )}
                        </span>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        );
      })}
      <p className="muted small">{count("confirmed")} confirmed · {count("not-confirmed")} not confirmed (likely false positives) · {count("unconfirmed")} awaiting confirmation</p>
    </>
  );
}

export function Feed({ s, showGames }: { s: Snapshot; showGames: ShowGames | null }) {
  const many = s.recent.some((g) => g.agents.length > 2);
  const result = (g: Snapshot["recent"][number]) => g.winner === null ? "draw" : g.agents.length > 2 ? `P${g.winner + 1} wins` : g.winner === 0 ? "first player wins" : "second player wins";
  return (
    <div className="table-wrap">
      <table className="data compact">
        <thead>
          <tr><th>Variant</th><th>Stage</th>{many ? <th>Players</th> : <><th>First player</th><th>Second player</th></>}<th>Result</th><th className="num">Plies</th><th>Ending</th><th className="num">Seed</th></tr>
        </thead>
        <tbody>
          {s.recent.map((g) => (
            <tr key={g.i} className={showGames ? "pick" : ""} title={showGames ? "Click to replay this game" : ""} onClick={() => showGames?.({ open: g.i })}>
              <td title={g.variant}>{shortName(g.variant, 40)}</td><td>{KIND_LABEL[g.kind] ?? g.kind}</td>
              {many ? <td>{g.agents.join(" · ")}</td> : <><td>{g.agents[0]}</td><td>{g.agents[1] ?? ""}</td></>}
              <td>{result(g)}</td><td className="num">{g.plies}</td><td>{g.reason}</td><td className="num">{g.seed}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
