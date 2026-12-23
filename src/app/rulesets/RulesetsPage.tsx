import { useEffect, useMemo, useState } from "react";
import { getFamily } from "../../games/registry.js";
import { libraryApi, type LibraryList, type RulesetEntry } from "../lib/api.js";
import { jsonSchemaOf, validateRules } from "../lib/engine.js";
import { ago } from "../lib/format.js";
import { issuesByPath, pathKey } from "../lib/paths.js";
import { href, navigate, type Route } from "../lib/router.js";
import { Card, ErrorBox, Tabs, useLoad } from "../ui/common.js";
import { BattleEditor } from "./battle/BattleEditor.js";
import { EditorHead, type SaveMessage } from "./EditorHead.js";
import { PiecePreview } from "./PiecePreview.js";
import { CardArt } from "../ui/CardArt.js";
import { RuleChecks, ValidNote } from "./RuleChecks.js";
import { SchemaForm } from "./SchemaForm.js";

/**
 * Rulesets: the library (built-in presets + rulesets/<family>/<name>.json) and an editor
 * generated from the family's schema, with a JSON view, validation on every change, a
 * start-position preview, quick conformance checks, and one-click Play and Quick check.
 *
 *   #/rulesets                       library
 *   #/rulesets/<family>/<name>       edit (presets are read-only: "Save as" makes a copy)
 *
 * A game that is a folder of files has an editor of its own (battle/BattleEditor.tsx).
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
              <p>Pick a ruleset on the left. Built-in presets are read-only: change one and use <b>Save as</b> to make your own copy in <code>rulesets/&lt;family&gt;/</code>.</p>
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

interface EditorProps { family: string; name: string; onSaved: () => void; lib?: LibraryList }

function Editor(props: EditorProps) {
  const { family, name, onSaved } = props;
  const [loaded, loadError] = useLoad(() => libraryApi.ruleset(family, name), [family, name]);
  if (loadError) return <Card title={`${family} / ${name}`}><ErrorBox error={loadError} /></Card>;
  if (!loaded) return <Card title={`${family} / ${name}`}><p className="muted">Loading…</p></Card>;
  return loaded.files
    ? <CardArt family={family} ruleset={name}><BattleEditor name={name} preset={loaded.preset} files={loaded.files} problems={loaded.problems ?? []} onSaved={onSaved} /></CardArt>
    : <SingleEditor {...props} loaded={loaded} />;
}

/** A ruleset that is one JSON value. */
function SingleEditor({ family, name, onSaved, lib, loaded }: EditorProps & { loaded: { rules: Record<string, unknown>; preset: boolean } }) {
  const [draft, setDraft] = useState<unknown>(undefined);
  const [saved, setSaved] = useState("");
  const [restored, setRestored] = useState(false);
  const [tab, setTab] = useState<"form" | "json">("form");
  const [jsonText, setJsonText] = useState("");
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [msg, setMsg] = useState<SaveMessage | null>(null);

  // Load (and restore unsaved changes kept in this browser tab).
  useEffect(() => {
    const text = JSON.stringify(loaded.rules);
    setSaved(text);
    const kept = sessionStorage.getItem(draftKey(family, name));
    if (kept && kept !== text) { setDraft(JSON.parse(kept)); setRestored(true); } else setDraft(loaded.rules);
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

  // The saved version, and the top-level fields the edits changed (for the activation probe).
  const savedRules = useMemo(() => (saved ? JSON.parse(saved) as Record<string, unknown> : null), [saved]);
  const changed = useMemo(() => {
    if (!savedRules || !v?.parsed) return [];
    const base = savedRules, cur = draft as Record<string, unknown>;
    return [...new Set([...Object.keys(base), ...Object.keys(cur ?? {})])].filter((k) => JSON.stringify(base[k]) !== JSON.stringify(cur?.[k]));
  }, [savedRules, draft, v]);

  if (draft === undefined || !v) return <Card title={`${family} / ${name}`}><p className="muted">Loading…</p></Card>;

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
  const pieces = family === "chesslike" && v.parsed ? (v.parsed as { pieces: Record<string, { name: string; betza: string }>; width: number; height: number }) : null;

  return (
    <>
      <EditorHead family={family} name={name} preset={preset} file={`rulesets/${family}/${name}.json`} dirty={dirty} msg={msg}
        cantSave={valid ? undefined : "fix the problems below first"} cantCheck={valid ? undefined : "fix the problems below first"}
        play={{ can: valid, extra: dirty ? "unsaved" : undefined, go: play }} quickRules={draft}
        restored={restored && "Restored unsaved changes from earlier in this browser tab."}
        onSave={save} onRevert={() => { setDraft(JSON.parse(saved)); setRestored(false); }} onDelete={remove}>
        {v.issues.length > 0 && (
          <div className="errors">
            <b>{v.issues.length} problem{v.issues.length > 1 ? "s" : ""}:</b>
            {v.issues.map((i, k) => <div key={k}><code>{pathKey(i.path) || "(ruleset)"}</code> {i.message}</div>)}
          </div>
        )}
        {v.engineError && <div className="errors"><b>The engine refused this ruleset:</b> {v.engineError}</div>}
        {valid && <ValidNote family={family} game={v.game!} />}
      </EditorHead>

      <RuleChecks family={family} game={v.game} rules={v.parsed} saved={savedRules} changed={changed} />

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
