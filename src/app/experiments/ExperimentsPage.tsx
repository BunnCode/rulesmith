import { useEffect, useMemo, useState } from "react";
import { z } from "zod";
import { METRICS } from "../../analysis/metrics.js";
import { ExperimentSchema, expandVariants, metaEntries, parseExperiment, plannedGames, type Experiment, type Variant } from "../../experiments/experiment.js";
import { getFamily, resolveRules } from "../../games/registry.js";
import { libraryApi, sweepsApi, type LibraryList } from "../lib/api.js";
import { familyIds, jsonSchemaOf } from "../lib/engine.js";
import { ago } from "../lib/format.js";
import { defaultAxisValues, knobsOf, type Knob } from "../lib/knobs.js";
import { issuesByPath, leafDiffs, patchLeaves, pathKey, setAt, type Path } from "../lib/paths.js";
import { href, navigate, type Route } from "../lib/router.js";
import { JsonInput, SchemaForm, ValueInput, type Schema } from "../rulesets/SchemaForm.js";
import { Card, ErrorBox, Tabs, useLoad } from "../ui/common.js";

/**
 * Experiments: build a sweep (a base ruleset + axes of variation + which bots measure it),
 * check it as you type (every variant is expanded and validated in the page with the same
 * code the sweep uses), save it to experiments/<name>.json and run it. Results open on
 * the Runs page.
 *
 * Routes: #/experiments, #/experiments/<name>, #/experiments/new?family=…&ruleset=…,
 * #/experiments/new?draft=<id> (a draft another page left in sessionStorage, e.g. a ban test).
 */

type Exp = Record<string, any>;
type Axis = { name: string; values: AxisValue[] };
type AxisValue = { label: string; set?: Record<string, unknown>; transform?: string; args?: Record<string, unknown>; ops?: unknown[] };

const EXP_SCHEMA = z.toJSONSchema(ExperimentSchema, { io: "input", unrepresentable: "any" }) as Schema;

/** The measurement part of the experiment form, generated from the experiment schema. */
const MEASURE_SCHEMA: Schema = (() => {
  const p = structuredClone(EXP_SCHEMA.properties!);
  const self = p.selfPlay;
  delete self.properties!.agent; // `agents` is the general form; "agent" is normalised on load
  self.required = ["agents", "games"];
  const metric = self.properties!.adaptive.properties!.metric;
  metric.enum = METRICS.filter((m) => m.source === "self").map((m) => m.id);
  return {
    type: "object", required: ["selfPlay"],
    properties: { selfPlay: self, skill: p.skill, ladder: p.ladder, luck: p.luck, meta: p.meta, alpha: p.alpha, confirm: p.confirm },
  };
})();
/** The same for families without per-seat entries (no meta stage). */
const MEASURE_SCHEMA_NO_META: Schema = (() => {
  const s = structuredClone(MEASURE_SCHEMA);
  delete s.properties!.meta;
  return s;
})();
const measureSchema = (family: string) => {
  try { return getFamily(family).meta ? MEASURE_SCHEMA : MEASURE_SCHEMA_NO_META; } catch { return MEASURE_SCHEMA_NO_META; }
};

export function ExperimentsPage({ route }: { route: Route }) {
  const [lib, libError, reloadLib] = useLoad(() => libraryApi.list(), []);
  const name = route.path[1];
  const isNew = name === "new";
  return (
    <div className="layout-side">
      <Card title="Experiments">
        <div className="side-list">
          <a href={href("experiments", "new")} className={isNew ? "on" : ""}>+ New experiment</a>
          {libError ? <ErrorBox error={libError} /> : !lib ? <span className="muted small">Loading…</span> : familyIds().map((f) => {
            const list = lib.experiments.filter((e) => e.family === f || (e.error && f === familyIds()[0] && !familyIds().includes(e.family)));
            if (!list.length) return null;
            return (
              <div key={f}>
                <div className="grp">{f}</div>
                {list.map((e) => (
                  <a key={e.name} href={href("experiments", e.name)} className={name === e.name ? "on" : ""} title={e.error ?? e.description}>
                    <span className={e.error ? "bad" : ""}>{e.name}</span>
                    <span className="tag">{e.error ? "invalid" : `${e.variants} var`}</span>
                  </a>
                ))}
              </div>
            );
          })}
        </div>
      </Card>
      <div style={{ display: "grid", gap: 16, minWidth: 0 }}>
        {!name
          ? <Card title="Experiments"><p>An experiment is a base ruleset, axes of variation (each axis changes one or more knobs), and the bots that measure every variant. Pick one on the left, or <a href={href("experiments", "new")}>create a new one</a>. Rulesets have a <b>Quick check</b> button for a one-click look without axes.</p></Card>
          : lib && <Loader key={`${name}?${route.query}`} name={isNew ? null : name} query={route.query} lib={lib} onSaved={reloadLib} />}
      </div>
    </div>
  );
}

async function newExperiment(family: string, ruleset: string | null): Promise<Exp> {
  const fam = getFamily(family);
  const qc = fam.quickCheck;
  let base: unknown = Object.keys(fam.presets)[0];
  let stem = family;
  if (ruleset) {
    const r = await libraryApi.ruleset(family, ruleset);
    base = r.preset ? ruleset : r.rules;
    stem = ruleset;
  }
  return {
    name: `${stem}-sweep`, description: "", family, base, axes: [],
    selfPlay: { agents: qc.selfPlay, games: qc.games },
    ...(qc.skill ? { skill: qc.skill } : {}),
  };
}

/** Old files may use selfPlay.agent; the form edits agents. */
function normalise(e: Exp): Exp {
  if (e.selfPlay?.agent && !e.selfPlay.agents) {
    const { agent, ...rest } = e.selfPlay;
    return { ...e, selfPlay: { ...rest, agents: [agent] } };
  }
  return e;
}

function Loader({ name, query, lib, onSaved }: { name: string | null; query: URLSearchParams; lib: LibraryList; onSaved: () => void }) {
  const [data, error] = useLoad(async () => {
    if (name) return normalise(await libraryApi.experiment(name));
    const draft = query.get("draft");
    if (draft) {
      const raw = sessionStorage.getItem(`rx.draft.${draft}`);
      if (!raw) throw new Error("This draft is gone: drafts live in the browser tab that made them. Make it again (e.g. “ban test…” in a run's card impact table).");
      return normalise(JSON.parse(raw));
    }
    const family = query.get("family") ?? familyIds()[0];
    return newExperiment(family, query.get("ruleset"));
  }, [name, query.toString()]);
  if (error) return <Card><ErrorBox error={error} /></Card>;
  if (!data) return <Card><p className="muted">Loading…</p></Card>;
  return <Editor savedName={name} initial={data} lib={lib} onSaved={onSaved} />;
}

function Editor({ savedName, initial, lib, onSaved }: { savedName: string | null; initial: Exp; lib: LibraryList; onSaved: () => void }) {
  const [exp, setExp] = useState<Exp>(initial);
  const [saved, setSaved] = useState(() => (savedName ? JSON.stringify(initial) : ""));
  const [tab, setTab] = useState<"build" | "json">("build");
  const [jsonText, setJsonText] = useState("");
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(exp) !== saved;
  const family: string = exp.family ?? "chesslike";

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [dirty]);

  // Validation with the sweep's own code: schema, then every variant built and checked.
  const check = useMemo((): Check => {
    const r = ExperimentSchema.safeParse(exp);
    if (!r.success) return { issues: r.error.issues.map((i) => ({ path: i.path as Path, message: i.message })) };
    try {
      const parsed = parseExperiment(exp);
      const variants = expandVariants(parsed);
      return { issues: [], parsed, variants, plan: plannedGames(parsed, variants.length, undefined, metaEntries(parsed, variants).length) };
    } catch (e) {
      return { issues: [], error: (e as Error).message };
    }
  }, [exp]);
  const baseRules = useMemo(() => { try { return resolveRules(family, exp.base); } catch { return null; } }, [family, exp.base]);
  const errors = useMemo(() => issuesByPath(check.issues), [check]);
  const briefMissing = typeof exp.brief === "string" && exp.brief !== "default" && !lib.briefs.some((b) => b.name === exp.brief);
  const valid = !check.issues.length && !("error" in check && check.error) && !briefMissing;

  const save = async (): Promise<string | null> => {
    setBusy(true); setMsg(null);
    try {
      const r = await libraryApi.saveExperiment(exp.name, exp);
      setSaved(JSON.stringify(exp));
      setMsg({ ok: true, text: `Saved experiments/${r.name}.json (${r.variants} variants).` });
      onSaved();
      if (r.name !== savedName) navigate(href("experiments", r.name), true);
      return r.name;
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
      return null;
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!savedName || !confirm(`Delete experiments/${savedName}.json?`)) return;
    await libraryApi.deleteExperiment(savedName);
    onSaved();
    navigate(href("experiments"));
  };
  const switchTab = (t: "build" | "json") => {
    if (t === "json") { setJsonText(JSON.stringify(exp, null, 2)); setJsonError(null); }
    setTab(t);
  };
  const setFamily = (f: string) => {
    if (f === family) return;
    if (exp.axes?.length && !confirm("Changing the family clears the axes and the base ruleset. Continue?")) return;
    void newExperiment(f, null).then((n) => setExp({ ...n, name: exp.name, description: exp.description }));
  };

  return (
    <>
      <Card title={<>{savedName ?? "New experiment"} <span className="muted small">· {family}{savedName ? ` · experiments/${savedName}.json` : " · not saved yet"}{dirty && savedName ? " · unsaved changes" : ""}</span></>}>
        <div className="form">
          <div className="field"><div className="flabel">Name<span className="fdesc">File name and results prefix. Saving under a new name makes a copy.</span></div>
            <div className="fctl"><input className={`in${errors.has("name") ? " bad" : ""}`} value={exp.name ?? ""} onChange={(e) => setExp({ ...exp, name: e.target.value })} style={{ maxWidth: 320 }} />
              {errors.get("name") && <div className="ferr">{errors.get("name")!.join("; ")}</div>}</div></div>
          <div className="field"><div className="flabel">Question<span className="fdesc">What this experiment should tell you</span></div>
            <div className="fctl"><textarea className="in" rows={2} value={exp.description ?? ""} onChange={(e) => setExp({ ...exp, description: e.target.value })} /></div></div>
          <div className="field"><div className="flabel">Family</div>
            <div className="fctl"><select className="in" style={{ maxWidth: 200 }} value={family} onChange={(e) => setFamily(e.target.value)}>{familyIds().map((f) => <option key={f}>{f}</option>)}</select></div></div>
          <BaseField family={family} base={exp.base} lib={lib} onChange={(b) => setExp({ ...exp, base: b })} />
        </div>
        <div className="row-gap" style={{ marginTop: 10 }}>
          <button className="btn primary" disabled={!valid || busy || (!dirty && !!savedName)} onClick={save}>Save</button>
          {savedName && <button className="btn" disabled={!dirty} onClick={() => setExp(JSON.parse(saved))}>Revert</button>}
          <span className="spacer" />
          {savedName && <button className="btn danger" onClick={remove}>Delete</button>}
        </div>
        {msg && <div className={`errors${msg.ok ? " ok" : ""}`} style={{ marginTop: 8 }}>{msg.text}</div>}
      </Card>

      <PlanCard check={check} baseRules={baseRules} briefMissing={briefMissing ? exp.brief : null} />

      <RunCard savedName={savedName} dirty={dirty || !savedName} valid={valid} save={save} />

      <Card title="Define" right={<Tabs value={tab} onChange={switchTab} options={[{ id: "build", label: "Builder" }, { id: "json", label: "JSON" }]} />}>
        {tab === "json" ? (
          <>
            <textarea className={`in code${jsonError ? " bad" : ""}`} spellCheck={false} value={jsonText}
              onChange={(e) => {
                setJsonText(e.target.value);
                try { setExp(JSON.parse(e.target.value)); setJsonError(null); } catch (err) { setJsonError((err as Error).message); }
              }} />
            {jsonError ? <div className="ferr">JSON: {jsonError}</div> : <div className="muted small">Schema: <code>schemas/experiment.schema.json</code>. Axis values: <code>set</code> (JSON merge patch on the ruleset), <code>transform</code> + <code>args</code>, or a list of <code>ops</code>.</div>}
          </>
        ) : (
          <>
            <h3 className="sub-h">Axes <span className="muted small">every combination of one value per axis is a variant; each axis's first value is the baseline unless set below</span></h3>
            <AxesEditor family={family} axes={(exp.axes ?? []) as Axis[]} baseRules={baseRules} errors={errors} onChange={(axes) => setExp({ ...exp, axes })} />
            <h3 className="sub-h" style={{ marginTop: 16 }}>Measurement</h3>
            <div className="form">
              <BriefField value={exp.brief} lib={lib} onChange={(b) => setExp(b === undefined ? (({ brief: _, ...rest }) => rest)(exp) : { ...exp, brief: b })} missing={briefMissing} />
              <BaselineField axes={(exp.axes ?? []) as Axis[]} value={exp.baseline} onChange={(b) => setExp(b ? { ...exp, baseline: b } : (({ baseline: _, ...rest }) => rest)(exp))} />
            </div>
            <SchemaForm schema={measureSchema(family)} value={exp} onChange={(v) => setExp(v as Exp)} errors={errors} partial />
          </>
        )}
      </Card>
    </>
  );
}

function BaseField({ family, base, lib, onChange }: { family: string; base: unknown; lib: LibraryList; onChange: (b: unknown) => void }) {
  const presets = Object.keys(getFamily(family).presets);
  const saved = lib.rulesets.filter((r) => r.family === family && !r.preset && !r.error);
  const value = typeof base === "string" ? `preset:${base}` : "inline";
  const [error, setError] = useState<unknown>(null);
  const pick = async (v: string) => {
    setError(null);
    if (v.startsWith("preset:")) onChange(v.slice(7));
    else if (v.startsWith("saved:")) {
      try { onChange((await libraryApi.ruleset(family, v.slice(6))).rules); } catch (e) { setError(e); }
    }
  };
  return (
    <div className="field"><div className="flabel">Base ruleset<span className="fdesc">Every variant starts from this. A saved ruleset is copied into the experiment, so later edits to the file don't change it.</span></div>
      <div className="fctl">
        <select className="in" style={{ maxWidth: 360 }} value={value} onChange={(e) => void pick(e.target.value)}>
          <optgroup label="Presets">{presets.map((p) => <option key={p} value={`preset:${p}`}>{p}</option>)}</optgroup>
          {saved.length > 0 && <optgroup label="Saved (copied in)">{saved.map((r) => <option key={r.name} value={`saved:${r.name}`}>{r.name}</option>)}</optgroup>}
          {value === "inline" && <option value="inline">inline: {String((base as { name?: unknown })?.name ?? "ruleset")}</option>}
        </select>
        {value === "inline" && <details><summary>inline ruleset (JSON)</summary><JsonInput value={base} onChange={onChange} rows={8} /></details>}
        <ErrorBox error={error} />
      </div>
    </div>
  );
}

function BriefField({ value, lib, onChange, missing }: { value: unknown; lib: LibraryList; onChange: (b: unknown) => void; missing: boolean }) {
  const inline = value !== undefined && typeof value !== "string";
  return (
    <div className="field"><div className="flabel">Design brief<span className="fdesc">Target band per metric: variants outside it are flagged</span></div>
      <div className="fctl">
        {inline ? <span className="muted small">inline brief (edit it on the JSON tab) <button className="link" onClick={() => onChange(undefined)}>use the default</button></span> : (
          <select className="in" style={{ maxWidth: 240 }} value={(value as string | undefined) ?? "default"} onChange={(e) => onChange(e.target.value === "default" ? undefined : e.target.value)}>
            <option value="default">default (built in)</option>
            {lib.briefs.filter((b) => !b.builtin).map((b) => <option key={b.name} value={b.name}>{b.name}</option>)}
            {missing && <option value={value as string}>{String(value)} (missing)</option>}
          </select>
        )}
        {missing && <div className="ferr">No brief "{String(value)}" in briefs/</div>}
      </div>
    </div>
  );
}

function BaselineField({ axes, value, onChange }: { axes: Axis[]; value: Record<string, string> | undefined; onChange: (b: Record<string, string> | undefined) => void }) {
  if (!axes.length) return null;
  const set = (axis: string, label: string) => {
    const next = { ...(value ?? {}) };
    const first = axes.find((a) => a.name === axis)?.values[0]?.label;
    if (label === first) delete next[axis]; else next[axis] = label;
    onChange(Object.keys(next).length ? next : undefined);
  };
  return (
    <div className="field"><div className="flabel">Baseline<span className="fdesc">The variant the others are compared with</span></div>
      <div className="fctl"><div className="row-gap">
        {axes.map((a) => (
          <label key={a.name} className="ctl">{a.name}
            <select className="in" value={value?.[a.name] ?? a.values[0]?.label ?? ""} onChange={(e) => set(a.name, e.target.value)}>
              {a.values.map((v, i) => <option key={i} value={v.label}>{v.label}</option>)}
            </select>
          </label>
        ))}
      </div></div>
    </div>
  );
}

// ---- axes ---------------------------------------------------------------------------------

const knobLabel = (k: Knob) => `${pathKey(k.path)} (now ${JSON.stringify(k.current)})`;

/** "4, 5, 6" or "true, false" or "draw, loss" -> values (JSON where it parses, else text). */
function parseList(text: string): unknown[] {
  return text.split(",").map((t) => t.trim()).filter(Boolean).map((t) => { try { return JSON.parse(t); } catch { return t; } });
}

function AxesEditor({ family, axes, baseRules, errors, onChange }: { family: string; axes: Axis[]; baseRules: unknown; errors: Map<string, string[]>; onChange: (a: Axis[]) => void }) {
  const knobs = useMemo(() => (baseRules ? knobsOf(jsonSchemaOf(family, baseRules), baseRules) : []), [family, baseRules]);
  const knobByKey = useMemo(() => new Map(knobs.map((k) => [pathKey(k.path), k])), [knobs]);
  const setAxis = (i: number, a: Axis | null) => onChange(a ? axes.map((x, j) => (j === i ? a : x)) : axes.filter((_, j) => j !== i));
  const uniqueName = (n: string) => { let name = n, k = 2; while (axes.some((a) => a.name === name)) name = `${n}${k++}`; return name; };
  return (
    <div style={{ display: "grid", gap: 10 }}>
      {axes.length === 0 && <div className="muted small">No axes: the sweep measures the base ruleset alone (like Quick check). Add an axis below.</div>}
      {axes.map((axis, ai) => (
        <div className="subform" key={ai}>
          <div className="subform-head">
            <span className="row-gap">axis <input className="in" style={{ width: 160 }} value={axis.name} onChange={(e) => setAxis(ai, { ...axis, name: e.target.value })} aria-label="Axis name" />
              <span className="muted small" style={{ fontWeight: 400 }}>{axis.values.length} value{axis.values.length === 1 ? "" : "s"}</span></span>
            <span className="row-gap">
              <button className="btn small" disabled={ai === 0} onClick={() => { const a = axes.slice(); [a[ai - 1], a[ai]] = [a[ai], a[ai - 1]]; onChange(a); }} title="move up">↑</button>
              <button className="btn small danger" onClick={() => setAxis(ai, null)}>remove axis</button>
            </span>
          </div>
          {(errors.get(pathKey(["axes", ai])) ?? errors.get(pathKey(["axes", ai, "values"])))?.map((m, k) => <div key={k} className="ferr">{m}</div>)}
          {axis.values.map((v, vi) => (
            <ValueRow key={vi} family={family} v={v} first={vi === 0} knobs={knobs} knobByKey={knobByKey}
              errors={[...errors].filter(([p]) => p === pathKey(["axes", ai, "values", vi]) || p.startsWith(`${pathKey(["axes", ai, "values", vi])}.`)).flatMap(([, m]) => m)}
              onChange={(nv) => setAxis(ai, { ...axis, values: nv ? axis.values.map((x, j) => (j === vi ? nv : x)) : axis.values.filter((_, j) => j !== vi) })}
              onUp={vi > 0 ? () => { const vs = axis.values.slice(); [vs[vi - 1], vs[vi]] = [vs[vi], vs[vi - 1]]; setAxis(ai, { ...axis, values: vs }); } : undefined} />
          ))}
          <button className="btn small" onClick={() => {
            const last = axis.values[axis.values.length - 1];
            setAxis(ai, { ...axis, values: [...axis.values, last ? { ...structuredClone(last), label: `${last.label}-2` } : { label: "base" }] });
          }}>+ value</button>
        </div>
      ))}
      <AddAxis family={family} knobs={knobs} onAdd={(a) => onChange([...axes, { ...a, name: uniqueName(a.name) }])} />
    </div>
  );
}

function AddAxis({ family, knobs, onAdd }: { family: string; knobs: Knob[]; onAdd: (a: Axis) => void }) {
  const [knobKey, setKnobKey] = useState("");
  const [values, setValues] = useState("");
  const transforms = getFamily(family).transforms;
  const knob = knobs.find((k) => pathKey(k.path) === knobKey);
  const pickKnob = (key: string) => {
    setKnobKey(key);
    const k = knobs.find((x) => pathKey(x.path) === key);
    setValues(k ? defaultAxisValues(k).map((v) => (typeof v === "string" ? v : JSON.stringify(v))).join(", ") : "");
  };
  const add = () => {
    if (!knob) return;
    const vals = parseList(values);
    onAdd({
      name: String(knob.path[knob.path.length - 1]),
      values: vals.map((v) => ({ label: typeof v === "string" ? v : JSON.stringify(v), set: setAt({}, knob.path, v) as Record<string, unknown> })),
    });
    setKnobKey(""); setValues("");
  };
  return (
    <div className="notice">
      <div className="row-gap">
        <b className="small">Add an axis over a knob</b>
        <select className="in" value={knobKey} onChange={(e) => pickKnob(e.target.value)} aria-label="Knob" style={{ maxWidth: 340 }}>
          <option value="">choose a knob…</option>
          {knobs.map((k) => <option key={pathKey(k.path)} value={pathKey(k.path)}>{knobLabel(k)}</option>)}
        </select>
        {knob && <>
          <input className="in" style={{ width: 220 }} value={values} onChange={(e) => setValues(e.target.value)} placeholder="values, comma separated" aria-label="Values" />
          <button className="btn primary small" disabled={!parseList(values).length} onClick={add}>Add axis</button>
        </>}
      </div>
      {knob?.schema.description && <div className="muted small" style={{ marginTop: 4 }}>{knob.schema.description}</div>}
      <div className="row-gap" style={{ marginTop: 6 }}>
        {Object.entries(transforms).map(([t, def]) => (
          <button key={t} className="btn small" title={def.description} onClick={() => onAdd({ name: t, values: [{ label: "base" }, { label: t, transform: t, args: {} }] })}>+ axis: {t}</button>
        ))}
        <button className="btn small" onClick={() => onAdd({ name: "axis", values: [{ label: "base" }] })}>+ empty axis</button>
      </div>
    </div>
  );
}

function ValueRow({ family, v, first, knobs, knobByKey, errors, onChange, onUp }: {
  family: string; v: AxisValue; first: boolean; knobs: Knob[]; knobByKey: Map<string, Knob>; errors: string[];
  onChange: (v: AxisValue | null) => void; onUp?: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const transforms = getFamily(family).transforms;
  const leaves = v.set ? patchLeaves(v.set) : [];
  const setLeaf = (path: Path, value: unknown) => {
    const next = setAt(v.set ?? {}, path, value) as Record<string, unknown>;
    onChange({ ...v, set: Object.keys(next).length ? next : undefined });
  };
  const removeLeaf = (path: Path) => {
    // Remove the leaf, then any objects it leaves empty.
    let next = setAt(v.set ?? {}, path, undefined) as Record<string, unknown>;
    for (let i = path.length - 1; i > 0; i--) {
      const parent = path.slice(0, i).reduce<any>((o, k) => o?.[k], next);
      if (parent && typeof parent === "object" && !Object.keys(parent).length) next = setAt(next, path.slice(0, i), undefined) as Record<string, unknown>;
    }
    const { set: _, ...rest } = v;
    onChange(Object.keys(next).length ? { ...v, set: next } : rest);
  };
  const argsSchema = v.transform && transforms[v.transform] ? z.toJSONSchema(transforms[v.transform].args, { io: "input", unrepresentable: "any" }) as Schema : null;
  return (
    <div style={{ display: "grid", gridTemplateColumns: "150px minmax(0, 1fr) auto", gap: 10, padding: "6px 0", borderBottom: "1px solid var(--grid)", alignItems: "start" }}>
      <div>
        <input className="in" style={{ width: "100%" }} value={v.label} onChange={(e) => onChange({ ...v, label: e.target.value })} aria-label="Value label" />
        {first && <div className="muted small">first = default baseline</div>}
      </div>
      <div style={{ display: "grid", gap: 4 }}>
        {!leaves.length && !v.transform && !v.ops?.length && <span className="muted small" style={{ paddingTop: 5 }}>no change (the base ruleset)</span>}
        {leaves.map(({ path, value }) => {
          const k = knobByKey.get(pathKey(path));
          return (
            <div key={pathKey(path)} className="row-gap">
              <code className="small" title={k?.schema.description}>{pathKey(path)}</code> =
              {k && value !== null ? <ValueInput schema={k.schema} root={k.root} value={value} onChange={(nv) => setLeaf(path, nv)} />
                : <div style={{ minWidth: 200 }}><JsonInput value={value} onChange={(nv) => setLeaf(path, nv)} rows={1} /></div>}
              <button className="btn small" onClick={() => removeLeaf(path)} title="remove this change">✕</button>
            </div>
          );
        })}
        {v.transform !== undefined && (
          <div className="subform">
            <div className="row-gap">
              <span className="small">transform</span>
              <select className="in" value={v.transform} onChange={(e) => onChange({ ...v, transform: e.target.value, args: {} })}>
                {Object.keys(transforms).map((t) => <option key={t}>{t}</option>)}
                {!transforms[v.transform] && <option>{v.transform}</option>}
              </select>
              <button className="btn small" onClick={() => { const { transform: _, args: __, ...rest } = v; onChange(rest); }}>✕</button>
            </div>
            {transforms[v.transform] && <div className="muted small">{transforms[v.transform].description}</div>}
            {argsSchema && <ValueInput schema={argsSchema} value={v.args ?? {}} onChange={(a) => onChange({ ...v, args: a as Record<string, unknown> })} />}
          </div>
        )}
        {v.ops !== undefined && (
          <div><span className="small">ops</span> <JsonInput value={v.ops} onChange={(o) => onChange({ ...v, ops: o as unknown[] })} rows={3} /></div>
        )}
        {adding && (
          <select className="in" autoFocus value="" style={{ maxWidth: 340 }} aria-label="Knob to change"
            onChange={(e) => {
              const k = knobs.find((x) => pathKey(x.path) === e.target.value);
              if (k) setLeaf(k.path, k.current ?? null);
              setAdding(false);
            }} onBlur={() => setAdding(false)}>
            <option value="">change which knob?</option>
            {knobs.map((k) => <option key={pathKey(k.path)} value={pathKey(k.path)}>{knobLabel(k)}</option>)}
          </select>
        )}
        {errors.map((m, i) => <div key={i} className="ferr">{m}</div>)}
      </div>
      <div className="row-gap">
        <button className="btn small" onClick={() => setAdding(true)} title="Also change another knob in this value">+ knob</button>
        {v.transform === undefined && Object.keys(transforms).length > 0 && (
          <button className="btn small" onClick={() => onChange({ ...v, transform: Object.keys(transforms)[0], args: {} })}>+ transform</button>
        )}
        {onUp && <button className="btn small" onClick={onUp} title="move up">↑</button>}
        <button className="btn small danger" onClick={() => onChange(null)} title="remove value">✕</button>
      </div>
    </div>
  );
}

// ---- plan and run -------------------------------------------------------------------------

/** The experiment checked with the sweep's own code. */
interface Check {
  issues: { path: Path; message: string }[];
  error?: string;
  parsed?: Experiment;
  variants?: Variant[];
  plan?: ReturnType<typeof plannedGames>;
}

function PlanCard({ check, baseRules, briefMissing }: { check: Check; baseRules: unknown; briefMissing: string | null }) {
  const { variants, plan, parsed } = check;
  const n = (x: number) => x.toLocaleString();
  return (
    <Card title="Plan" note="checked as you type, with the same code the sweep uses">
      {check.issues.length > 0 && (
        <div className="errors"><b>{check.issues.length} problem{check.issues.length > 1 ? "s" : ""}:</b>
          {check.issues.map((i, k) => <div key={k}><code>{pathKey(i.path) || "(experiment)"}</code> {i.message}</div>)}</div>
      )}
      {check.error && <div className="errors">{check.error}</div>}
      {briefMissing && <div className="errors">No brief "{briefMissing}" in briefs/.</div>}
      {variants && plan && parsed && (
        <>
          <div className="errors ok">
            <b>{variants.length} variant{variants.length === 1 ? "" : "s"}</b>
            {" · "}{parsed.selfPlay.games === 0 ? "no self-play of the ruleset's own seats" : <>self-play {n(variants.length)} × {parsed.selfPlay.agents?.length ?? 1} strength{(parsed.selfPlay.agents?.length ?? 1) > 1 ? "s" : ""} × {n(parsed.selfPlay.games)} = {n(plan.selfPlay)}{plan.selfPlayMax > plan.selfPlay ? ` (adaptive: up to ${n(plan.selfPlayMax)})` : ""}</>}
            {plan.skill ? ` · skill ${n(plan.skill)}` : ""}{plan.ladder ? ` · ladder ${n(plan.ladder)}` : ""}{plan.luck ? ` · luck ${n(plan.luck)}` : ""}
            {plan.meta ? ` · meta ${n(plan.meta)} (${metaEntries(parsed, variants).length} entries, every pair at every strength)` : ""}
            {" · "}<b>{n(plan.total)}{plan.totalMax > plan.total ? `–${n(plan.totalMax)}` : ""} games</b>
            {parsed.confirm.enabled ? ", plus confirmation runs for each flag" : " (no confirmation runs: flags stay hypotheses)"}
          </div>
          <details style={{ marginTop: 8 }} open={variants.length <= 8}>
            <summary>Variants and what each changes from the base</summary>
            <table className="data" style={{ marginTop: 6 }}>
              <tbody>
                {variants.slice(0, 64).map((v, i) => {
                  const diffs = baseRules ? leafDiffs(baseRules, v.rules).filter((d) => d.path[0] !== "name") : [];
                  return (
                    <tr key={i}>
                      <td style={{ whiteSpace: "nowrap" }}>{v.name || "(base)"}</td>
                      <td className="small">{diffs.length ? diffs.map((d) => <span key={pathKey(d.path)} style={{ marginRight: 12 }}><code>{pathKey(d.path)}</code> {short(d.from)} → <b>{short(d.to)}</b></span>) : <span className="muted">same as the base</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {variants.length > 64 && <div className="muted small">and {variants.length - 64} more</div>}
          </details>
        </>
      )}
    </Card>
  );
}

const short = (v: unknown) => { const s = v === undefined ? "–" : JSON.stringify(v); return s.length > 40 ? `${s.slice(0, 38)}…` : s; };

function RunCard({ savedName, dirty, valid, save }: { savedName: string | null; dirty: boolean; valid: boolean; save: () => Promise<string | null> }) {
  const [sweeps, , reload] = useLoad(() => sweepsApi.list(), []);
  const [games, setGames] = useState("");
  const [seed, setSeed] = useState("");
  const [confirmRuns, setConfirmRuns] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const running = sweeps?.find((s) => s.state === "running");
  useEffect(() => { const t = setInterval(reload, 5000); return () => clearInterval(t); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const run = async () => {
    setBusy(true); setError(null);
    try {
      const name = dirty ? await save() : savedName;
      if (!name) return;
      const s = await sweepsApi.start({
        experiment: name,
        ...(games ? { games: Number(games) } : {}),
        ...(seed ? { seed: Number(seed) } : {}),
        ...(confirmRuns ? {} : { confirm: false }),
      });
      navigate(href("runs", s.run));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="Run" note="plays the sweep in the background on all cores; results stream into Runs">
      <div className="row-gap">
        <button className="btn primary" disabled={!valid || busy || !!running} onClick={run}>{dirty ? "Save and run" : "Run sweep"}</button>
        <label className="ctl">games per variant <input className="in num" placeholder="as defined" value={games} onChange={(e) => setGames(e.target.value.replace(/\D/g, ""))} /></label>
        <label className="ctl">seed <input className="in num" placeholder="1000" value={seed} onChange={(e) => setSeed(e.target.value.replace(/\D/g, ""))} /></label>
        <label className="ctl" title="Off = quick look: flags are not re-tested on fresh seeds, so none of them count as findings"><input type="checkbox" checked={confirmRuns} onChange={(e) => setConfirmRuns(e.target.checked)} /> confirmation runs</label>
      </div>
      {running && <div className="notice" style={{ marginTop: 8 }}>A sweep is running: <a href={href("runs", running.run)}>{running.run}</a> (started {ago(Date.parse(running.startedAt))}). One sweep at a time; it can be stopped from its run page.</div>}
      {sweeps && sweeps.length > 0 && !running && (
        <div className="muted small" style={{ marginTop: 6 }}>Last sweep from the app: <a href={href("runs", sweeps[0].run)}>{sweeps[0].run}</a> ({sweeps[0].state})</div>
      )}
      <ErrorBox error={error} />
    </Card>
  );
}
