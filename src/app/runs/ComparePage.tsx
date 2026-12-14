import { useMemo, useState } from "react";
import { METRIC_BY_ID } from "../../analysis/metrics.js";
import { runsApi } from "../lib/api.js";
import { isNum, pct, shortName } from "../lib/format.js";
import { href, navigate, type Route } from "../lib/router.js";
import { Card, ErrorBox, useLoad } from "../ui/common.js";

/**
 * Compare two runs (or a run with a baseline in baselines/): every variant both have, at
 * every strength, on every metric, Holm-corrected (src/analysis/compare.ts on the server).
 *   #/compare?a=run:<name>&b=baseline:m1b/mini6-rules
 */
export function ComparePage({ route }: { route: Route }) {
  const a = route.query.get("a") ?? "", b = route.query.get("b") ?? "";
  const [reports] = useLoad(() => runsApi.reports(), []);
  const [result, error] = useLoad(async () => (a && b ? runsApi.compare(a, b) : null), [a, b]);
  const [onlyDiff, setOnlyDiff] = useState(false);
  const [metric, setMetric] = useState("");
  const set = (k: "a" | "b", v: string) => navigate(href("compare", { a: k === "a" ? v : a, b: k === "b" ? v : b }), true);
  const options = [...(reports?.runs ?? []), ...(reports?.baselines ?? [])];
  const fmt = (m: string, x: number, d = 1) => (!isNum(x) ? "–" : METRIC_BY_ID[m]?.format === "pct" ? pct(x, d) : x.toFixed(d));
  const rows = useMemo(() => (result?.comparison.rows ?? []).filter((r) => (!onlyDiff || r.significant) && (!metric || r.metric === metric)), [result, onlyDiff, metric]);
  const metrics = [...new Set((result?.comparison.rows ?? []).map((r) => r.metric))];
  const picker = (k: "a" | "b", value: string) => (
    <label className="ctl">{k === "a" ? "Run A" : "Run B"}
      <select className="in" value={value} onChange={(e) => set(k, e.target.value)}>
        <option value="">choose…</option>
        {reports && <optgroup label="Runs (results/)">{reports.runs.map((r) => <option key={r.ref} value={r.ref}>{r.label}</option>)}</optgroup>}
        {reports && <optgroup label="Baselines (baselines/)">{reports.baselines.map((r) => <option key={r.ref} value={r.ref}>{r.label}</option>)}</optgroup>}
        {value && !options.some((o) => o.ref === value) && <option value={value}>{value}</option>}
      </select>
    </label>
  );
  const c = result?.comparison;
  return (
    <>
      <Card title="Compare runs" note="e.g. before and after a rules change, or a refactor against a baseline">
        <div className="row-gap">
          {picker("a", a)}{picker("b", b)}
          <button className="btn" disabled={!a || !b} onClick={() => navigate(href("compare", { a: b, b: a }), true)}>swap</button>
          {a.startsWith("run:") && <a className="btn" href={href("runs", a.slice(4))}>open A</a>}
        </div>
        <p className="muted small">Variants are matched by name and conditions by strength. Proportions get a two-proportion z-test on the counts; means and medians a z-test with standard errors from their 95% CIs. Holm correction across every test. Only “differs” rows are significant after correction.</p>
        <ErrorBox error={error} />
        {c && (
          <div className="tiles">
            <div className="tile"><div className="label">Tests</div><div className="value">{c.tests}</div><div className="sub">variant × strength × metric</div></div>
            <div className="tile"><div className="label">Differ (Holm)</div><div className="value">{c.differing}</div><div className="sub">at α = {c.alpha}</div></div>
            <div className="tile"><div className="label">Only in A</div><div className="value">{c.onlyA.length}</div><div className="sub">{c.onlyA.slice(0, 2).map((x) => shortName(x, 30)).join(", ")}</div></div>
            <div className="tile"><div className="label">Only in B</div><div className="value">{c.onlyB.length}</div><div className="sub">{c.onlyB.slice(0, 2).map((x) => shortName(x, 30)).join(", ")}</div></div>
          </div>
        )}
      </Card>
      {c && (
        <Card title="Differences" right={
          <div className="row-gap">
            <label className="ctl">Metric <select className="in" value={metric} onChange={(e) => setMetric(e.target.value)}><option value="">all</option>{metrics.map((m) => <option key={m}>{m}</option>)}</select></label>
            <label className="ctl check"><input type="checkbox" checked={onlyDiff} onChange={(e) => setOnlyDiff(e.target.checked)} /> only differing</label>
          </div>
        }>
          {!rows.length ? <p className="muted">{c.tests ? "No rows match." : "The two reports share no variant and strength: nothing to compare."}</p> : (
            <div className="table-wrap" style={{ maxHeight: 640, overflowY: "auto" }}>
              <table className="data compact">
                <thead><tr><th>Variant</th><th>Strength</th><th>Metric</th><th className="num">A [95% CI]</th><th className="num">B [95% CI]</th><th className="num">A − B</th><th className="num">p<sub>adj</sub></th><th /></tr></thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={i}>
                      <td title={r.variant}>{shortName(r.variant, 48)}</td><td>{r.key}</td><td title={METRIC_BY_ID[r.metric]?.description}>{METRIC_BY_ID[r.metric]?.label ?? r.metric}</td>
                      <td className="num">{fmt(r.metric, r.a.value)} <span className="muted">[{fmt(r.metric, r.a.ci[0], 0)}–{fmt(r.metric, r.a.ci[1], 0)}] n={r.a.n}</span></td>
                      <td className="num">{fmt(r.metric, r.b.value)} <span className="muted">[{fmt(r.metric, r.b.ci[0], 0)}–{fmt(r.metric, r.b.ci[1], 0)}] n={r.b.n}</span></td>
                      <td className={`num ${r.significant ? (r.diff > 0 ? "pos" : "neg") : ""}`}>{r.diff >= 0 ? "+" : ""}{fmt(r.metric, r.diff)}</td>
                      <td className="num">{r.pAdj < 0.001 ? "<0.001" : r.pAdj.toFixed(3)}</td>
                      <td>{r.significant ? <span className="chip flag"><span className="ico">▲</span>differs</span> : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
    </>
  );
}
