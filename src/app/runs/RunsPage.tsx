import { useEffect, useMemo, useState } from "react";
import { runsApi, sweepsApi, type RunEntry, type Snapshot, type SweepInfo } from "../lib/api.js";
import { duration, isNum } from "../lib/format.js";
import { href, navigate, type Route } from "../lib/router.js";
import { agentColor } from "../ui/chart.js";
import { Card, Pill, Seg, Tiles, useTicker } from "../ui/common.js";
import { CalibrationChart, Convergence, FOREST_METRICS, Forest, Heatmap, LadderChart, Lengths, metricsWithData, type MetricMap } from "./charts.js";
import { GameViewer, type ViewerRequest } from "./GameViewer.js";
import { CardsPanel, MetaPanel } from "./MetaPanel.js";
import { Feed, Findings, StrengthAgreement, VariantTable, type ShowGames } from "./panels.js";

/**
 * Runs: sweep results, live while a sweep writes them (the M1b/M1c dashboard). Receives
 * analysis snapshots from the server (Server-Sent Events); all numbers come from the
 * server's analyzeSweep, the same code the CLI uses.
 *
 *   #/runs           follows the newest run
 *   #/runs/<run>     one run
 */
export function RunsPage({ route }: { route: Route }) {
  const pinned = route.path[1];
  const [runs, setRuns] = useState<RunEntry[]>([]);
  const [runsError, setRunsError] = useState<string | null>(null);
  const run = pinned ?? runs[0]?.name ?? "";

  useEffect(() => {
    let live = true;
    const load = () => runsApi.list().then((r) => { if (live) { setRuns(r); setRunsError(null); } }, (e) => live && setRunsError(e.message));
    load();
    const t = setInterval(load, 3000);
    return () => { live = false; clearInterval(t); };
  }, []);

  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [conn, setConn] = useState("connecting…");
  useEffect(() => {
    setSnap(null);
    if (!run) return;
    setConn("connecting…");
    let es: EventSource | null = null, retry: number | undefined;
    const connect = () => {
      es = new EventSource(runsApi.streamUrl(run));
      es.onmessage = (ev) => {
        const s = JSON.parse(ev.data) as Snapshot;
        setSnap(s);
        setConn(`live · analysed ${s.run.games.toLocaleString()} games in ${s.analysisMs} ms`);
      };
      es.addEventListener("problem", (ev) => setConn("analysis error: " + JSON.parse((ev as MessageEvent).data)));
      es.onerror = () => {
        setConn("reconnecting…");
        // The browser retries dropped streams itself, but gives up on an error status (e.g. a
        // run just started from the app whose files the sweep has not written yet): retry.
        if (es?.readyState === EventSource.CLOSED) retry = window.setTimeout(connect, 1500);
      };
    };
    connect();
    return () => { clearTimeout(retry); es?.close(); };
  }, [run]);

  const [request, setRequest] = useState<ViewerRequest | null>(null);
  const showGames: ShowGames | null = snap?.watch ? (req) => setRequest({ ...req, nonce: Date.now() }) : null;

  return (
    <>
      <section className="card">
        <div className="row-gap" style={{ marginBottom: 10 }}>
          <label className="ctl">Run
            <select className="in" value={run} onChange={(e) => navigate(href("runs", e.target.value))} aria-label="Run">
              {!runs.length && <option value="">(no runs in results/)</option>}
              {runs.map((r) => <option key={r.name} value={r.name}>{r.status === "running" ? "● " : r.status === "stopped" ? "■ " : ""}{r.name}</option>)}
            </select>
          </label>
          <label className="ctl check"><input type="checkbox" checked={!pinned} onChange={(e) => navigate(e.target.checked ? href("runs") : href("runs", run))} /> Follow newest run</label>
          <a className="btn" href={href("compare", { a: run ? `run:${run}` : undefined })}>Compare runs…</a>
          <span className="spacer" />
          <span className="conn muted">{runsError ? `server unreachable: ${runsError}` : run ? conn : ""}</span>
        </div>
        {snap ? <RunHeader s={snap} /> : (
          <div>
            <h1>{run ? "Loading…" : "No runs yet"}</h1>
            <p className="muted">Start a sweep from <a href={href("experiments")}>Experiments</a> (or <b>Quick check</b> in <a href={href("rulesets")}>Rulesets</a>), or in a terminal: <code>npm run sweep -- --exp mini6-rules</code></p>
          </div>
        )}
        {run && <SweepControl run={run} />}
      </section>
      {snap && <RunBody s={snap} run={run} request={request} showGames={showGames} />}
    </>
  );
}

function RunHeader({ s }: { s: Snapshot }) {
  const r = s.run;
  useTicker(1000, r.status === "running");
  useEffect(() => { document.title = `${r.status === "running" ? "● " : ""}${r.experiment} · Ruleset Explorer`; }, [r.status, r.experiment]);
  const label = { running: "Running", done: "Done", stopped: "Stopped", stalled: "No new games for " + duration(r.idleSec) }[r.status];
  const started = r.startedAt ? new Date(r.startedAt).getTime() : NaN;
  const end = r.status !== "running" && r.finishedAt ? new Date(r.finishedAt).getTime() : Date.now();
  const elapsed = (end - started) / 1000;
  const metaChecks = (s.report.meta?.variants ?? []).flatMap((v) => v.conditions.flatMap((c) =>
    [...c.pairs.map((p) => p.check), ...c.decks.flatMap((d) => [d.check, d.dominance])]));
  const checks = [...s.report.variants.flatMap((v) => v.conditions.flatMap((c) => c.checks)), ...metaChecks].filter((c) => !!c);
  const flags = checks.filter((c) => c!.status === "flag").length, watch = checks.filter((c) => c!.status === "watch").length;
  const fs = s.report.findings;
  const conf = fs.filter((f) => f.status === "confirmed").length;
  const gradeC = fs.filter((f) => f.status === "confirmed" && f.grade !== "D").length;
  const total = r.stages.reduce((a, st) => a + st.games, 0);
  const cur = r.stages.find((st) => st.done < st.games);
  const eta = r.status === "running" && cur && r.gamesPerSec > 0 ? (cur.games - cur.done) / r.gamesPerSec : NaN;
  return (
    <>
      <div className="run-head">
        <div>
          <h1>{r.experiment}</h1>
          <p className="muted">{r.description}</p>
        </div>
        <Pill status={r.status}>{label}</Pill>
      </div>
      <Tiles tiles={[
        ["Games played", r.games.toLocaleString(), total ? `of ${total.toLocaleString()} scheduled so far` : ""],
        ["Speed", r.status === "running" ? `${r.gamesPerSec.toFixed(1)}/s` : "–", r.status === "running" && isNum(eta) ? `current stage ≈ ${duration(eta)} left` : ""],
        [r.status === "running" ? "Elapsed" : "Duration", duration(elapsed), `seed ${r.seed} · ${r.family}`],
        ["Conditions", `${s.report.variants.length} × ${s.report.agents.length}`, `variants × strengths (${s.report.agents.join(", ")})`],
        ["Brief flags", String(flags), `${watch} on watch · brief “${s.report.brief.name}”`],
        ["Findings", String(gradeC), `grade C · ${conf - gradeC} confirmed but grade D · ${fs.length} flags/differences`],
      ]} />
      <div className="stages">
        {r.stages.length ? r.stages.map((st, i) => (
          <div key={i} className={`stage ${st.done >= st.games ? "done" : ""}`}>
            <span>{st.label}</span>
            <div className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={st.games} aria-valuenow={st.done}><span style={{ width: `${(100 * st.done) / st.games}%` }} /></div>
            <span className="count">{st.done.toLocaleString()} / {st.games.toLocaleString()}</span>
          </div>
        )) : <div className="muted small">No stage log (run made before live writing).</div>}
        {r.status === "running" && r.confirmEnabled && <div className="muted small">More stages may follow: adaptive rounds and confirmation runs are scheduled once earlier results are in.</div>}
        {r.status === "stopped" && <div className="muted small">This sweep was stopped early: the games played so far are analysed, but later stages (and confirmation runs) never ran.</div>}
      </div>
    </>
  );
}

/** For runs started from the app: the sweep process, its output, and a stop button. */
function SweepControl({ run }: { run: string }) {
  const [info, setInfo] = useState<SweepInfo | null>(null);
  const [stopping, setStopping] = useState(false);
  useEffect(() => {
    let live = true;
    const load = () => sweepsApi.list().then((l) => { if (live) setInfo(l.find((s) => s.run === run) ?? null); }, () => {});
    load();
    const t = setInterval(load, 2000);
    return () => { live = false; clearInterval(t); };
  }, [run]);
  if (!info) return null;
  return (
    <details style={{ marginTop: 10 }} open={info.state === "failed"}>
      <summary>
        Sweep process: <b>{info.state}</b>{info.exitCode !== null && info.state === "failed" ? ` (exit code ${info.exitCode})` : ""}
        {info.state === "running" && (
          <button className="btn small danger" style={{ marginLeft: 10 }} disabled={stopping}
            onClick={(e) => { e.preventDefault(); setStopping(true); sweepsApi.stop(run).finally(() => setStopping(false)); }}>
            {stopping ? "stopping…" : "Stop sweep"}
          </button>
        )}
      </summary>
      <p className="muted small">Same as running <code>{info.command}</code> in a terminal.</p>
      <pre className="log">{info.log.join("\n") || "(no output yet)"}</pre>
    </details>
  );
}

function RunBody({ s, run, request, showGames }: { s: Snapshot; run: string; request: ViewerRequest | null; showGames: ShowGames | null }) {
  const M: MetricMap = useMemo(() => Object.fromEntries(s.metrics.map((m) => [m.id, m])), [s.metrics]);
  const vs = s.report.variants;
  // Runs whose self-play stage is off (selfPlay.games 0: a meta-only run) have no self-play tables.
  const hasSelf = (s.run.definition?.selfPlay as { games?: number } | undefined)?.games !== 0;
  const [selected, setSelected] = useState<number | null>(null);
  // The selected variant starts at the baseline, except in a meta-only run with several variants (a ban test):
  // its panels show one variant at a time, and the differences from the baseline only show on the others.
  const start = !hasSelf && vs.length > 1 ? vs.findIndex((v) => !v.isBaseline) : vs.findIndex((v) => v.isBaseline);
  const sel = selected !== null && selected < vs.length ? selected : Math.max(0, start);
  const v = vs[sel];
  const agents = s.report.agents;
  const [metaPick, setMetaAgent] = useState("");
  const metaAgent = agents.includes(metaPick) ? metaPick : agents[agents.length - 1];
  const pick = { s, vi: sel, onVariant: setSelected, agent: metaAgent, onAgent: setMetaAgent, showGames };
  const legend = s.report.agents.length > 1 && (
    <div className="legend">
      {s.report.agents.map((a) => <span key={a} className="key"><span className="sw" style={{ background: agentColor(s.report.agents, a) }} />{a} self-play</span>)}
    </div>
  );
  return (
    <>
      <GameViewer run={run} options={s.watch} running={s.run.status === "running"} request={request} noun={s.report.meta?.noun} />
      {hasSelf && (
        <Card title="Variants" note="one row per variant and self-play strength · click a row to inspect it" right={legend}>
          <VariantTable s={s} M={M} selected={sel} onSelect={setSelected} showGames={showGames} />
        </Card>
      )}
      {s.report.notes && (
        <Card title="What this game simplifies">
          <ul className="small">{s.report.notes.map((n) => <li key={n}>{n}</li>)}</ul>
        </Card>
      )}
      {hasSelf && <CompareVariants s={s} M={M} selected={sel} onSelect={setSelected} />}
      {s.report.meta && <MetaPanel {...pick} />}
      {s.report.cards && s.report.cards.conditions.length > 0 && <CardsPanel {...pick} meta={!!s.report.meta} />}
      {hasSelf && v && (
        <Card title={<>Selected: {v.variant}{v.isBaseline && <span className="muted small"> baseline</span>}</>} right={legend}>
          <div className="grid2">
            <figure><figcaption>First-player share as games arrive <span className="muted small">(95% CI narrows; shaded = brief band)</span></figcaption><div className="chart"><Convergence s={s} vi={sel} /></div></figure>
            <figure><figcaption>Win-probability calibration <span className="muted small">(predicted vs observed P(first player wins); on the diagonal = well calibrated)</span></figcaption><div className="chart"><CalibrationChart s={s} v={v} /></div></figure>
            <figure><figcaption>Game length distribution <span className="muted small">(plies; share of games per bin)</span></figcaption><div className="chart"><Lengths s={s} v={v} vi={sel} /></div></figure>
            <figure><figcaption>Agent ladder <span className="muted small">(Bradley–Terry Elo, 95% bootstrap CI)</span></figcaption><div className="chart"><LadderChart s={s} v={v} /></div></figure>
          </div>
          <figure><figcaption>Do the two strongest strengths agree? <span className="muted small">(game values that disagree are bot-limited; player-relative metrics may move with skill)</span></figcaption>
            <StrengthAgreement v={v} M={M} /></figure>
        </Card>
      )}
      <Card title="Flags & findings" note="findings are confirmed on fresh seeds (Holm-corrected) and graded C: stable across strengths; grade D results are hypotheses">
        <Findings s={s} M={M} showGames={showGames} />
      </Card>
      <Card title="Latest games" note={showGames ? "click a game to replay it" : undefined}>
        <Feed s={s} showGames={showGames} />
      </Card>
    </>
  );
}

function CompareVariants({ s, M, selected, onSelect }: { s: Snapshot; M: MetricMap; selected: number; onSelect: (v: number) => void }) {
  const have = metricsWithData(s);
  const shown = FOREST_METRICS.filter((m) => M[m] && have.has(m));
  const [metricPick, setMetric] = useState("firstPlayerShare");
  const metric = shown.includes(metricPick) ? metricPick : shown[0] ?? metricPick;
  const axes = s.run.axes.filter((a) => a.values.length > 1);
  const [mode, setMode] = useState<"forest" | "heatmap">("forest");
  const [rowAxis, setRowAxis] = useState("");
  const [colAxis, setColAxis] = useState("");
  const [agentPick, setAgent] = useState("");
  const [fixed, setFixed] = useState<Record<string, string>>({});
  const ra = axes.some((a) => a.name === rowAxis) ? rowAxis : axes[0]?.name ?? "";
  const ca = axes.some((a) => a.name === colAxis) && colAxis !== ra ? colAxis : axes.find((a) => a.name !== ra)?.name ?? "";
  const agent = s.report.agents.includes(agentPick) ? agentPick : s.report.agents[0];
  const def = M[metric];
  const band = s.report.brief.metrics[metric];
  const canHeat = axes.length >= 2;
  const others = axes.filter((a) => a.name !== ra && a.name !== ca);
  return (
    <Card title="Compare variants" right={<Seg label="Metric" value={metric} onChange={setMetric}
      options={shown.map((m) => ({ id: m, label: M[m].label, title: M[m].description }))} />}>
      <div className="row-gap" style={{ marginBottom: 8 }}>
        <Seg label="View" value={canHeat ? mode : "forest"} onChange={setMode}
          options={[{ id: "forest", label: "All variants" }, ...(canHeat ? [{ id: "heatmap" as const, label: "Two-axis heatmap" }] : [])]} />
        {canHeat && mode === "heatmap" && (
          <>
            <label className="ctl">Rows <select className="in" value={ra} onChange={(e) => setRowAxis(e.target.value)}>{axes.map((a) => <option key={a.name}>{a.name}</option>)}</select></label>
            <label className="ctl">Columns <select className="in" value={ca} onChange={(e) => setColAxis(e.target.value)}>{axes.filter((a) => a.name !== ra).map((a) => <option key={a.name}>{a.name}</option>)}</select></label>
            {others.map((a) => (
              <label key={a.name} className="ctl">{a.name} = <select className="in" value={fixed[a.name] ?? a.values[0]} onChange={(e) => setFixed({ ...fixed, [a.name]: e.target.value })}>
                {a.values.map((x) => <option key={x}>{x}</option>)}</select></label>
            ))}
            {metric !== "skill" && s.report.agents.length > 1 && (
              <label className="ctl">Strength <select className="in" value={agent} onChange={(e) => setAgent(e.target.value)}>{s.report.agents.map((a) => <option key={a}>{a}</option>)}</select></label>
            )}
          </>
        )}
      </div>
      <p className="muted small">{def?.description}{band ? ` Shaded: brief band (${band.min !== undefined ? band.min : "…"} to ${band.max !== undefined ? band.max : "…"}).` : ""}
        {mode === "forest" || !canHeat ? " Dashed: the baseline variant's value." : band ? " Green = inside the band; red = outside (darker = farther); red outline = flag. * = baseline." : " Darker = higher. * = baseline."}</p>
      <div className="chart">
        {canHeat && mode === "heatmap"
          ? <Heatmap s={s} metric={metric} M={M} agent={agent} rowAxis={ra} colAxis={ca} fixed={Object.fromEntries(others.map((a) => [a.name, fixed[a.name] ?? a.values[0]]))} onSelect={onSelect} />
          : <Forest s={s} metric={metric} M={M} selected={selected} onSelect={onSelect} />}
      </div>
    </Card>
  );
}
