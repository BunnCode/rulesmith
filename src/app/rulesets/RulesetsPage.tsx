import { useEffect, useMemo, useState } from "react";
import { DEFAULT_MAX_PLIES } from "../../core/game.js";
import { getFamily } from "../../games/registry.js";
import { libraryApi, type LibraryList, type RulesetEntry } from "../lib/api.js";
import { jsonSchemaOf, sampleStart, sanityCheck, validateRules, type Sanity } from "../lib/engine.js";
import { ago } from "../lib/format.js";
import { issuesByPath, pathKey } from "../lib/paths.js";
import { href, navigate, type Route } from "../lib/router.js";
import { viewOf } from "../../sim/replay.js";
import { BoardView } from "../ui/BoardView.js";
import { Card, ErrorBox, Tabs, useLoad } from "../ui/common.js";
import { QuickCheck } from "../ui/QuickCheck.js";
import type { RuleProfile } from "../../core/profile.js";
import { ActivationPanel } from "./ActivationPanel.js";
import { PiecePreview } from "./PiecePreview.js";
import { ProfilePanel } from "./ProfilePanel.js";
import { SchemaForm } from "./SchemaForm.js";

/**
 * Rulesets: the library (built-in presets + rulesets/<family>/<name>.json) and an editor
 * generated from the family's schema, with a JSON view, validation on every change, a
 * start-position preview, quick conformance checks, and one-click Play and Quick check.
 *
 *   #/rulesets                       library
 *   #/rulesets/<family>/<name>       edit (presets are read-only: "Save as" makes a copy)
 */
export function RulesetsPage({ route }: { route: Route }) {
  const [family, name] = [route.path[1], route.path[2]];
  const [lib, libError, reload] = useLoad(() => libraryApi.list(), []);
  return (
    <div className="layout-side">
      <section className="card">
        <h2 style={{ marginBottom: 6 }}>Library</h2>
        <ErrorBox error={libError} />
        {lib && <Side lib={lib} family={family} name={name} />}
      </section>
      <div style={{ display: "grid", gap: 16, minWidth: 0 }}>
        {family && name
          ? <Editor key={`${family}/${name}`} family={family} name={name} onSaved={reload} lib={lib} />
          : <Card title="Rulesets">
              <p>Pick a ruleset on the left. Built-in presets are read-only: change one and use <b>Save as</b> to make your own copy in <code>rulesets/&lt;family&gt;/&lt;name&gt;.json</code>.</p>
              <p className="muted">Every change is validated against the family's schema (the same one the CLI and sweeps use). From the editor you can <b>Play</b> the ruleset against bots, or run a <b>Quick check</b>: a sweep that flags balance problems against a design brief and re-tests them on fresh seeds.</p>
            </Card>}
      </div>
    </div>
  );
}

function Side({ lib, family, name }: { lib: LibraryList; family?: string; name?: string }) {
  const byFamily = new Map<string, RulesetEntry[]>();
  for (const r of lib.rulesets) byFamily.set(r.family, [...(byFamily.get(r.family) ?? []), r]);
  return (
    <div className="side-list">
      {[...byFamily].map(([f, list]) => (
        <div key={f}>
          <div className="grp" title={getFamily(f).description}>{f}</div>
          {list.map((r) => (
            <a key={r.name} href={href("rulesets", f, r.name)} className={f === family && r.name === name ? "on" : ""} title={r.error ?? r.title}>
              <span>{r.name}</span>
              <span className={r.error ? "tag bad" : "tag"}>{r.error ? "invalid" : r.preset ? "preset" : r.mtime ? ago(r.mtime) : ""}</span>
            </a>
          ))}
        </div>
      ))}
    </div>
  );
}

const draftKey = (family: string, name: string) => `rx.draft.${family}.${name}`;

function Editor({ family, name, onSaved, lib }: { family: string; name: string; onSaved: () => void; lib?: LibraryList }) {
  const [loaded, loadError] = useLoad(() => libraryApi.ruleset(family, name), [family, name]);
  const [draft, setDraft] = useState<unknown>(undefined);
  const [saved, setSaved] = useState("");
  const [restored, setRestored] = useState(false);
  const [tab, setTab] = useState<"form" | "json">("form");
  const [jsonText, setJsonText] = useState("");
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [saveAs, setSaveAs] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [sanity, setSanity] = useState<Sanity | null>(null);
  const [profile, setProfile] = useState<{ profile: RuleProfile | null; error: string | null } | null>(null);

  // Load (and restore unsaved changes kept in this browser tab).
  useEffect(() => {
    if (!loaded) return;
    const text = JSON.stringify(loaded.rules);
    setSaved(text);
    const kept = sessionStorage.getItem(draftKey(family, name));
    if (kept && kept !== text) { setDraft(JSON.parse(kept)); setRestored(true); } else setDraft(loaded.rules);
    setSaveAs(loaded.preset ? `my-${name}` : `${name}-copy`);
  }, [loaded, family, name]);

  const dirty = draft !== undefined && JSON.stringify(draft) !== saved;
  useEffect(() => {
    if (draft === undefined) return;
    if (dirty) sessionStorage.setItem(draftKey(family, name), JSON.stringify(draft));
    else sessionStorage.removeItem(draftKey(family, name));
  }, [draft, dirty, family, name]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [dirty]);

  const v = useMemo(() => (draft === undefined ? null : validateRules(family, draft)), [family, draft]);
  const errors = useMemo(() => issuesByPath(v?.issues ?? []), [v]);
  const schema = useMemo(() => jsonSchemaOf(family, draft), [family, draft]);
  const start = useMemo(() => {
    if (!v?.game) return null;
    try { return { ...sampleStart(v.game), error: null }; } catch (e) { return { state: null, chancePlies: 0, error: (e as Error).message }; }
  }, [v]);

  // Random playouts after edits settle (does every game end? are move texts unique?).
  useEffect(() => {
    setSanity(null);
    if (!v?.game) return;
    const game = v.game;
    const t = setTimeout(() => { try { setSanity(sanityCheck(game, 6)); } catch (e) { setSanity({ games: [], capped: 0, collisions: [`playout crashed: ${(e as Error).message}`], ms: 0 }); } }, 700);
    return () => clearTimeout(t);
  }, [v]);

  // The rule profile (what the rules imply without play), also after edits settle.
  const profiler = getFamily(family).profile;
  useEffect(() => {
    setProfile(null);
    if (!v?.game || !profiler) return;
    const rules = v.parsed;
    const t = setTimeout(() => {
      try { setProfile({ profile: profiler(rules), error: null }); } catch (e) { setProfile({ profile: null, error: (e as Error).message }); }
    }, 900);
    return () => clearTimeout(t);
  }, [v, profiler]);

  // The saved version, and the top-level fields the edits changed (for the activation probe).
  const savedRules = useMemo(() => (saved ? JSON.parse(saved) as Record<string, unknown> : null), [saved]);
  const changed = useMemo(() => {
    if (!savedRules || !v?.parsed) return [];
    const base = savedRules, cur = draft as Record<string, unknown>;
    return [...new Set([...Object.keys(base), ...Object.keys(cur ?? {})])].filter((k) => JSON.stringify(base[k]) !== JSON.stringify(cur?.[k]));
  }, [savedRules, draft, v]);

  if (loadError) return <Card title={`${family} / ${name}`}><ErrorBox error={loadError} /></Card>;
  if (!loaded || draft === undefined || !v) return <Card title={`${family} / ${name}`}><p className="muted">Loading…</p></Card>;

  const preset = loaded.preset;
  const valid = !v.issues.length && !v.engineError;
  const save = async (as?: string) => {
    setMsg(null);
    try {
      const target = as ?? name;
      if (as && lib?.rulesets.some((r) => r.family === family && r.name === as) && !confirm(`Overwrite ${family}/${as}?`)) return;
      await libraryApi.saveRuleset(family, target, draft);
      sessionStorage.removeItem(draftKey(family, name));
      onSaved();
      if (as) { navigate(href("rulesets", family, as)); return; }
      setSaved(JSON.stringify(draft));
      setRestored(false);
      setMsg({ ok: true, text: `Saved rulesets/${family}/${target}.json` });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
  };
  const remove = async () => {
    if (!confirm(`Delete rulesets/${family}/${name}.json? This cannot be undone from the app.`)) return;
    try { await libraryApi.deleteRuleset(family, name); sessionStorage.removeItem(draftKey(family, name)); onSaved(); navigate(href("rulesets")); }
    catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  };
  const play = () => {
    if (dirty || preset) sessionStorage.setItem("rx.playDraft", JSON.stringify({ family, name, rules: draft }));
    navigate(href("play", { family, ruleset: name, draft: dirty ? 1 : undefined }));
  };
  const switchTab = (t: "form" | "json") => {
    if (t === "json") { setJsonText(JSON.stringify(draft, null, 2)); setJsonError(null); }
    setTab(t);
  };
  const game = v.game;
  const pieces = family === "chesslike" && v.parsed ? (v.parsed as { pieces: Record<string, { name: string; betza: string }>; width: number; height: number }) : null;

  return (
    <>
      <Card title={<>{name} <span className="muted small">· {family}{preset ? " · built-in preset (read-only)" : ` · rulesets/${family}/${name}.json`}{dirty ? " · unsaved changes" : ""}</span></>}>
        <div className="row-gap" style={{ marginBottom: 10 }}>
          {!preset && <button className="btn primary" disabled={!dirty || !valid} onClick={() => save()} title={valid ? "" : "fix the problems below first"}>Save</button>}
          <input className="in" style={{ width: 170 }} value={saveAs} onChange={(e) => setSaveAs(e.target.value)} aria-label="Save as name" />
          <button className={`btn${preset ? " primary" : ""}`} disabled={!valid || !/^[\w.-]+$/.test(saveAs)} onClick={() => save(saveAs)}>Save as</button>
          <button className="btn" disabled={!dirty} onClick={() => { setDraft(JSON.parse(saved)); setRestored(false); }}>Revert</button>
          <span className="spacer" />
          <button className="btn" disabled={!valid} onClick={play}>Play{dirty ? " (unsaved)" : ""}</button>
          <a className="btn" href={href("experiments", "new", { family, ruleset: name })} title="A sweep with axes of variation based on this ruleset (uses the saved version)">New experiment</a>
          {!preset && <button className="btn danger" onClick={remove}>Delete</button>}
        </div>
        {restored && <div className="notice" style={{ marginBottom: 8 }}>Restored unsaved changes from earlier in this browser tab. <button className="link" onClick={() => { setDraft(JSON.parse(saved)); setRestored(false); }}>discard them</button></div>}
        {msg && <div className={`errors${msg.ok ? " ok" : ""}`} style={{ marginBottom: 8 }}>{msg.text}</div>}
        <QuickCheck family={family} name={name} rules={draft} disabled={valid ? undefined : "fix the problems below first"} />
        <div style={{ marginTop: 10 }}>
          {v.issues.length > 0 && (
            <div className="errors">
              <b>{v.issues.length} problem{v.issues.length > 1 ? "s" : ""}:</b>
              {v.issues.map((i, k) => <div key={k}><code>{pathKey(i.path) || "(ruleset)"}</code> {i.message}</div>)}
            </div>
          )}
          {v.engineError && <div className="errors"><b>The engine refused this ruleset:</b> {v.engineError}</div>}
          {valid && <div className="errors ok">Valid {family} ruleset · {game!.numPlayers} players{game!.teams ? ` in ${game!.teams.length} teams` : ""}</div>}
        </div>
      </Card>

      <Card title="Preview" note={start?.chancePlies ? `start position after the opening deal/draw (seed 1, ${start.chancePlies} chance plies)` : "start position"}>
        {!game ? <p className="muted">Fix the problems above to see the position.</p> : (
          <div className="viewer">
            <div className="board">
              {start?.error ? <ErrorBox error={start.error} /> : <BoardView view={viewOf(game, start!.state)} players={game.numPlayers} cell={36} />}
            </div>
            <div>
              <dl className="kv">
                <dt>Players</dt><dd>{game.numPlayers}{game.teams ? ` (teams ${game.teams.map((t) => t.map((p) => `P${p + 1}`).join("+")).join(" vs ")})` : ""}</dd>
                <dt>First to act</dt><dd>{start && !start.error ? (() => { const a = game.actor(start.state); return a === null ? "nobody (game over at once!)" : a === "chance" ? "chance" : `P${a + 1}`; })() : "–"}</dd>
                <dt>Legal moves</dt><dd>{start && !start.error && game.actor(start.state) !== null ? game.legalMoves(start.state).length : "–"}</dd>
                <dt>Hidden info</dt><dd>{game.observe ? "yes (bots and players see only their own cards)" : "no"}</dd>
              </dl>
              <h3 className="sub-h" style={{ marginTop: 12 }}>Random playouts <span className="muted small">(a conformance check, not a balance measure)</span></h3>
              {!sanity ? <p className="muted small">running…</p> : (
                <div className="small">
                  {sanity.capped > 0
                    ? <div className="errors">{sanity.capped} of {sanity.games.length} random games hit the {(game.maxPlies ?? DEFAULT_MAX_PLIES).toLocaleString("en-GB")}-ply safety cap: the rules may not always end. Add or tighten an end condition.</div>
                    : <div>All {sanity.games.length} random games ended (lengths {Math.min(...sanity.games.map((g) => g.plies))}–{Math.max(...sanity.games.map((g) => g.plies))} plies; endings: {[...new Set(sanity.games.map((g) => g.reason))].join(", ")}).</div>}
                  {sanity.collisions.length > 0
                    ? <div className="errors">Move texts are not unique, so saved games could not be replayed: {sanity.collisions.slice(0, 3).join("; ")}</div>
                    : <div className="muted">Move texts are unique in every position tried.</div>}
                </div>
              )}
            </div>
          </div>
        )}
      </Card>

      {profiler && (
        <Card title="Rule profile" note="what these rules imply before any bot plays them: exact rule properties, models with their assumptions, and predictions a sweep should confirm">
          {!game ? <p className="muted">Fix the problems above to see the profile.</p>
            : !profile ? <p className="muted small">computing…</p>
              : profile.error ? <ErrorBox error={`profile failed: ${profile.error}`} />
                : <ProfilePanel profile={profile.profile!} />}
        </Card>
      )}

      <Card title="Does the change matter?" note="rule activation: how often the edits change anything in positions games actually reach, compared with the saved version">
        {!game ? <p className="muted">Fix the problems above to probe the change.</p>
          : <ActivationPanel family={family} saved={savedRules} draft={v.parsed} changed={changed} />}
      </Card>

      <Card title="Edit" right={<Tabs value={tab} onChange={switchTab} options={[{ id: "form", label: "Form" }, { id: "json", label: "JSON" }]} />}>
        {tab === "form"
          ? <SchemaForm schema={schema} value={draft} onChange={setDraft} errors={errors}
              extra={(path, val) => family === "chesslike" && path.length === 2 && path[0] === "pieces" && val && typeof val === "object" && typeof (val as { betza?: unknown }).betza === "string" && pieces
                ? <div style={{ maxWidth: 220 }}><PiecePreview symbol={String(path[1])} name={String((val as { name?: unknown }).name ?? "")} betza={(val as { betza: string }).betza} width={pieces.width} height={pieces.height} /></div>
                : null} />
          : <>
              <textarea className={`in code${jsonError ? " bad" : ""}`} spellCheck={false} value={jsonText}
                onChange={(e) => {
                  setJsonText(e.target.value);
                  try { setDraft(JSON.parse(e.target.value)); setJsonError(null); } catch (err) { setJsonError((err as Error).message); }
                }} />
              {jsonError ? <div className="ferr">JSON: {jsonError}</div> : <div className="muted small">Edits apply as you type once the JSON parses. Fields left out take their defaults. Schema: <code>schemas/{family}.rules.schema.json</code></div>}
            </>}
      </Card>

      {pieces && tab === "json" && (
        <Card title="Pieces" note="where each piece moves from the centre of an empty board (forward = up): blue move, red capture, purple both">
          <div className="preview-grid">
            {Object.entries(pieces.pieces).map(([sym, p]) => <PiecePreview key={sym} symbol={sym} name={p.name} betza={p.betza} width={pieces.width} height={pieces.height} />)}
          </div>
        </Card>
      )}
    </>
  );
}
