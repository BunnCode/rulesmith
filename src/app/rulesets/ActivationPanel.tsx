import { useEffect, useRef, useState } from "react";
import {
  emptyCounts, mergeCounts, probeActivation, summarizeActivation, type ActivationCounts, type ActivationSummary,
} from "../../analysis/activation.js";
import { pct } from "../lib/format.js";

/**
 * "Does this change matter?" The rule-activation probe (src/analysis/activation.ts) between
 * the saved ruleset and the unsaved edits: each game is played under both in lockstep, and
 * the probe finds the first ply where they differ. Runs in the page, a few games at a time.
 */
const BATCH = 10;
const AGENTS = ["random", "greedy"];

export function ActivationPanel({ family, saved, draft, changed }: { family: string; saved: unknown; draft: unknown; changed: string[] }) {
  const [games, setGames] = useState(100);
  const [agent, setAgent] = useState("random");
  const [run, setRun] = useState<{ ab: ActivationCounts; ba: ActivationCounts; done: number; total: number; error?: string } | null>(null);
  const cancel = useRef(false);
  // A new edit invalidates the last probe (keyed on content: the objects may be rebuilt).
  const key = JSON.stringify([saved, draft]);
  useEffect(() => { cancel.current = true; setRun(null); }, [key]);

  const start = () => {
    cancel.current = false;
    const total = 2 * games;
    let state = { ab: emptyCounts(), ba: emptyCounts(), done: 0, total };
    setRun(state);
    const step = (from: number) => {
      if (cancel.current) return;
      try {
        const n = Math.min(BATCH, games - from);
        const ab = probeActivation(family, saved, draft, { games: n, from, agent });
        const ba = probeActivation(family, draft, saved, { games: n, from, agent });
        state = { ab: mergeCounts(state.ab, ab), ba: mergeCounts(state.ba, ba), done: state.done + 2 * n, total };
        setRun(state);
        if (from + n < games) setTimeout(() => step(from + n), 0);
      } catch (e) {
        setRun({ ...state, error: (e as Error).message });
      }
    };
    setTimeout(() => step(0), 0);
  };

  if (!changed.length) {
    return <p className="muted small">Change a rule above, then probe how often the change makes any difference to a game: the same moves are played under the saved version and the edits until the two games differ.</p>;
  }
  const busy = run && run.done < run.total && !run.error;
  return (
    <div>
      <div className="row-gap small" style={{ marginBottom: 8 }}>
        <span>Changed: {changed.map((c) => <code key={c} style={{ marginRight: 6 }}>{c}</code>)}</span>
        <span className="spacer" />
        <label>games <input className="in" type="number" min={10} max={2000} step={10} style={{ width: 70 }} value={games} onChange={(e) => setGames(Math.max(10, Math.min(2000, Number(e.target.value) || 10)))} /></label>
        <label>played by <select className="in" value={agent} onChange={(e) => setAgent(e.target.value)}>{AGENTS.map((a) => <option key={a}>{a}</option>)}</select></label>
        <button className="btn" disabled={!!busy} onClick={start}>{busy ? `probing… ${run!.done}/${run!.total}` : "Probe"}</button>
      </div>
      {run?.error && <div className="errors">The probe failed: {run.error}</div>}
      {run && run.done > 0 && (
        <div className="grid-2">
          <Direction title="Moves chosen under the saved rules" s={summarizeActivation(run.ab)} />
          <Direction title="Moves chosen under the edits" s={summarizeActivation(run.ba)} />
        </div>
      )}
      <p className="muted small">Exactly 0 means the change is inert in these games. A rule that rarely differs can still matter through bots that plan for it, but a large measured effect from a rule active in a few percent of games is a red flag. Same probe in a terminal: <code>npm run activation -- --family {family} --rules &lt;A&gt; --b &lt;B&gt;</code></p>
    </div>
  );
}

function Direction({ title, s }: { title: string; s: ActivationSummary }) {
  const verdict = { inert: "inert: no game differs", rare: "rare: under 5% of games", common: "active" }[s.verdict];
  return (
    <div className="small">
      <h3 className="sub-h">{title}</h3>
      <div><span className={`chip${s.verdict === "inert" ? " flag" : ""}`}>{verdict}</span> {s.games} games, {s.plies.toLocaleString("en-US")} plies played identically</div>
      {s.verdict !== "inert" && (
        <>
          <div>Games that differ: <b>{pct(s.gameShare, 1)}</b> <span className="muted">[{pct(s.gameShareCI[0], 1)}–{pct(s.gameShareCI[1], 1)}]</span>, first at ply {s.firstPlyMedian} (median)</div>
          <ul style={{ margin: "4px 0", paddingLeft: 18 }}>
            {s.kinds.map((k) => <li key={k.kind}>{pct(k.share, 1)} of games: {k.label}</li>)}
          </ul>
          {s.examples.slice(0, 3).map((e, i) => <div key={i} className="muted">e.g. game {e.game + 1}, ply {e.ply}: {e.text}</div>)}
        </>
      )}
    </div>
  );
}
