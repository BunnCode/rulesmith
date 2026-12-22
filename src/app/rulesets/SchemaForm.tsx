import { useEffect, useState, type ReactNode } from "react";
import { pathKey, renameKey, setAt, type Path } from "../lib/paths.js";
import { typeOf, type Schema } from "../lib/schema.js";

export type { Schema } from "../lib/schema.js";

/**
 * A form generated from a JSON Schema (the family's Zod schema via z.toJSONSchema, input
 * form), so every knob a family adds to its schema appears here with its description,
 * range and default, without UI code. Values are edited as plain JSON; fields left at
 * their default stay out of the ruleset (as when writing it by hand).
 *
 * Supported: objects, records (additionalProperties), arrays, string / number / integer /
 * boolean, enums. Anything else is edited as a JSON snippet.
 */



interface Ctx {
  errors: Map<string, string[]>;
  onChange: (path: Path, value: unknown) => void;
  /** Rename a record key (path = the record). */
  onRename: (path: Path, from: string, to: string) => void;
  /** Optional per-field extras (e.g. a piece preview next to a Betza string). */
  extra?: (path: Path, value: unknown) => ReactNode;
  /** Don't offer to remove fields the schema doesn't list (the form shows part of a larger object). */
  partial?: boolean;
}

export function SchemaForm({ schema, value, onChange, errors, extra, partial }: {
  schema: Schema; value: unknown; onChange: (v: unknown) => void; errors: Map<string, string[]>; extra?: Ctx["extra"]; partial?: boolean;
}) {
  const ctx: Ctx = {
    errors,
    onChange: (path, v) => onChange(setAt(value, path, v)),
    onRename: (path, from, to) => {
      const rec = (path.reduce<any>((o, k) => o?.[k], value) ?? {}) as Record<string, unknown>;
      onChange(setAt(value, path, renameKey(rec, from, to)));
    },
    extra,
    partial,
  };
  return <div className="form"><ObjectFields schema={schema} value={value} path={[]} ctx={ctx} /></div>;
}



const label = (name: string) => name.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());

function emptyFor(s: Schema): unknown {
  switch (typeOf(s)) {
    case "enum": return s.enum![0];
    case "boolean": return false;
    case "integer": case "number": return s.minimum ?? 0;
    case "string": return "";
    case "array": return [];
    case "object": case "record": return {};
    default: return null;
  }
}

/** One value edited by its schema (a number box, a select, a checkbox, a nested form…), without a label. */
export function ValueInput({ schema, value, onChange }: { schema: Schema; value: unknown; onChange: (v: unknown) => void }) {
  const ctx: Ctx = { errors: new Map(), onChange: (path, v) => onChange(setAt(value, path, v)), onRename: () => {} };
  return <Editor schema={schema} value={value} path={[]} ctx={ctx} />;
}

function ObjectFields({ schema, value, path, ctx }: { schema: Schema; value: unknown; path: Path; ctx: Ctx }) {
  const obj = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const required = new Set(schema.required ?? []);
  const known = Object.keys(schema.properties ?? {});
  const extraKeys = Object.keys(obj).filter((k) => !known.includes(k));
  // Beside its own fields, an object may hold names of the writer's choosing (cards, decks…), all of one shape.
  const named = typeof schema.additionalProperties === "object" ? schema.additionalProperties : null;
  const unknownKeys = named || (ctx.partial && path.length === 0) ? [] : extraKeys;
  return (
    <>
      {Object.entries(schema.properties ?? {}).map(([key, sub]) => (
        <Field key={key} name={key} schema={sub} value={obj[key]} path={[...path, key]} required={required.has(key)} ctx={ctx} />
      ))}
      {named && extraKeys.map((k) => <Field key={k} name={k} schema={named} value={obj[k]} path={[...path, k]} required ctx={ctx} />)}
      {unknownKeys.map((k) => (
        <div className="field" key={k}>
          <div className="flabel">{k}<span className="fdesc">not part of this family's schema</span></div>
          <div className="fctl"><button className="btn small danger" onClick={() => ctx.onChange([...path, k], undefined)}>remove “{k}”</button>
            <Errors list={ctx.errors.get(pathKey([...path, k]))} /></div>
        </div>
      ))}
    </>
  );
}

const Errors = ({ list }: { list?: string[] }) => (list?.length ? <div className="ferr">{list.join("; ")}</div> : null);

function Field({ name, schema, value, path, required, ctx }: { name: string; schema: Schema; value: unknown; path: Path; required: boolean; ctx: Ctx }) {
  const t = typeOf(schema);
  const hasDefault = schema.default !== undefined;
  const unset = value === undefined;
  const errs = ctx.errors.get(pathKey(path));
  const nested = t === "object" || t === "record" || (t === "array" && schema.items && ["object", "record"].includes(typeOf(schema.items) ?? ""));
  const head = (
    <div className="flabel">
      {label(name)}{required ? "" : <span className="muted small"> (optional)</span>}
      {schema.description && <span className="fdesc">{schema.description}</span>}
    </div>
  );
  let control: ReactNode;
  if (unset && !required && !hasDefault) {
    control = <div className="row-gap"><span className="muted small">not set</span><button className="btn small" onClick={() => ctx.onChange(path, emptyFor(schema))}>set</button></div>;
  } else {
    control = <Editor schema={schema} value={value} path={path} ctx={ctx} />;
  }
  const notes = (
    <>
      {hasDefault && (unset
        ? <span className="fdefault">default: {JSON.stringify(schema.default)}</span>
        : JSON.stringify(value) !== JSON.stringify(schema.default) && <button className="link small" onClick={() => ctx.onChange(path, undefined)}>reset to default ({JSON.stringify(schema.default)})</button>)}
      {!required && !hasDefault && !unset && <button className="link small" onClick={() => ctx.onChange(path, undefined)}>unset</button>}
      <Errors list={errs} />
      {ctx.extra?.(path, value)}
    </>
  );
  if (nested) {
    return (
      <div className="field nested">
        <div className="subform">
          <div className="subform-head"><span>{label(name)}{schema.description && <span className="fdesc" style={{ fontWeight: 400 }}> · {schema.description}</span>}</span></div>
          {control}
          {notes}
        </div>
      </div>
    );
  }
  return <div className="field">{head}<div className="fctl">{control}{notes}</div></div>;
}

function Editor({ schema, value, path, ctx }: { schema: Schema; value: unknown; path: Path; ctx: Ctx }) {
  const t = typeOf(schema);
  const shown = value === undefined ? schema.default : value;
  switch (t) {
    case "boolean":
      return <label className="ctl check"><input type="checkbox" checked={!!shown} onChange={(e) => ctx.onChange(path, e.target.checked)} /> {shown ? "yes" : "no"}</label>;
    case "enum":
      return (
        <select className="in" value={JSON.stringify(shown)} onChange={(e) => ctx.onChange(path, JSON.parse(e.target.value))}>
          {schema.enum!.map((v) => <option key={JSON.stringify(v)} value={JSON.stringify(v)}>{String(v)}</option>)}
        </select>
      );
    case "integer": case "number":
      return <NumberInput value={shown as number | undefined} integer={t === "integer"} min={schema.minimum} max={schema.maximum}
        onChange={(n) => ctx.onChange(path, n)} />;
    case "string":
      return <TextInput value={(shown as string) ?? ""} pattern={schema.pattern} mono={/setup|betza|glyph/i.test(String(path[path.length - 1] ?? path[path.length - 2] ?? ""))}
        onChange={(s) => ctx.onChange(path, s)} />;
    case "array":
      return <ArrayEditor schema={schema} value={(value ?? schema.default ?? []) as unknown[]} path={path} ctx={ctx} />;
    case "record":
      return <RecordEditor schema={schema} value={(value ?? schema.default ?? {}) as Record<string, unknown>} path={path} ctx={ctx} />;
    case "object":
      return <ObjectFields schema={schema} value={value ?? schema.default ?? {}} path={path} ctx={ctx} />;
    default:
      return <JsonInput value={shown} onChange={(v) => ctx.onChange(path, v)} />;
  }
}

/** Number input that keeps what is typed while it is incomplete ("", "-", "1."). */
function NumberInput({ value, integer, min, max, onChange }: { value: number | undefined; integer: boolean; min?: number; max?: number; onChange: (n: number | undefined) => void }) {
  const [text, setText] = useState(value === undefined ? "" : String(value));
  useEffect(() => { if (Number(text) !== value) setText(value === undefined ? "" : String(value)); }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  const range = min !== undefined || max !== undefined ? `${min ?? "…"} to ${max ?? "…"}` : "";
  return (
    <div className="row-gap">
      <input className="in num" type="number" value={text} min={min} max={max} step={integer ? 1 : "any"}
        onChange={(e) => {
          setText(e.target.value);
          const n = Number(e.target.value);
          if (e.target.value.trim() === "") onChange(undefined);
          else if (Number.isFinite(n)) onChange(n);
        }} />
      {range && <span className="muted small">{range}{integer ? ", whole number" : ""}</span>}
    </div>
  );
}

function TextInput({ value, pattern, mono, onChange }: { value: string; pattern?: string; mono?: boolean; onChange: (s: string) => void }) {
  const bad = pattern ? !new RegExp(pattern).test(value) : false;
  return <input className={`in${bad ? " bad" : ""}`} style={mono ? { fontFamily: "ui-monospace, Consolas, monospace", minWidth: 200 } : { minWidth: 260 }} value={value}
    title={pattern ? `pattern ${pattern}` : undefined} onChange={(e) => onChange(e.target.value)} />;
}

/** Edit any JSON value as text (applied when it parses). */
export function JsonInput({ value, onChange, rows = 3 }: { value: unknown; onChange: (v: unknown) => void; rows?: number }) {
  const [text, setText] = useState(() => JSON.stringify(value ?? null));
  const [bad, setBad] = useState(false);
  useEffect(() => { try { if (JSON.stringify(JSON.parse(text)) !== JSON.stringify(value ?? null)) setText(JSON.stringify(value ?? null)); } catch { /* keep the user's text */ } }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <textarea className={`in code short${bad ? " bad" : ""}`} rows={rows} value={text} spellCheck={false}
      onChange={(e) => {
        setText(e.target.value);
        try { onChange(JSON.parse(e.target.value)); setBad(false); } catch { setBad(true); }
      }} />
  );
}

function ArrayEditor({ schema, value, path, ctx }: { schema: Schema; value: unknown[]; path: Path; ctx: Ctx }) {
  const item = schema.items ?? {};
  const complex = ["object", "record", "array"].includes(typeOf(item) ?? "");
  const move = (i: number, d: number) => {
    const a = value.slice();
    [a[i], a[i + d]] = [a[i + d], a[i]];
    ctx.onChange(path, a);
  };
  return (
    <div className="fctl">
      {value.map((v, i) => (
        <div key={i} className={complex ? "subform" : "list-item"}>
          {complex
            ? <><div className="subform-head"><span>#{i + 1}</span><span className="row-gap">
                <button className="btn small" disabled={i === 0} onClick={() => move(i, -1)} title="move up">↑</button>
                <button className="btn small danger" onClick={() => ctx.onChange(path, value.filter((_, j) => j !== i))}>remove</button></span></div>
                <Editor schema={item} value={v} path={[...path, i]} ctx={ctx} /></>
            : <><Editor schema={item} value={v} path={[...path, i]} ctx={ctx} />
                <button className="btn small" disabled={i === 0} onClick={() => move(i, -1)} title="move up">↑</button>
                <button className="btn small danger" onClick={() => ctx.onChange(path, value.filter((_, j) => j !== i))} title="remove">✕</button></>}
          <Errors list={ctx.errors.get(pathKey([...path, i]))} />
        </div>
      ))}
      <div><button className="btn small" disabled={schema.maxItems !== undefined && value.length >= schema.maxItems}
        onClick={() => ctx.onChange(path, [...value, value.length && !complex ? value[value.length - 1] : emptyFor(item)])}>+ add</button>
        {(schema.minItems !== undefined || schema.maxItems !== undefined) && <span className="muted small"> {schema.minItems ?? 0}–{schema.maxItems ?? "∞"} items</span>}</div>
    </div>
  );
}

function RecordEditor({ schema, value, path, ctx }: { schema: Schema; value: Record<string, unknown>; path: Path; ctx: Ctx }) {
  const item = schema.additionalProperties as Schema;
  const keyPattern = schema.propertyNames?.pattern;
  const [newKey, setNewKey] = useState("");
  const keyOk = (k: string) => !!k && !(k in value) && (!keyPattern || new RegExp(keyPattern).test(k));
  return (
    <div className="fctl">
      {Object.entries(value).map(([k, v]) => {
        const side = ctx.extra?.([...path, k], v);
        return (
        <div key={k} className={`subform${side ? " with-extra" : ""}`}>
          <div>
          <div className="subform-head">
            <span className="row-gap">key <KeyInput value={k} ok={(x) => x === k || keyOk(x)} onRename={(to) => ctx.onRename(path, k, to)} />
              {typeof v === "object" && v && "name" in v ? <span className="muted">{String((v as { name: unknown }).name)}</span> : null}</span>
            <button className="btn small danger" onClick={() => ctx.onChange([...path, k], undefined)}>remove</button>
          </div>
          <Editor schema={item} value={v} path={[...path, k]} ctx={ctx} />
          <Errors list={ctx.errors.get(pathKey([...path, k]))} />
          </div>
          {side && <div>{side}</div>}
        </div>
        );
      })}
      <div className="row-gap">
        <input className={`in${newKey && !keyOk(newKey) ? " bad" : ""}`} style={{ width: 90 }} placeholder="new key" value={newKey} onChange={(e) => setNewKey(e.target.value)}
          title={keyPattern ? `pattern ${keyPattern}` : undefined} />
        <button className="btn small" disabled={!keyOk(newKey)} onClick={() => { ctx.onChange([...path, newKey], emptyFor(item)); setNewKey(""); }}>+ add</button>
        {keyPattern && <span className="muted small">keys match {keyPattern}</span>}
      </div>
    </div>
  );
}

function KeyInput({ value, ok, onRename }: { value: string; ok: (k: string) => boolean; onRename: (to: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const commit = () => { if (text !== value && ok(text)) onRename(text); else setText(value); };
  return <input className={`in${ok(text) ? "" : " bad"}`} style={{ width: 60, fontFamily: "ui-monospace, Consolas, monospace" }} value={text}
    onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit(); }} />;
}
