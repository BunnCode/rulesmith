import { useEffect, useMemo, useRef, useState } from "react";
import { agentFromSpec } from "../../agents/agents.js";
import { results as resultsOf, winnerOf, type AnyGame, type CardRef, type Outcome } from "../../core/game.js";
import { getFamily } from "../../games/registry.js";
import { HUMAN, type Playtest, type Rating } from "../../sim/playtest.js";
import { viewOf } from "../../sim/replay.js";
import { libraryApi, type RulesetEntry } from "../lib/api.js";
import { validateRules } from "../lib/engine.js";
import { pct } from "../lib/format.js";
import { href, type Route } from "../lib/router.js";
import { BoardView } from "../ui/BoardView.js";
import { CardArt } from "../ui/CardArt.js";
import { Card, ErrorBox, Seg, SeatDot, useLoad, useTicker } from "../ui/common.js";
import { MoveList } from "../runs/GameViewer.js";
import type { BotReply, BotRequest } from "./bot.worker.js";
import { firstLineup, remember } from "./lineup.js";
import {
  askedInSecret, choicesAt, cardKey, clickCell, clickGroup, clickModel, clickOnCard, current, groupAt, groupTargets, logOf, moveByText, playDeclaration, playMove, startLine, toggle, undoLine,
  type Choice, type Line,
} from "./session.js";

/**
 * Play any ruleset: each seat is a person (hot-seat) or a bot. Bots think in a Web Worker.
 * Chance comes from the seed (one stream per ply, so undo never rerolls). People move by
 * clicking the board (`Game.moveAnchors`) or from the move list. Hidden cards stay hidden
 * from whoever is not holding them. Where a ruleset has several decks, each seat's deck is
 * picked here too, for these games only (`Family.seating`). After a game, a quick rating is saved with the game
 * record to playtests/<family>.jsonl: over time this shows which metrics track what
 * players enjoy.
 *
 * Route: #/play?family=…&ruleset=…[&draft=1] (draft = unsaved edits handed over by the
 * ruleset editor through sessionStorage "rx.playDraft").
 */

export function PlayPage({ route }: { route: Route }) {
  const family = route.query.get("family") ?? "";
  const name = route.query.get("ruleset") ?? "";
  const draft = route.query.get("draft") === "1";
  if (!family || !name) return <Chooser />;
  return <Loader key={`${family}/${name}/${draft}`} family={family} name={name} draft={draft} />;
}

function Chooser() {
  const [lib, error] = useLoad(() => libraryApi.list(), []);
  const byFamily = useMemo(() => {
    const m = new Map<string, RulesetEntry[]>();
    for (const r of lib?.rulesets ?? []) if (!r.error) m.set(r.family, [...(m.get(r.family) ?? []), r]);
    return m;
  }, [lib]);
  return (
    <Card title="Play" note="pick a ruleset; seats, bots and the seed are set on the next screen">
      {error ? <ErrorBox error={error} /> : !lib ? <p className="muted">Loading…</p> : (
        <div className="preview-grid">
          {[...byFamily].map(([f, list]) => (
            <div key={f}>
              <h3 className="sub-h">{f}</h3>
              <div className="side-list">
                {list.map((r) => <a key={r.name} href={href("play", { family: f, ruleset: r.name })}>{r.name}<span className="tag">{r.preset ? "preset" : ""}</span></a>)}
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

function Loader({ family, name, draft }: { family: string; name: string; draft: boolean }) {
  const [data, error] = useLoad(async () => {
    if (draft) {
      const raw = sessionStorage.getItem("rx.playDraft");
      const d = raw ? JSON.parse(raw) as { family: string; name: string; rules: Record<string, unknown> } : null;
      if (d && d.family === family && d.name === name) return { rules: d.rules, draft: true };
    }
    const r = await libraryApi.ruleset(family, name);
    return { rules: r.rules, draft: false };
  }, [family, name, draft]);
  const v = useMemo(() => (data ? validateRules(family, data.rules) : null), [data, family]);
  if (error) return <Card title="Play"><ErrorBox error={error} /></Card>;
  if (!data || !v) return <Card title="Play"><p className="muted">Loading…</p></Card>;
  if (!v.game) {
    return (
      <Card title={`Play · ${name}`}>
        <ErrorBox error={v.engineError ?? v.issues.map((i) => `${i.path.join(".") || "(ruleset)"}: ${i.message}`).join("\n")} />
        <p><a href={href("rulesets", family, name)}>Open it in the editor</a></p>
      </Card>
    );
  }
  return <CardArt family={family} ruleset={name}><Session family={family} name={name} rules={data.rules} parsed={v.parsed} draft={data.draft} /></CardArt>;
}

/** Bot choices offered in the seat menus (any agent spec can be typed under "other"). */
const BOTS = ["random", "greedy", "ab1", "ab2", "ab3", "ab4", "mcts300", "mcts1000", "ismcts100", "ismcts300", "ismcts1000", "perfect"];
const SPEED = { fast: 0, normal: 600, slow: 1500 } as const;
type Speed = keyof typeof SPEED;

const newSeed = () => crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000;
const seatLabel = (p: number) => `P${p + 1}`;

function defaultSeats(family: string, n: number): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(`rx.play.seats.${family}`) ?? "null") as string[] | null;
    if (Array.isArray(saved) && saved.length === n) return saved;
  } catch { /* ignore */ }
  const bot = getFamily(family).quickCheck.selfPlay[0] ?? "random";
  return Array.from({ length: n }, (_, i) => (i === 0 ? HUMAN : bot));
}

/** A picked lineup is remembered per saved ruleset; unsaved edits always start with their own. */
const lineupKey = (family: string, name: string) => `rx.play.lineup.${family}/${name}`;
function savedLineup(family: string, name: string): unknown {
  try { return JSON.parse(localStorage.getItem(lineupKey(family, name)) ?? "null"); } catch { return null; }
}

/** The game on the table: the ruleset with the picked decks. */
interface Table { lineup: string[] | null; rules: Record<string, unknown>; game: AnyGame }
function tableOf(family: string, rules: Record<string, unknown>, lineup: string[] | null): Table {
  const fam = getFamily(family), seated = lineup ? fam.seating!.seat(rules, lineup) : rules;
  return { lineup, rules: seated, game: fam.create(fam.schema.parse(seated)) };
}

function outcomeText(o: Outcome, game: AnyGame): string {
  const r = resultsOf(o, game.teams);
  const top = r.flatMap((v, i) => (v === 1 ? [seatLabel(i)] : []));
  if (top.length) return `${top.join(" + ")} win${top.length === 1 ? "s" : ""}`;
  if (r.every((v) => v === r[0])) return "Draw";
  return `Shared result: ${r.map((v, i) => `${seatLabel(i)} ${pct(v)}`).join(", ")}`;
}

function specError(spec: string): string | null {
  if (spec === HUMAN) return null;
  try { agentFromSpec(spec); return null; } catch (e) { return (e as Error).message; }
}

interface SessionProps { family: string; name: string; rules: Record<string, unknown>; parsed: unknown; draft: boolean }

function Session({ family, name, rules: ruleset, parsed, draft }: SessionProps) {
  const seating = getFamily(family).seating;
  /** The decks picked for the next game; `table` holds those of the game being played. */
  const [lineup, setLineup] = useState(() => (seating ? firstLineup(seating, parsed, draft ? null : savedLineup(family, name)) : null));
  const [table, setTable] = useState(() => tableOf(family, ruleset, lineup));
  const { rules, game } = table;
  const [seats, setSeats] = useState(() => defaultSeats(family, game.numPlayers));
  const [seed, setSeed] = useState(newSeed);
  const [seedText, setSeedText] = useState(String(seed));
  const [line, setLine] = useState<Line>(() => startLine(game, seed));
  const [selected, setSelected] = useState<number | null>(null);
  const [pending, setPending] = useState<Choice[] | null>(null);
  /** Cards clicked so far for a move that needs several clicks (attacker, then target). */
  const [picked, setPicked] = useState<CardRef[]>([]);
  /** Attackers or blockers chosen so far, to be declared together, and a card of them that waits for its target. */
  const [chosen, setChosen] = useState<Choice[]>([]);
  const [first, setFirst] = useState<CardRef | null>(null);
  const [undos, setUndos] = useState(0);
  const [startedAt, setStartedAt] = useState(Date.now);
  const [endedAt, setEndedAt] = useState<number | null>(null);
  const [thinking, setThinking] = useState<{ seat: number; spec: string; since: number } | null>(null);
  const [botError, setBotError] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [speed, setSpeed] = useState<Speed>("normal");
  const [showAll, setShowAll] = useState(false);
  const [showEval, setShowEval] = useState(false);
  const [revealed, setRevealed] = useState<number | null>(null);
  const [filter, setFilter] = useState("");
  const [saveState, setSaveState] = useState<{ kind: "saved"; index: number } | { kind: "discarded" } | null>(null);

  const s = current(line);
  const actor = game.actor(s);
  const outcome = game.outcome(s);
  const humans = seats.flatMap((x, i) => (x === HUMAN ? [i] : []));
  const humanSet = useMemo(() => new Set(humans), [humans.join(",")]);
  const humanToAct = typeof actor === "number" && seats[actor] === HUMAN;
  const seatErrors = seats.map(specError);

  useEffect(() => { localStorage.setItem(`rx.play.seats.${family}`, JSON.stringify(seats)); }, [family, seats]);
  useEffect(() => { if (outcome && endedAt === null) setEndedAt(Date.now()); }, [outcome !== null]);

  // ---- bots ---------------------------------------------------------------------------
  const workerRef = useRef<Worker | null>(null);
  const reqId = useRef(0);
  const getWorker = () => (workerRef.current ??= new Worker(new URL("./bot.worker.ts", import.meta.url), { type: "module" }));
  useEffect(() => () => workerRef.current?.terminate(), []);

  const hidden = !!game.observe && !showAll && humans.length > 0 && !outcome;
  const lastHuman = [...line.actors].reverse().find((a) => humanSet.has(a));
  const viewer = hidden ? (humanToAct ? (actor as number) : (lastHuman ?? humans[0])) : undefined;
  const secret = useMemo(() => askedInSecret(game, s, viewer), [line, viewer]);

  useEffect(() => {
    // A secret question is answered even while bots are paused: a halt with nothing to do would tell that one was asked.
    if (typeof actor !== "number" || seats[actor] === HUMAN || (paused && (!secret || botError)) || seatErrors[actor]) return;
    const spec = seats[actor], seat = actor, id = ++reqId.current, since = performance.now();
    const w = getWorker();
    let answered = false, timer: number | undefined;
    setThinking({ seat, spec, since });
    const onMessage = (e: MessageEvent<BotReply>) => {
      const r = e.data;
      if (r.id !== id) return;
      answered = true;
      if ("error" in r) { setThinking(null); setBotError(`${seatLabel(seat)} (${spec}): ${r.error}`); setPaused(true); return; }
      timer = window.setTimeout(() => {
        setThinking(null);
        setLine((l) => (l === line ? playMove(l, game, moveByText(game, current(l), r.move), seed) : l));
      }, secret ? 0 : Math.max(0, SPEED[speed] - (performance.now() - since)));
    };
    w.addEventListener("message", onMessage);
    w.postMessage({ id, family, rules, moves: line.texts, spec, seat, seed } satisfies BotRequest);
    return () => {
      w.removeEventListener("message", onMessage);
      clearTimeout(timer);
      setThinking(null);
      // A bot still thinking about a position that is gone: stop it rather than wait for it.
      if (!answered) { w.terminate(); workerRef.current = null; }
    };
  }, [line, seats.join(","), paused, speed]);

  // ---- people -------------------------------------------------------------------------
  const cover = hidden && humans.length > 1 && humanToAct && revealed !== actor;
  const group = useMemo(() => (humanToAct ? groupAt(game, s) : null), [line, humanToAct]);
  const choices = useMemo(() => {
    const all = humanToAct ? choicesAt(game, s) : [], own = new Set(group ? [...group.parts, ...(group.none ? [group.none] : [])].map((c) => c.text) : []);
    return all.filter((c) => !own.has(c.text));
  }, [line, humanToAct, group]);
  useEffect(() => { setChosen([]); setFirst(null); }, [line]);
  const model = clickModel(choices, selected, picked);
  if (group) for (const k of groupTargets(group.parts, first)) model.cardTargets.add(k);
  const declareGroup = () => setLine((l) => playDeclaration(l, game, chosen, seed));
  const view = useMemo(() => viewOf(game, s, line.played[line.played.length - 1], viewer), [line, viewer]);

  const play = (c: Choice) => {
    setLine((l) => playMove(l, game, c.move, seed));
    setSelected(null);
    setPending(null);
    setPicked([]);
  };
  const resolve = (moves: Choice[]) => (moves.length === 1 ? play(moves[0]) : moves.length ? setPending(moves) : undefined);
  const onCell = (cell: number) => {
    const r = clickCell(choices, selected, cell);
    if (r.kind === "moves") resolve(r.moves);
    else if (r.kind === "select") { setSelected(r.cell); setPending(null); }
    else { setSelected(null); setPending(null); }
  };
  const onCard = (zone: number, index: number) => {
    const g = group && !picked.length ? clickGroup(group.parts, chosen, first, { zone, index }) : null;
    if (g) { setChosen(g.chosen); setFirst(g.first); setPending(null); return; }
    setFirst(null);
    const r = clickOnCard(choices, picked, { zone, index });
    setSelected(null);
    setPicked(r.picked);
    if (!r.picked.length && r.complete.length === 1) play(r.complete[0]);
    else setPending(r.complete.length ? r.complete : null);
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { setSelected(null); setPending(null); setPicked([]); setFirst(null); } };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);

  const restart = (sd: number, decks = lineup) => {
    const next = decks?.join("\n") === table.lineup?.join("\n") ? table : tableOf(family, ruleset, decks);
    setTable(next);
    setSeed(sd);
    setSeedText(String(sd));
    setLine(startLine(next.game, sd));
    setSelected(null); setPending(null); setPicked([]); setFilter(""); setUndos(0); setStartedAt(Date.now()); setEndedAt(null);
    setBotError(null); setPaused(false); setRevealed(null); setSaveState(null);
  };
  const undo = () => {
    const back = undoLine(line, humanSet, game);
    if (!back) return;
    setLine(back);
    setUndos((u) => u + 1);
    setSelected(null); setPending(null); setPicked([]); setEndedAt(null); setSaveState(null); setBotError(null);
  };
  const setSeat = (i: number, spec: string) => setSeats((xs) => xs.map((x, j) => (j === i ? spec : x)));

  /** A picked deck is dealt at once, unless that would throw away a game in which a person has moved. */
  const underWay = line.actors.some((a) => humanSet.has(a));
  const setDeck = (i: number, deck: string) => {
    const next = lineup!.map((x, j) => (j === i ? deck : x));
    setLineup(next);
    if (!draft) localStorage.setItem(lineupKey(family, name), JSON.stringify(remember(seating!, parsed, next)));
    if (!underWay) restart(seed, next);
  };
  const decks = seating ? seating.entries(parsed) : [];
  const waiting = lineup?.some((x, i) => x !== table.lineup![i]);

  const save = async (rating: Rating | null, note: string) => {
    const o = outcome!;
    const p: Playtest = {
      format: 1, family, ruleset: draft ? `${name} (draft)` : name, rules, seats, seed,
      playedAt: new Date(startedAt).toISOString(),
      durationSec: Math.round(((endedAt ?? Date.now()) - startedAt) / 100) / 10,
      undos,
      record: {
        moves: line.texts, actors: line.actors, plies: line.texts.length,
        scores: o.scores, results: resultsOf(o, game.teams), winner: winnerOf(o, game.teams), reason: o.reason,
      },
      rating,
      ...(note.trim() ? { note: note.trim() } : {}),
    };
    const r = await libraryApi.addPlaytest(p);
    setSaveState({ kind: "saved", index: r.index });
  };

  useTicker(200, thinking !== null);
  const evalNow = showEval && game.evaluate && (!game.observe || showAll) && !outcome ? game.evaluate(s) : null;
  const log = useMemo(() => logOf(line, game, viewer), [line, viewer]);
  const shown = filter ? choices.filter((c) => c.text.toLowerCase().includes(filter.toLowerCase())) : choices;

  let status: string, dot = typeof actor === "number" && !outcome ? actor : null;
  if (outcome) status = `Game over · ${outcomeText(outcome, game)} (${outcome.reason})`;
  else if (botError) status = "Stopped: a bot failed";
  else if (thinking) status = `${seatLabel(thinking.seat)} (${thinking.spec}) is thinking… ${((performance.now() - thinking.since) / 1000).toFixed(1)} s`;
  else if (humanToAct) status = `${seatLabel(actor as number)} to move${humans.length === 1 ? " (you)" : ""}`;
  else if (paused) status = "Paused";
  else status = typeof actor === "number" && seatErrors[actor] ? `${seatLabel(actor)}: fix the bot spec` : "…";
  // While somebody is asked in secret, what was there before stays.
  const lastStatus = useRef({ status, dot });
  if (secret && !botError) ({ status, dot } = lastStatus.current);
  else lastStatus.current = { status, dot };

  return (
    <>
      <Card
        title={<>Play · {name} <span className="muted small">· {family}{draft ? " · unsaved edits from the editor" : ""}</span></>}
        right={<a className="btn" href={href("rulesets", family, name)}>Edit ruleset</a>}
      >
        <div className="row-gap" style={{ alignItems: "flex-start", gap: 24 }}>
          <div className="seats">
            {seats.map((spec, i) => (
              <SeatRow key={i} seat={i} spec={spec} error={seatErrors[i]} onChange={(v) => setSeat(i, v)} team={game.teams?.findIndex((t) => t.includes(i))}
                pick={lineup && decks.length > 1 ? { noun: seating!.noun, entries: decks, value: lineup[i], onChange: (v) => setDeck(i, v) } : undefined} />
            ))}
            {waiting && <span className="muted small" style={{ gridColumn: "1 / -1" }} role="status">The new {seating!.noun}s are dealt when you click New game or Restart.</span>}
          </div>
          <div className="seats">
            <span>Seed</span>
            <span className="row-gap">
              <input className="in num" value={seedText} onChange={(e) => setSeedText(e.target.value)} aria-label="Seed" />
              <button className="btn" disabled={!/^\d+$/.test(seedText)} onClick={() => restart(Number(seedText))} title="Start again with this seed (same deals and dice)">Restart</button>
              <button className="btn primary" onClick={() => restart(newSeed())}>New game</button>
            </span>
            <span>Bot speed</span>
            <Seg label="Bot speed" value={speed} onChange={setSpeed} options={[{ id: "fast", label: "fast" }, { id: "normal", label: "normal" }, { id: "slow", label: "slow" }]} />
            <span>Show</span>
            <span className="row-gap">
              {game.observe && <label className="ctl"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> all cards</label>}
              {game.evaluate && <label className="ctl"><input type="checkbox" checked={showEval} onChange={(e) => setShowEval(e.target.checked)} /> bot evaluation</label>}
            </span>
          </div>
        </div>
      </Card>

      <Card>
        <div className={`play${view.kind === "zones" ? " cards" : ""}`}>
          <div className="board" style={view.kind === "grid" ? { maxWidth: Math.round((view.width + 0.4) * 84) } : undefined}>
            {cover
              ? (
                <div className="notice" style={{ display: "grid", placeItems: "center", minHeight: 240, gap: 10 }}>
                  <div style={{ fontSize: 15, fontWeight: 600 }}>{seatLabel(actor as number)}'s turn</div>
                  <div className="muted small">Hand the device to {seatLabel(actor as number)}; the others look away.</div>
                  <button className="btn primary" onClick={() => setRevealed(actor as number)}>Show {seatLabel(actor as number)}'s cards</button>
                </div>
              )
              : (
                <BoardView view={view} players={game.numPlayers} cell={56}
                  interact={humanToAct ? { selected, targets: model.targets, clickable: model.clickable, onCell, cardTargets: model.cardTargets, cardPicked: new Set([...picked, ...chosen.map((c) => c.anchors.card!), ...(first ? [first] : [])].map(cardKey)), onCard } : undefined} />
              )}
          </div>
          <div style={{ display: "grid", gap: 10, alignContent: "start" }}>
            <div className={`status-line${outcome ? " over" : ""}`}>
              {dot !== null && <><SeatDot p={dot} /> </>}{status}
              {outcome && <div className="muted small" style={{ fontWeight: 400 }}>scores {outcome.scores.join(" · ")} · {line.texts.length} plies · {undos} undo{undos === 1 ? "" : "s"}</div>}
            </div>
            {botError && <div className="errors">{botError} <button className="link" onClick={() => { setBotError(null); setPaused(false); }}>retry</button></div>}
            {evalNow && <div className="small">Bot evaluation: {evalNow.map((v, i) => <span key={i} style={{ marginRight: 10 }}><SeatDot p={i} /> {pct(v)}</span>)}</div>}
            <div className="row-gap">
              <button className="btn" disabled={!undoLine(line, humanSet, game)} onClick={undo} title="Take back your last move (and the replies after it)">Undo</button>
              {seats.some((x) => x !== HUMAN) && !outcome && (
                <button className="btn" title={paused ? undefined : "Stops the bots before their own moves. A bot may still answer yours."}
                  onClick={() => { setPaused((p) => !p); setBotError(null); }}>{paused ? "Resume bots" : "Pause bots"}</button>
              )}
              {selected !== null && <span className="muted small">piece picked up: click a target, or Esc</span>}
              {picked.length > 0 && <span className="muted small">card picked: click a target, or Esc</span>}
            </div>
            {pending && (
              <div className="notice">
                <div className="small" style={{ marginBottom: 6 }}>Which move?</div>
                <div className="movebuttons">{pending.map((c) => <button key={c.text} className="hl" onClick={() => play(c)}>{c.text}</button>)}</div>
              </div>
            )}
            {humanToAct && !cover && group && (
              <div className="notice">
                <div className="small" style={{ marginBottom: 6 }}>
                  {first ? `Now click what it should ${group.verb}.` : `Click all cards that should ${group.verb}, in any order. They ${group.verb} together.`}
                </div>
                <div className="movebuttons" style={{ marginBottom: 8 }}>
                  {group.parts.map((c) => {
                    const on = chosen.some((x) => x.text === c.text);
                    return <button key={c.text} className={on ? "on" : ""} aria-pressed={on} onClick={() => { setFirst(null); setChosen((xs) => toggle(xs, c)); }}>{c.text}</button>;
                  })}
                </div>
                <div className="row-gap">
                  <button className="btn primary" disabled={!chosen.length} onClick={declareGroup}>Declare {chosen.length} {group.verb}er{chosen.length === 1 ? "" : "s"}</button>
                  {group.none && <button className="btn" onClick={() => play(group.none!)}>Don't {group.verb}</button>}
                  {chosen.length > 0 && <button className="link" onClick={() => { setChosen([]); setFirst(null); }}>clear</button>}
                </div>
              </div>
            )}
            {humanToAct && !cover && choices.length > 0 && (
              <div>
                <div className="row-gap" style={{ marginBottom: 4 }}>
                  <span className="small muted">{choices.length} legal move{choices.length === 1 ? "" : "s"}{model.unanchored.length ? ` (${model.unanchored.map((c) => c.text).join(", ")} only from this list)` : ""}</span>
                  {choices.length > 30 && <input className="in" style={{ width: 120 }} placeholder="filter" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter moves" />}
                </div>
                <div className="movebuttons">{shown.map((c) => <button key={c.text} onClick={() => play(c)}>{c.text}</button>)}</div>
              </div>
            )}
            {outcome && humans.length > 0 && (
              saveState?.kind === "saved"
                ? <div className="errors ok">Saved to <code>playtests/{family}.jsonl</code> (game {saveState.index + 1}). <a href={href("playtests", { family })}>See playtests</a></div>
                : saveState?.kind === "discarded"
                  ? <div className="muted small">Not saved. <button className="link" onClick={() => setSaveState(null)}>rate it after all</button></div>
                  : <RatePanel onSave={save} onDiscard={() => setSaveState({ kind: "discarded" })} />
            )}
            <div>
              <h3 className="sub-h">Moves</h3>
              {cover && game.logText
                ? <p className="muted small">Shown together with the cards.</p>
                : <MoveList moves={log.texts} actors={log.actors} cur={log.texts.length} />}
            </div>
          </div>
        </div>
      </Card>
    </>
  );
}

interface Pick { noun: string; entries: string[]; value: string; onChange: (v: string) => void }

function SeatRow({ seat, spec, error, onChange, team, pick }: { seat: number; spec: string; error: string | null; onChange: (v: string) => void; team?: number; pick?: Pick }) {
  const known = spec === HUMAN || BOTS.includes(spec);
  const [other, setOther] = useState(!known);
  return (
    <>
      <span><SeatDot p={seat} /> {seatLabel(seat)}{team !== undefined && team >= 0 ? <span className="muted small"> · team {team + 1}</span> : null}</span>
      <span className="row-gap">
        <select className="in" value={other ? "other" : spec} aria-label={`Seat ${seat + 1}`}
          onChange={(e) => {
            if (e.target.value === "other") { setOther(true); return; }
            setOther(false);
            onChange(e.target.value);
          }}>
          <option value={HUMAN}>person</option>
          {BOTS.map((b) => <option key={b} value={b}>bot: {b}</option>)}
          <option value="other">bot: other spec…</option>
        </select>
        {other && <input className={`in${error ? " bad" : ""}`} style={{ width: 130 }} value={spec} onChange={(e) => onChange(e.target.value.trim())} placeholder="e.g. mcts500r0" aria-label="Agent spec" />}
        {error && <span className="ferr small" title={error}>unknown spec</span>}
        {pick && (
          <select className="in" value={pick.value} aria-label={`Seat ${seat + 1} ${pick.noun}`} title={`The ${pick.noun} that ${seatLabel(seat)} plays, in your games here only`} onChange={(e) => pick.onChange(e.target.value)}>
            {pick.entries.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        )}
      </span>
    </>
  );
}

const RATE_HINTS = {
  fun: "Would you play it again?",
  tension: "Was the outcome in doubt until late?",
  agency: "Did your decisions decide the game (vs luck or the obvious move)?",
} as const;

function RatePanel({ onSave, onDiscard }: { onSave: (r: Rating | null, note: string) => Promise<void>; onDiscard: () => void }) {
  const [r, setR] = useState<Partial<Rating>>({});
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const complete = r.fun && r.tension && r.agency;
  const go = async (rating: Rating | null) => {
    setBusy(true); setError(null);
    try { await onSave(rating, note); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return (
    <div className="notice" style={{ background: "var(--surface-1)" }}>
      <div style={{ fontWeight: 650 }}>Rate this game <span className="muted small" style={{ fontWeight: 400 }}>(10 seconds; saved with the game for later comparison with the metrics)</span></div>
      {(Object.keys(RATE_HINTS) as (keyof Rating)[]).map((k) => (
        <div className="rate-row" key={k}>
          <span style={{ fontWeight: 600 }}>{k[0].toUpperCase() + k.slice(1)}</span>
          <span className="opts">
            {[1, 2, 3, 4, 5].map((v) => <button key={v} className={r[k] === v ? "on" : ""} onClick={() => setR((x) => ({ ...x, [k]: v }))} aria-label={`${k} ${v}`}>{v}</button>)}
          </span>
          <span className="hint">{RATE_HINTS[k]}</span>
        </div>
      ))}
      <textarea className="in" style={{ width: "100%", minHeight: 48 }} placeholder="Note (optional): what stood out?" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} />
      <div className="row-gap" style={{ marginTop: 8 }}>
        <button className="btn primary" disabled={!complete || busy} onClick={() => go(r as Rating)}>Save</button>
        <button className="btn" disabled={busy} onClick={() => go(null)} title="Keep the game record without a rating">Save without rating</button>
        <button className="btn" disabled={busy} onClick={onDiscard}>Don't save</button>
      </div>
      <ErrorBox error={error} />
    </div>
  );
}
