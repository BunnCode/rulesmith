import { useState } from "react";
import { getFamily } from "../../games/registry.js";
import { libraryApi, sweepsApi } from "../lib/api.js";
import { href, navigate } from "../lib/router.js";
import { ErrorBox, useLoad } from "./common.js";

/**
 * "Is this ruleset balanced?" in one click: a sweep of just this ruleset (no axes) at the
 * family's default strengths, with a skill test, judged against a design brief and with
 * automatic confirmation of every flag. It runs on the server like any sweep and opens in
 * Runs. The experiment it runs is saved with the results, so it can be repeated exactly.
 */
export function QuickCheck({ family, name, rules, disabled }: { family: string; name: string; rules: unknown; disabled?: string }) {
  const qc = getFamily(family).quickCheck;
  const [agents, setAgents] = useState(qc.selfPlay.join(", "));
  const [games, setGames] = useState(qc.games);
  const [skill, setSkill] = useState(!!qc.skill);
  const [brief, setBrief] = useState("default");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [lib] = useLoad(() => libraryApi.list(), []);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const list = agents.split(/[\s,]+/).filter(Boolean);
      const experiment = {
        name: `quick-${name}`.replace(/[^\w.-]/g, "_"),
        description: `Quick check of ${family} ruleset “${name}”: self-play at ${list.join(" and ")}${skill && qc.skill ? `, skill ${qc.skill.strong} vs ${qc.skill.weak}` : ""}, brief “${brief}”.`,
        family, base: rules, axes: [],
        selfPlay: { agents: list, games },
        ...(skill && qc.skill ? { skill: qc.skill } : {}),
        brief,
      };
      const info = await sweepsApi.start({ experiment });
      navigate(href("runs", info.run));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="notice">
      <div className="row-gap">
        <b>Quick check</b>
        <label className="ctl">self-play <input className="in" style={{ width: 170 }} value={agents} onChange={(e) => setAgents(e.target.value)} title="Agent specs, comma-separated (e.g. ab2, ab3): metrics depend on strength, so use two or more" /></label>
        <label className="ctl">games each <input className="in num" type="number" min={10} max={5000} value={games} onChange={(e) => setGames(Number(e.target.value))} /></label>
        {qc.skill && <label className="ctl check" title={`${qc.skill.games} games of ${qc.skill.strong} vs ${qc.skill.weak}, seats rotated`}><input type="checkbox" checked={skill} onChange={(e) => setSkill(e.target.checked)} /> skill test ({qc.skill.strong} vs {qc.skill.weak})</label>}
        <label className="ctl">brief <select className="in" value={brief} onChange={(e) => setBrief(e.target.value)}>
          {(lib?.briefs ?? [{ name: "default" }]).map((b) => <option key={b.name}>{b.name}</option>)}
        </select></label>
        <button className="btn primary" disabled={!!disabled || busy} title={disabled} onClick={run}>{busy ? "starting…" : "Run quick check"}</button>
      </div>
      <div className="muted small" style={{ marginTop: 4 }}>
        Plays the ruleset as it is now (saved or not) on all cores, checks every metric against the brief, and re-tests flags on fresh seeds. Opens in Runs.
      </div>
      <ErrorBox error={error} />
    </div>
  );
}
