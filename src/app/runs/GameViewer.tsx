import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { GameSummary } from "../../analysis/games.js";
import { runsApi, type GameDetail, type GameFilters, type LiveGameInfo, type Snapshot } from "../lib/api.js";
import { cap, KIND_LABEL, pct, playersText, resultText, seatName, shortName } from "../lib/format.js";
import { BoardView } from "../ui/BoardView.js";
import { plyTicks, svgX } from "../ui/chart.js";
import { SeatDot } from "../ui/common.js";

/**
 * Game viewer (M1c, ported): replays of finished games, watch mode, and games in progress.
 * It only draws what the server sends: positions come from /api/game (the server replays
 * the saved moves with the engine), win probability and drama events from src/analysis,
 * and "now playing" boards from the sweep's live file via /api/live.
 */

type Filters = Required<Pick<GameFilters, "variant" | "kind" | "agent" | "entry" | "reason" | "result" | "order">>;
const DEFAULT_FILTERS: Filters = { variant: "", kind: "", agent: "", entry: "", reason: "", result: "", order: "newest" };
const LIST_REFRESH_MS = 2000, LIVE_POLL_MS = 500, AUTO_PAUSE_MS = 1500;

export interface ViewerRequest { filters?: GameFilters; open?: number; nonce: number }

interface Props {
  run: string;
  options: Snapshot["watch"];
  running: boolean;
  request: ViewerRequest | null;
  /** What a meta entry is ("deck"), for the entry filter. */
  noun?: string;
}

export function GameViewer({ run, options, running, request, noun = "deck" }: Props) {
  const [enabled, setEnabled] = useState(() => localStorage.getItem("rx.watch") !== "0");
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [list, setList] = useState<{ total: number; games: GameSummary[] }>({ total: 0, games: [] });
  const [listError, setListError] = useState<string | null>(null);
  const [auto, setAuto] = useState(true);
  const [game, setGame] = useState<GameDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [ply, setPly] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [finished, setFinished] = useState<number | null>(null);
  const [speed, setSpeed] = useState(8);
  const [live, setLive] = useState<{ enabled: boolean; games: LiveGameInfo[] }>({ enabled: true, games: [] });
  const [follow, setFollow] = useState<number | null>(null);
  const watched = useRef(new Set<number>());
  const loading = useRef<number | null>(null);
  const cardRef = useRef<HTMLElement>(null);
  const active = enabled && !!options;

  // Latest values for callbacks fired by timers and fetches.
  const latest = useRef({ list, auto, follow, playing, game, filters, run });
  latest.current = { list, auto, follow, playing, game, filters, run };

  const loadGame = useCallback(async (i: number, autoplay: boolean) => {
    setPlaying(false);
    loading.current = i;
    try {
      const g = await runsApi.game(latest.current.run, i);
      if (loading.current !== i) return; // superseded
      watched.current.add(i);
      setGame(g);
      setLoadError(null);
      setFinished(null);
      setFollow(null);
      setPly(autoplay ? 0 : g.plies);
      setPlaying(autoplay);
    } catch (e) {
      setLoadError(`Could not load game ${i}: ${(e as Error).message}`);
    } finally {
      if (loading.current === i) loading.current = null;
    }
  }, []);

  /** Auto-play: the first game in the list not yet watched (newest first follows the sweep). */
  const autoNext = useCallback((force = false) => {
    const L = latest.current;
    if (!L.auto || L.follow !== null || (!force && (L.playing || loading.current !== null))) return;
    const g = L.list.games.find((x) => !watched.current.has(x.i)) ?? (force ? L.list.games[0] : undefined);
    if (g) loadGame(g.i, true);
  }, [loadGame]);

  const busy = useRef(false);
  const again = useRef<{ thenAuto: boolean } | null>(null);
  const refreshList = useCallback(async (thenAuto = false) => {
    if (busy.current) { again.current = { thenAuto: thenAuto || !!again.current?.thenAuto }; return; }
    busy.current = true;
    try {
      const body = await runsApi.games(latest.current.run, latest.current.filters, 60);
      latest.current.list = body;
      setList(body);
      setListError(null);
      if (thenAuto || (latest.current.auto && !latest.current.game && loading.current === null)) autoNext(thenAuto);
    } catch (e) {
      setListError(`Could not list games: ${(e as Error).message}`);
    } finally {
      busy.current = false;
      const a = again.current;
      again.current = null;
      if (a) refreshList(a.thenAuto);
    }
  }, [autoNext]);

  // New run: start over.
  useEffect(() => {
    watched.current.clear();
    setGame(null); setPly(0); setPlaying(false); setFollow(null); setList({ total: 0, games: [] }); setFinished(null);
  }, [run]);

  // Filters (or the run, or switching the viewer on): fetch the list; a filter change plays its first game.
  const filtersKey = JSON.stringify(filters);
  const firstLoad = useRef(true);
  useEffect(() => {
    if (!active) return;
    watched.current.clear();
    refreshList(!firstLoad.current);
    firstLoad.current = false;
  }, [run, filtersKey, active, refreshList]);

  // While the sweep runs, keep the list fresh.
  useEffect(() => {
    if (!active || !running) return;
    const t = setInterval(() => refreshList(), LIST_REFRESH_MS);
    return () => clearInterval(t);
  }, [active, running, refreshList]);

  // Playback.
  useEffect(() => {
    if (!playing || !game) return;
    if (ply >= game.plies) { setPlaying(false); setFinished(game.i); return; }
    const t = setTimeout(() => setPly((p) => p + 1), 1000 / speed);
    return () => clearTimeout(t);
  }, [playing, ply, speed, game]);

  // After a game ends in auto-play, pause, then the next one.
  useEffect(() => {
    if (finished === null || !auto || follow !== null) return;
    const t = setTimeout(() => autoNext(), AUTO_PAUSE_MS);
    return () => clearTimeout(t);
  }, [finished, auto, follow, autoNext]);

  // Games in progress.
  const wantLive = active && running && !!options?.liveEnabled;
  useEffect(() => {
    if (!wantLive) { setLive((l) => ({ ...l, games: [] })); setFollow(null); return; }
    let stop = false;
    const poll = async () => {
      if (document.hidden) return;
      try { const l = await runsApi.live(run); if (!stop) setLive(l); } catch { /* server restarting: next poll */ }
    };
    poll();
    const t = setInterval(poll, LIVE_POLL_MS);
    return () => { stop = true; clearInterval(t); };
  }, [wantLive, run]);

  // Requests from the rest of the page ("games" links, the latest-games feed).
  useEffect(() => {
    if (!request || !options) return;
    if (!enabled) { setEnabled(true); localStorage.setItem("rx.watch", "1"); }
    if (request.filters) {
      setFollow(null);
      setAuto(true);
      setFilters({ ...DEFAULT_FILTERS, ...request.filters } as Filters);
    } else if (request.open !== undefined) {
      setAuto(false);
      setFollow(null);
      loadGame(request.open, false);
    }
    cardRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request?.nonce]);

  const stop = () => setPlaying(false);
  const goto = (p: number) => { if (game) setPly(Math.max(0, Math.min(game.plies, p))); };
  const manual = (p: number) => { stop(); setAuto(false); goto(p); };
  const togglePlay = () => {
    if (!game || follow !== null) return;
    if (playing) { stop(); return; }
    if (ply >= game.plies) setPly(0);
    setFinished(null);
    setPlaying(true);
  };

  // Keyboard: ← → Home End, space.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const L = latest.current;
      if (!L.game || L.follow !== null || !active || (e.target as Element)?.closest?.("input, select, textarea")) return;
      const map: Record<string, number> = { ArrowLeft: plyRef.current - 1, ArrowRight: plyRef.current + 1, Home: 0, End: L.game.plies };
      if (e.key === " ") { e.preventDefault(); togglePlayRef.current(); return; }
      if (!(e.key in map)) return;
      e.preventDefault();
      manualRef.current(map[e.key]);
    };
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  }, [active]);
  const plyRef = useRef(ply); plyRef.current = ply;
  const togglePlayRef = useRef(togglePlay); togglePlayRef.current = togglePlay;
  const manualRef = useRef(manual); manualRef.current = manual;

  const setFilter = (k: keyof Filters, v: string) => setFilters((f) => ({ ...f, [k]: v }));
  const toggleEnabled = (on: boolean) => {
    setEnabled(on);
    localStorage.setItem("rx.watch", on ? "1" : "0");
    if (!on) stop();
  };

  const followed = follow !== null ? live.games.find((x) => x.worker === follow) : undefined;
  const players = followed ? followed.job.agents.length : game?.agents.length ?? 2;

  return (
    <section className="card" ref={cardRef}>
      <div className="card-head">
        <h2>Games <span className="muted small">{!options ? "· viewer off (server started with --watch 0)"
          : enabled ? "· watch the sweep's games, or pick any game to replay" : "· hidden: no replay or live requests are made"}</span></h2>
        <label className="ctl check" title="Turn off to stop all replay and live-board requests (e.g. when the app shares cores with a sweep)">
          <input type="checkbox" checked={active} disabled={!options} onChange={(e) => toggleEnabled(e.target.checked)} /> Show games
        </label>
      </div>
      {active && options && (
        <div>
          <h3 className="sub-h">Now playing <span className="muted small">
            {!options.liveEnabled ? "· off for this sweep (it was started with --watch 0)"
              : !running ? "· the sweep is not running; replays are below"
                : !live.games.length ? "· waiting for the sweep's workers…" : "· one board per worker; click one to follow it move by move"}
          </span></h3>
          {live.games.length > 0 && (
            <div className="live-strip">
              {live.games.map((lg) => {
                const view = lg.game.view;
                const cell = view.kind === "grid" ? Math.max(6, Math.floor(104 / Math.max(view.width, view.height))) : 10;
                return (
                  <button key={lg.worker} className={`live-tile${follow === lg.worker ? " sel" : ""}`} title={lg.job.variant}
                    onClick={() => { stop(); setAuto(false); setFollow(lg.worker); }}>
                    <BoardView view={view} cell={cell} labels={false} players={lg.job.agents.length} />
                    <div className="cap">{playersText(lg.job.agents, lg.job.lineup)} · ply {lg.game.ply}</div>
                    <div className="cap">{lg.job.variant}</div>
                  </button>
                );
              })}
            </div>
          )}

          <div className="viewer">
            <div className="viewer-main">
              <div className="board">
                {follow !== null
                  ? (followed ? <BoardView view={followed.game.view} players={players} /> : <div className="empty">Waiting for worker {follow + 1}'s next game…</div>)
                  : game ? <BoardView view={game.views[ply]} players={players} /> : <div className="empty">{run ? "Waiting for a game…" : "No run selected."}</div>}
              </div>
              <div className="controls">
                {([["first", "⏮", "First position (Home)", 0], ["prev", "◀", "Previous ply (←)", ply - 1]] as const).map(([k, label, title, to]) => (
                  <button key={k} disabled={!game || follow !== null} title={title} aria-label={title} onClick={() => manual(to)}>{label}</button>
                ))}
                <button disabled={!game || follow !== null} title="Play / pause (space)" aria-label="Play or pause" onClick={togglePlay}>{playing ? "❚❚" : "▶"}</button>
                <button disabled={!game || follow !== null} title="Next ply (→)" aria-label="Next ply" onClick={() => manual(ply + 1)}>▶|</button>
                <button disabled={!game || follow !== null} title="Final position (End)" aria-label="Final position" onClick={() => game && manual(game.plies)}>⏭</button>
                <label className="ctl">Speed <select value={speed} disabled={follow !== null} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Plies per second">
                  {[1, 2, 4, 8, 16, 40].map((v) => <option key={v} value={v}>{v} ply/s</option>)}
                </select></label>
                <span className="muted small">{follow !== null ? "following a live game · click a list row to go back to replays" : game ? `ply ${ply} / ${game.plies}` : ""}</span>
              </div>
              <figure>
                <figcaption>P(first player wins) <span className="muted small">(calibrated; click to jump · ▲ lead change · ● winner's low point · ┆ decided)</span>
                  {game && follow === null && (
                    <span className="row-gap" style={{ display: "inline-flex", marginLeft: 10 }}>
                      {game.events.decidedPly !== null && game.winner !== null && <button className="btn small" onClick={() => manual(game.events.decidedPly!)} title="Where the winner's win probability stays high from">decided</button>}
                      {game.events.lowPoint && <button className="btn small" onClick={() => manual(game.events.lowPoint!.ply)} title="The eventual winner's worst moment">low point</button>}
                      {game.events.biggestSwing && <button className="btn small" onClick={() => manual(game.events.biggestSwing!.ply)} title="The move that changed the win probability most">biggest swing</button>}
                    </span>
                  )}
                </figcaption>
                <div className="chart">
                  {follow !== null ? <div className="empty">The win-probability strip appears when the game is replayed after it finishes.</div>
                    : game ? <WpStrip game={game} ply={ply} onSeek={manual} /> : null}
                </div>
              </figure>
            </div>
            <div className="viewer-side">
              <GameInfo game={game} followed={follow !== null ? followed ?? null : undefined} follow={follow} error={loadError} run={run} />
              <PlyInfo game={game} ply={ply} followed={follow !== null ? followed ?? null : undefined} />
              <MoveList
                moves={follow !== null ? followed?.game.moves ?? [] : game?.moves ?? []}
                actors={follow !== null ? null : game?.actors ?? null}
                cur={follow !== null ? followed?.game.moves.length ?? 0 : ply}
                onPick={follow !== null ? undefined : manual} />
            </div>
          </div>

          <div className="picker">
            <div className="filters">
              <FilterSelect label="Variant" value={filters.variant} onChange={(v) => setFilter("variant", v)}
                options={[["", "all variants"], ...options.variants.map((name, i) => [String(i), name] as [string, string])]} />
              <FilterSelect label="Stage" value={filters.kind} onChange={(v) => setFilter("kind", v)}
                options={[["", "all stages"], ...options.kinds.map((k) => [k, KIND_LABEL[k] ?? k] as [string, string])]} />
              <FilterSelect label="Agent" value={filters.agent} onChange={(v) => setFilter("agent", v)}
                options={[["", "any agent"], ...options.agents.map((a) => [a, a] as [string, string])]} />
              {!!options.entries?.length && (
                <FilterSelect label={cap(noun)} value={filters.entry} onChange={(v) => setFilter("entry", v)}
                  options={[["", `any ${noun}`], ...options.entries.map((e) => [e, e] as [string, string]),
                    ...(filters.entry.includes("|") ? [[filters.entry, filters.entry.split("|").join(" vs ")] as [string, string]] : [])]} />
              )}
              <FilterSelect label="Ending" value={filters.reason} onChange={(v) => setFilter("reason", v)}
                options={[["", "any ending"], ...options.reasons.map((r) => [r, r] as [string, string])]} />
              <FilterSelect label="Result" value={filters.result} onChange={(v) => setFilter("result", v)}
                options={[["", "any"], ["decisive", "decisive"], ["draw", "draw"]]} />
              <FilterSelect label="Order" value={filters.order} onChange={(v) => setFilter("order", v)} options={Object.entries(options.orders)} />
              <label className="ctl check" title="Play the games in this list one after another; with “Newest first” this follows the sweep">
                <input type="checkbox" checked={auto} onChange={(e) => { setAuto(e.target.checked); if (e.target.checked) { setFollow(null); latest.current.auto = true; latest.current.follow = null; autoNext(true); } }} /> Auto-play list
              </label>
              {Object.entries(filters).some(([k, v]) => v !== DEFAULT_FILTERS[k as keyof Filters]) &&
                <button className="link small" onClick={() => setFilters(DEFAULT_FILTERS)}>clear filters</button>}
            </div>
            <p className="muted small">{listError ?? `${list.total.toLocaleString()} matching game${list.total === 1 ? "" : "s"}${list.total > list.games.length ? ` · showing ${list.games.length}` : ""}${auto ? " · auto-play on" : ""}`}</p>
            <GameList list={list.games} order={filters.order} variants={options.variants} current={follow === null ? game?.i : undefined} watched={watched.current}
              onPick={(i) => { setAuto(false); setFollow(null); loadGame(i, false); }} />
          </div>
        </div>
      )}
    </section>
  );
}

function FilterSelect({ label, value, options, onChange }: { label: string; value: string; options: [string, string][]; onChange: (v: string) => void }) {
  return (
    <label className="ctl">{label}
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([v, l]) => <option key={v} value={v}>{l.length > 60 ? l.slice(0, 59) + "…" : l}</option>)}
      </select>
    </label>
  );
}

function GameList({ list, order, variants, current, watched, onPick }: { list: GameSummary[]; order: string; variants: string[]; current?: number; watched: Set<number>; onPick: (i: number) => void }) {
  const extra = ({ comeback: ["Winner's low", (g: GameSummary) => pct(g.lowPoint)], swings: ["Lead changes", (g: GameSummary) => g.leadChanges ?? "–"], mopup: ["Mop-up plies", (g: GameSummary) => g.mopUp ?? "–"] } as Record<string, [string, (g: GameSummary) => unknown]>)[order];
  return (
    <div className="table-wrap list-wrap">
      <table className="data compact">
        <thead><tr><th className="num">#</th><th>Variant</th><th>Stage</th><th>Players</th><th>Result</th><th className="num">Plies</th><th>Ending</th>{extra && <th className="num">{extra[0]}</th>}</tr></thead>
        <tbody>
          {list.map((g) => (
            <tr key={g.i} className={`pick${current === g.i ? " sel" : ""}${watched.has(g.i) && current !== g.i ? " watched" : ""}`} onClick={() => onPick(g.i)}>
              <td className="num">{g.i}</td>
              <td title={variants[g.variant] ?? ""}>{shortName(variants[g.variant] ?? String(g.variant), 34)}</td>
              <td>{KIND_LABEL[g.kind] ?? g.kind}</td><td>{playersText(g.agents, g.lineup)}</td><td>{resultText(g.winner, g.agents.length)}</td>
              <td className="num">{g.plies}</td><td>{g.reason}</td>{extra && <td className="num">{String(extra[1](g))}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function GameInfo({ game, followed, follow, error, run }: { game: GameDetail | null; followed: LiveGameInfo | null | undefined; follow: number | null; error: string | null; run: string }) {
  if (followed !== undefined) {
    if (!followed) return <div className="game-info"><p className="muted">Waiting for worker {(follow ?? 0) + 1}'s next game…</p></div>;
    const n = followed.job.agents.length;
    return (
      <div className="game-info">
        <h3>{followed.job.variant}</h3>
        <div className="muted">Live · worker {followed.worker + 1} · {KIND_LABEL[followed.job.kind] ?? followed.job.kind} · seed {followed.job.seed}</div>
        {followed.job.agents.map((a, p) => <div className="row" key={p}><SeatDot p={p} /> {seatName(p, n)}: <b>{a}</b>{followed.job.lineup && <> with <b>{followed.job.lineup[p]}</b></>}</div>)}
      </div>
    );
  }
  if (error) return <div className="game-info"><p className="muted">{error}</p></div>;
  if (!game) return <div className="game-info"><p className="muted">{run ? "No game yet. Games appear here as the sweep finishes them." : ""}</p></div>;
  const cal = game.calibration, n = game.agents.length;
  const { brier, brierBase } = cal, kind = KIND_LABEL[game.kind] ?? game.kind;
  return (
    <div className="game-info">
      <h3>{game.variant.name}</h3>
      <div className="muted">Game #{game.i} · {KIND_LABEL[game.kind] ?? game.kind} · seed {game.seed}</div>
      {game.agents.map((a, p) => <div className="row" key={p}><SeatDot p={p} /> {seatName(p, n)}: <b>{a}</b>{game.lineup && <> with <b>{game.lineup[p]}</b></>}{game.winner === p && <> · <b>won</b></>}</div>)}
      <div>{game.winner === null ? "Draw" : "Decided"} by <b>{game.reason}</b> after {game.plies} plies</div>
      {cal.signal === "none"
        ? <div className="muted small">No win-probability signal for this game.</div>
        : brier === null || brierBase === null
          ? <div className="muted small">Not calibrated yet: every {kind} game like this one so far ({cal.games}) has the same winner. The win probability shown is the bot's own guess.</div>
          : <div className="muted small">Win probability calibrated on {cal.games} {kind} games like this one (Brier {brier.toFixed(3)} vs {brierBase.toFixed(3)} constant)
            {!(brier < 0.95 * brierBase) && <> · <b>barely informative here: don't read much into the drama marks</b></>}</div>}
    </div>
  );
}

function PlyInfo({ game, ply, followed }: { game: GameDetail | null; ply: number; followed: LiveGameInfo | null | undefined }) {
  if (followed !== undefined) {
    if (!followed) return <div className="ply-info small" />;
    const a = followed.game.actor, n = followed.job.agents.length, moves = followed.game.moves;
    return (
      <div className="ply-info small">
        Live: ply {followed.game.ply}{moves.length ? <> · last move <b>{moves[moves.length - 1]}</b></> : null}
        {a === null ? " · game over" : a < 0 ? " · chance to move" : ` · ${seatName(a, n)} (${followed.job.agents[a]}) to move`}
        <br /><span className="muted">Fast games update a few times a second, so some plies are skipped here; the replay shows every one.</span>
      </div>
    );
  }
  if (!game) return <div className="ply-info small" />;
  const n = game.agents.length, k = ply;
  if (k === 0) return <div className="ply-info small">Start position. {game.actors.length ? `${seatName(game.actors[0], n) ?? "chance"} to move.` : ""}</div>;
  const a = game.actors[k - 1];
  const who = a < 0 ? "Chance" : `${cap(seatName(a, n) ?? "")} (${game.agents[a]})`;
  const sv = game.searchTrace[k - 1], br = game.branching[k - 1], wp = game.winProb[k - 1];
  const ev = game.events;
  const notes: string[] = [];
  if (ev.leadChanges.includes(k)) notes.push("▲ lead change");
  if (ev.lowPoint && ev.lowPoint.ply === k) notes.push(`● winner's low point (${pct(ev.lowPoint.p)}${ev.lowPoint.comeback ? ": a comeback" : ""})`);
  if (ev.decidedPly === k) notes.push("┆ decided from here");
  if (ev.biggestSwing?.ply === k) notes.push(`biggest swing of the game (${ev.biggestSwing.delta > 0 ? "+" : ""}${Math.round(ev.biggestSwing.delta * 100)} points for the first player)`);
  return (
    <div className="ply-info small">
      Ply {k}: {who} played <b>{game.moves[k - 1]}</b>
      {br !== null && br !== undefined ? ` · ${br} legal moves` : ""}
      {sv !== null && sv !== undefined ? ` · its own estimate ${pct(sv)}` : ""}
      {wp !== undefined && <><br />P(first player wins) {pct(wp)}</>}
      {notes.length > 0 && <> · <b>{notes.join(" · ")}</b></>}
      {k === game.plies && <><br />Game over: {resultText(game.winner, n)} ({game.reason})</>}
    </div>
  );
}

export function MoveList({ moves, actors, cur, onPick }: { moves: string[]; actors: number[] | null; cur: number; onPick?: (ply: number) => void }) {
  const ol = useRef<HTMLOListElement>(null);
  useLayoutEffect(() => {
    const list = ol.current;
    if (!list) return;
    const li = list.querySelector<HTMLLIElement>("li.cur");
    if (li) {
      // Keep the current move visible inside the list without scrolling the page.
      const top = li.offsetTop - list.offsetTop;
      if (top < list.scrollTop || top > list.scrollTop + list.clientHeight - li.offsetHeight) list.scrollTop = top - list.clientHeight / 2;
    } else if (!onPick) list.scrollTop = list.scrollHeight;
  }, [cur, moves.length, onPick]);
  // Columns fit the longest move (long card-game moves), up to a cap; longer ones are cut with a tooltip.
  const longest = moves.reduce((n, m) => Math.max(n, m.length), 0);
  const minCol = Math.min(240, Math.max(118, 52 + 7 * longest));
  return (
    <ol className="moves" aria-label="Moves" ref={ol} style={{ ["--mv-min" as string]: `${minCol}px` }}>
      {moves.map((m, i) => {
        const a = actors?.[i];
        const cls = a === undefined ? "" : a < 0 ? "chance" : `p${a}`;
        return (
          <li key={i} className={i + 1 === cur ? "cur" : ""} onClick={onPick ? () => onPick(i + 1) : undefined} title={m}>
            <span className="n">{i + 1}.</span>{cls && <span className={`dot ${cls}`} />}<span className="mv">{m}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** Win-probability strip: P(first player wins) per ply, events marked, cursor at the current ply. */
export function WpStrip({ game, ply, onSeek }: { game: Pick<GameDetail, "winProb" | "plies" | "events" | "winner">; ply: number; onSeek: (ply: number) => void }) {
  const wp = game.winProb;
  if (!wp.length) return <div className="empty">No win-probability signal for this game.</div>;
  const W = 640, H = 130, L = 36, R = 10, T = 14, B = 22;
  const n = Math.max(1, game.plies);
  const x = (p: number) => L + (p / n) * (W - L - R), y = (p: number) => T + (1 - p) * (H - T - B);
  const ev = game.events;
  const p0 = ev.lowPoint ? (game.winner === 0 ? ev.lowPoint.p : 1 - ev.lowPoint.p) : 0;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Win probability of the first player over the game">
      <rect x={L} y={y(0.6)} width={W - L - R} height={y(0.4) - y(0.6)} fill="var(--wash)" />
      {[0, 0.5, 1].map((t) => <g key={t}><line className={t === 0.5 ? "ref" : "grid"} x1={L} x2={W - R} y1={y(t)} y2={y(t)} /><text x={L - 6} y={y(t) + 4} textAnchor="end">{pct(t)}</text></g>)}
      {plyTicks(n).map((t) => <text key={t} x={x(t)} y={H - 6} textAnchor="middle">{t}</text>)}
      {ev.decidedPly !== null && game.winner !== null && <line className="ev-decided" x1={x(ev.decidedPly)} x2={x(ev.decidedPly)} y1={T} y2={H - B} />}
      <path className="wp-line" d={wp.map((p, i) => `${i ? "L" : "M"}${x(i + 1).toFixed(1)},${y(p).toFixed(1)}`).join(" ")} />
      {ev.leadChanges.map((p) => <path key={p} className="ev-lead" d={`M${x(p) - 5},${T - 2} L${x(p) + 5},${T - 2} L${x(p)},${T + 6} Z`}><title>lead change at ply {p}</title></path>)}
      {ev.lowPoint && <circle className="ev-low" cx={x(ev.lowPoint.ply)} cy={y(p0)} r={ev.lowPoint.comeback ? 5.5 : 4}><title>winner's low point: {pct(ev.lowPoint.p)} at ply {ev.lowPoint.ply}</title></circle>}
      <line className="wp-cursor" x1={x(ply)} x2={x(ply)} y1={T} y2={H - B} />
      <rect className="hit" x={L} y={T} width={W - L - R} height={H - T - B} style={{ cursor: "pointer" }}
        onClick={(e) => onSeek(Math.round(((svgX(e, W) - L) / (W - L - R)) * n))} />
    </svg>
  );
}
