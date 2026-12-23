import { useEffect, useMemo, useState } from "react";
import type { PlaytestSummary, RatingSummary } from "../../analysis/playtests.js";
import { makeGame } from "../../games/registry.js";
import { HUMAN, type Playtest } from "../../sim/playtest.js";
import { replayViews } from "../../sim/replay.js";
import { libraryApi } from "../lib/api.js";
import { ago, pct } from "../lib/format.js";
import { href, navigate, type Route } from "../lib/router.js";
import { BoardView } from "../ui/BoardView.js";
import { CardArt } from "../ui/CardArt.js";
import { Card, Empty, ErrorBox, Seg, SeatDot, useLoad } from "../ui/common.js";
import { MoveList } from "../runs/GameViewer.js";

/**
 * Games people played in the app, with their ratings. The summaries come from the server
 * (src/analysis/playtests.ts); the page lists, filters and replays (replays are omniscient).
 *
 * Routes: #/playtests[?family=…] and #/playtests/<family>/<index> (one game opened).
 */

type Entry = Playtest & { index: number };

export function PlaytestsPage({ route }: { route: Route }) {
  const [data, error] = useLoad(() => libraryApi.playtests(), []);
  const family = route.query.get("family") ?? "";
  const open = route.path.length >= 3 ? { family: route.path[1], index: Number(route.path[2]) } : null;
  if (error) return <Card title="Playtests"><ErrorBox error={error} /></Card>;
  if (!data) return <Card title="Playtests"><p className="muted">Loading…</p></Card>;
  const families = [...new Set(data.playtests.map((p) => p.family))].sort();
  const list = data.playtests.filter((p) => !family || p.family === family).sort((a, b) => b.playedAt.localeCompare(a.playedAt));
  const summary = data.summary.filter((s) => !family || s.family === family);
  const opened = open ? data.playtests.find((p) => p.family === open.family && p.index === open.index) : undefined;
  return (
    <>
      <Card
        title="Playtests"
        note="games played on the Play page, with their ratings · small samples from a few people: notes, not findings"
        right={families.length > 1 ? <Seg label="Family" value={family} onChange={(f) => navigate(href("playtests", { family: f }))} options={[{ id: "", label: "all" }, ...families.map((f) => ({ id: f, label: f }))]} /> : undefined}
      >
        {!data.playtests.length
          ? <Empty>No playtests yet. Play a game on the <a href={href("play")}>Play</a> page; when it ends, rate it and it is saved here (playtests/&lt;family&gt;.jsonl).</Empty>
          : <SummaryTable rows={summary} />}
      </Card>
      {opened && <Replay key={`${opened.family}/${opened.index}`} p={opened} />}
      {open && !opened && <Card><ErrorBox error={`No playtest ${open.family} #${open.index + 1}`} /></Card>}
      {data.playtests.length > 0 && (
        <Card title="Games" note={`${list.length} · newest first · click one to replay it`}>
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>played</th><th>ruleset</th><th>seats</th><th>result</th><th className="num">plies</th><th className="num">min</th><th className="num">undos</th><th className="num">fun</th><th className="num">tension</th><th className="num">agency</th><th>note</th></tr></thead>
              <tbody>
                {list.map((p) => {
                  const on = opened === p;
                  return (
                    <tr key={`${p.family}/${p.index}`} className={on ? "sel" : ""} style={{ cursor: "pointer" }} onClick={() => navigate(href("playtests", p.family, String(p.index), { family: family || undefined }))}>
                      <td title={p.playedAt}>{ago(Date.parse(p.playedAt))}</td>
                      <td>{p.ruleset} <span className="muted small">{p.family}</span></td>
                      <td>{p.seats.map((s, i) => <span key={i} style={{ marginRight: 8, whiteSpace: "nowrap" }}><SeatDot p={i} /> {s === HUMAN ? "person" : s}</span>)}</td>
                      <td>{humanResultText(p)}</td>
                      <td className="num">{p.record.plies}</td>
                      <td className="num">{(p.durationSec / 60).toFixed(1)}</td>
                      <td className="num">{p.undos}</td>
                      <td className="num">{p.rating?.fun ?? "–"}</td>
                      <td className="num">{p.rating?.tension ?? "–"}</td>
                      <td className="num">{p.rating?.agency ?? "–"}</td>
                      <td className="small" style={{ maxWidth: 260 }}>{p.note ?? ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </>
  );
}

function humanResultText(p: Playtest): string {
  const people = p.seats.flatMap((s, i) => (s === HUMAN ? [i] : []));
  const r = p.record.results;
  if (people.length === 1) {
    const v = r[people[0]];
    return `${v === 1 ? "won" : v === 0 ? "lost" : v === 0.5 ? "draw" : pct(v)} (${p.record.reason})`;
  }
  const w = p.record.winner;
  return `${w === null ? "no outright winner" : `P${w + 1} won`} (${p.record.reason})`;
}

const ratingCell = (r: RatingSummary | null) => (r
  ? <span title={r.ci ? `95% interval ${r.ci[0].toFixed(1)}–${r.ci[1].toFixed(1)} (n = ${r.n})` : `n = ${r.n}`}>{r.mean.toFixed(1)}{r.ci ? <span className="muted small"> ±{((r.ci[1] - r.ci[0]) / 2).toFixed(1)}</span> : null}</span>
  : <span className="muted">–</span>);

function SummaryTable({ rows }: { rows: PlaytestSummary[] }) {
  return (
    <div className="table-wrap">
      <table className="data">
        <thead><tr>
          <th>ruleset</th><th className="num">games</th><th className="num">rated</th><th className="num">fun</th><th className="num">tension</th><th className="num">agency</th>
          <th className="num" title="Mean result of the people's seats: 100% = people always won">people's score</th><th>opponents</th><th className="num">plies</th><th className="num">min</th><th>endings</th><th>last</th>
        </tr></thead>
        <tbody>
          {rows.map((s) => (
            <tr key={`${s.family}/${s.ruleset}`}>
              <td>{s.ruleset} <span className="muted small">{s.family}</span></td>
              <td className="num">{s.games}</td>
              <td className="num">{s.rated}</td>
              <td className="num">{ratingCell(s.fun)}</td>
              <td className="num">{ratingCell(s.tension)}</td>
              <td className="num">{ratingCell(s.agency)}</td>
              <td className="num">{s.humanResult === null ? "–" : pct(s.humanResult)}</td>
              <td className="small">{Object.entries(s.opponents).map(([k, n]) => `${k} ×${n}`).join(", ") || "people only"}</td>
              <td className="num">{s.meanPlies.toFixed(0)}</td>
              <td className="num">{s.meanMinutes.toFixed(1)}</td>
              <td className="small">{Object.entries(s.endings).map(([k, n]) => `${k} ×${n}`).join(", ")}</td>
              <td className="small">{ago(Date.parse(s.last))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Replay({ p }: { p: Entry }) {
  const replay = useMemo(() => {
    try {
      const game = makeGame({ family: p.family, rules: p.rules });
      return { game, views: replayViews(game, p.record.moves) };
    } catch (e) {
      return { error: e as Error };
    }
  }, [p]);
  const [ply, setPly] = useState(p.record.plies);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest?.("input, textarea, select")) return;
      if (e.key === "ArrowLeft") setPly((x) => Math.max(0, x - 1));
      if (e.key === "ArrowRight") setPly((x) => Math.min(p.record.plies, x + 1));
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [p]);
  const playAgain = () => {
    const name = p.ruleset.replace(/ \(draft\)$/, "");
    sessionStorage.setItem("rx.playDraft", JSON.stringify({ family: p.family, name, rules: p.rules }));
    navigate(href("play", { family: p.family, ruleset: name, draft: 1 }));
  };
  return (
    <Card
      title={<>{p.ruleset} <span className="muted small">· {p.family} · game {p.index + 1} · seed {p.seed} · {new Date(p.playedAt).toLocaleString()}</span></>}
      right={<button className="btn" onClick={playAgain} title="Play the exact rules of this game again">Play these rules</button>}
    >
      {"error" in replay ? <ErrorBox error={`This game no longer replays with the current engine: ${replay.error!.message}`} /> : (
        <div className="viewer">
          <div className="board" style={replay.views[ply]?.kind === "grid" ? { maxWidth: 520 } : undefined}>
            <CardArt family={p.family} ruleset={p.ruleset.replace(/ \(draft\)$/, "")}><BoardView view={replay.views[ply]} players={replay.game!.numPlayers} /></CardArt>
          </div>
          <div style={{ display: "grid", gap: 10, alignContent: "start" }}>
            <div className="controls" style={{ margin: 0 }}>
              <button className="btn small" onClick={() => setPly(0)} aria-label="Start">⏮</button>
              <button className="btn small" onClick={() => setPly((x) => Math.max(0, x - 1))} aria-label="Back">◀</button>
              <span className="small" style={{ minWidth: 90, textAlign: "center" }}>ply {ply} / {p.record.plies}</span>
              <button className="btn small" onClick={() => setPly((x) => Math.min(p.record.plies, x + 1))} aria-label="Forward">▶</button>
              <button className="btn small" onClick={() => setPly(p.record.plies)} aria-label="End">⏭</button>
              <input type="range" min={0} max={p.record.plies} value={ply} onChange={(e) => setPly(Number(e.target.value))} style={{ flex: 1 }} aria-label="Ply" />
            </div>
            <dl className="kv">
              <dt>Seats</dt><dd>{p.seats.map((s, i) => <span key={i} style={{ marginRight: 10 }}><SeatDot p={i} /> P{i + 1} {s === HUMAN ? "person" : s}</span>)}</dd>
              <dt>Result</dt><dd>{humanResultText(p)} · scores {p.record.scores?.join(" · ") ?? "–"}</dd>
              <dt>Time</dt><dd>{(p.durationSec / 60).toFixed(1)} min · {p.undos} undo{p.undos === 1 ? "" : "s"}</dd>
              <dt>Rating</dt><dd>{p.rating ? `fun ${p.rating.fun} · tension ${p.rating.tension} · agency ${p.rating.agency}` : "not rated"}</dd>
              {p.note && <><dt>Note</dt><dd>{p.note}</dd></>}
            </dl>
            <MoveList moves={p.record.moves} actors={p.record.actors} cur={ply} onPick={setPly} />
          </div>
        </div>
      )}
    </Card>
  );
}
