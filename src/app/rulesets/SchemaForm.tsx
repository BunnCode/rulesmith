import { useEffect, useState, type ReactNode } from "react";
import { syncText, typed, unfinished } from "../lib/number-box.js";
import { pathKey, renameKey, setAt, type Path } from "../lib/paths.js";
import { ASIDE, branchOf, changeForm, choicesOf, follow, insteadOf, isKind, skeleton, typeOf, wordsOf, type Schema } from "../lib/schema.js";

export type { Schema } from "../lib/schema.js";

/**
 * A form generated from a JSON Schema (the family's Zod schema via z.toJSONSchema, input
 * form), so every knob a family adds to its schema appears here with its description,
 * range and default, without UI code. Values are edited as plain JSON; fields left at
 * their default stay out of the ruleset (as when writing it by hand).
 *
 * Supported: objects, records (additionalProperties), arrays, string / number / integer /
 * boolean, enums, `$ref` and `anyOf` (a menu of the forms a value can take). Anything else is
 * edited as a JSON snippet.
 */

interface Ctx {
  /** Where the definitions are that a `$ref` names. */
  root: Schema;
  /** Optional fields that aren't set are offered in one menu for each object, not in a row each. */
  compact?: boolean;
  errors: Map<string, string[]>;
  onChange: (path: Path, value: unknown) => void;
  /** Rename a record key (path = the record). */
  onRename: (path: Path, from: string, to: string) => void;
  /** Optional per-field extras (e.g. a piece preview next to a Betza string). */
  extra?: (path: Path, value: unknown) => ReactNode;
  /** Don't offer to remove fields the schema doesn't list (the form shows part of a larger object). */
  partial?: boolean;
}

export function SchemaForm({ schema, root = schema, value, onChange, errors, extra, partial, compact }: {
  schema: Schema; root?: Schema; value: unknown; onChange: (v: unknown) => void; errors: Map<string, string[]>; extra?: Ctx["extra"]; partial?: boolean; compact?: boolean;
}) {
  const ctx: Ctx = {
    root,
    compact,
    errors,
    onChange: (path, v) => onChange(setAt(value, path, v)),
    onRename: (path, from, to) => {
      const rec = (path.reduce<any>((o, k) => o?.[k], value) ?? {}) as Record<string, unknown>;
      onChange(setAt(value, path, renameKey(rec, from, to)));
    },
    extra,
    partial,
  };
  return <div className={`form${compact ? " compact" : ""}`}>{isOther(schema, value, ctx) ? <OtherKind schema={schema} value={value} path={[]} ctx={ctx} /> : <ObjectFields schema={schema} value={value} path={[]} ctx={ctx} />}</div>;
}

/**
 * Whether a value is of another kind than its editor is for. In the forms that aren't compact, only
 * where that editor would fail or drop it; null counts there as not set.
 */
function isOther(schema: Schema, value: unknown, ctx: Ctx): boolean {
  const type = typeOf(schema), holds = type === "array" || type === "record" || type === "object";
  if (value === undefined || type === "enum" || type === "choice" || (!ctx.compact && (value === null || !holds))) return false;
  return !isKind(schema, value, ctx.root);
}

const KINDS: Record<string, string> = { array: "a list", record: "fields in { }", object: "fields in { }", integer: "a whole number", number: "a number", string: "a text", boolean: "true or false" };

const short = (v: unknown): string => {
  const text = JSON.stringify(v);
  return text.length > 80 ? `${text.slice(0, 79)}…` : text;
};

/** A value that its editor can't show: what is there, what belongs there, and something to put in its place. */
function OtherKind({ schema, value, path, ctx }: { schema: Schema; value: unknown; path: Path; ctx: Ctx }) {
  const start = insteadOf(schema, value, ctx.root);
  return (
    <div className="row-gap">
      <code>{short(value)}</code>
      <span className="ferr">This should be {KINDS[typeOf(schema) ?? ""] ?? "something else"}.</span>
      <button className="btn small" onClick={() => ctx.onChange(path, start)}>use {short(start)}</button>
    </div>
  );
}


/** A field's name as words. A name that starts with a capital isn't a field's but the writer's own (a card's, say). */
const label = (name: string) => (/^[a-z]/.test(name) ? name.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase()) : name);

function emptyFor(schema: Schema, ctx: Ctx): unknown {
  if (ctx.compact) return skeleton(schema, ctx.root);
  const s = follow(schema, ctx.root);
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
export function ValueInput({ schema, root = schema, value, onChange }: { schema: Schema; root?: Schema; value: unknown; onChange: (v: unknown) => void }) {
  const ctx: Ctx = { root, errors: new Map(), onChange: (path, v) => onChange(setAt(value, path, v)), onRename: () => {} };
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
  const fields = Object.entries(schema.properties ?? {});
  const unset = ctx.compact ? fields.filter(([key]) => obj[key] === undefined && !required.has(key)) : [];
  return (
    <>
      {fields.filter((f) => !unset.includes(f)).map(([key, sub]) => (
        <Field key={key} name={key} schema={sub} value={obj[key]} path={[...path, key]} required={required.has(key)} ctx={ctx} />
      ))}
      {named && <RecordEditor schema={{ additionalProperties: named }} value={Object.fromEntries(extraKeys.map((k) => [k, obj[k]]))} taken={known} path={path} ctx={ctx} />}
      {unset.some(([key]) => !ASIDE.includes(key)) && (
        <div className="fadd">
          <select className="in" value="" aria-label="Add a field" onChange={(e) => ctx.onChange([...path, e.target.value], emptyFor(schema.properties![e.target.value], ctx))}>
            <option value="">+ add…</option>
            {unset.map(([key, sub]) => <option key={key} value={key}>{key}{follow(sub, ctx.root).description ? `: ${follow(sub, ctx.root).description}` : ""}</option>)}
          </select>
        </div>
      )}
      {unknownKeys.map((k) => (
        <div className="field" key={k}>
          <div className="flabel">{k}<span className="fdesc">{ctx.compact ? "not known here" : "not part of this family's schema"}</span></div>
          <div className="fctl"><button className="btn small danger" onClick={() => ctx.onChange([...path, k], undefined)}>remove “{k}”</button>
            <Errors list={ctx.errors.get(pathKey([...path, k]))} /></div>
        </div>
      ))}
    </>
  );
}

const Errors = ({ list }: { list?: string[] }) => (list?.length ? <div className="ferr">{list.join("; ")}</div> : null);

function Field({ name, schema: given, value, path, required, ctx }: { name: string; schema: Schema; value: unknown; path: Path; required: boolean; ctx: Ctx }) {
  const schema = follow(given, ctx.root), t = typeOf(schema);
  const hasDefault = schema.default !== undefined;
  const unset = value === undefined, removable = !required && !hasDefault && !unset;
  const errs = ctx.errors.get(pathKey(path));
  const items = t === "array" && schema.items ? typeOf(follow(schema.items, ctx.root)) : undefined;
  const nested = t === "object" || t === "record" || (t === "choice" && typeof value === "object") || ["object", "record", "choice"].includes(items ?? "");
  const head = (
    <div className="flabel">
      {label(name)}{required || ctx.compact ? "" : <span className="muted small"> (optional)</span>}
      {schema.description && <span className="fdesc">{schema.description}</span>}
    </div>
  );
  let control: ReactNode;
  if (unset && !required && !hasDefault) {
    control = <div className="row-gap"><span className="muted small">not set</span><button className="btn small" onClick={() => ctx.onChange(path, emptyFor(schema, ctx))}>set</button></div>;
  } else {
    control = <Editor schema={schema} value={value} path={path} ctx={ctx} />;
  }
  const notes = (
    <>
      {hasDefault && (unset
        ? <span className="fdefault">default: {JSON.stringify(schema.default)}</span>
        : JSON.stringify(value) !== JSON.stringify(schema.default) && <button className="link small" onClick={() => ctx.onChange(path, undefined)}>reset to default ({JSON.stringify(schema.default)})</button>)}
      {removable && !(nested && ctx.compact) && <button className="link small" onClick={() => ctx.onChange(path, undefined)}>{ctx.compact ? "remove" : "unset"}</button>}
      <Errors list={errs} />
      {ctx.extra?.(path, value)}
    </>
  );
  if (nested) {
    return (
      <div className="field nested">
        <div className="subform">
          <div className="subform-head"><span>{label(name)}{schema.description && <span className="fdesc" style={{ fontWeight: 400 }}> · {schema.description}</span>}</span>
            {removable && ctx.compact && <button className="btn small danger" onClick={() => ctx.onChange(path, undefined)}>remove</button>}</div>
          {control}
          {notes}
        </div>
      </div>
    );
  }
  return <div className="field">{head}<div className="fctl">{control}{notes}</div></div>;
}

function Editor({ schema: given, value, path, ctx }: { schema: Schema; value: unknown; path: Path; ctx: Ctx }) {
  const schema = follow(given, ctx.root), t = typeOf(schema);
  const shown = value === undefined ? schema.default : value;
  if (isOther(schema, value, ctx)) return <OtherKind schema={schema} value={value} path={path} ctx={ctx} />;
  switch (t) {
    case "boolean":
      return <label className="ctl check"><input type="checkbox" checked={!!shown} onChange={(e) => ctx.onChange(path, e.target.checked)} /> {shown ? "yes" : "no"}</label>;
    case "enum": {
      const words = wordsOf(schema).map((v) => JSON.stringify(v)), known = words.includes(JSON.stringify(shown));
      return (
        <select className={`in${known ? "" : " bad"}`} value={known ? JSON.stringify(shown) : ""} onChange={(e) => ctx.onChange(path, JSON.parse(e.target.value))}>
          {!known && <option value="" disabled>{shown === undefined ? "choose…" : `${typeof shown === "object" ? short(shown) : String(shown)} (unknown)`}</option>}
          {words.map((v) => <option key={v} value={v}>{String(JSON.parse(v))}</option>)}
        </select>
      );
    }
    case "choice":
      return <ChoiceEditor schema={schema} value={shown} path={path} ctx={ctx} />;
    case "integer": case "number":
      return <NumberInput value={shown as number | undefined} keep={!!ctx.compact} integer={t === "integer"} min={schema.minimum} max={schema.maximum}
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

/** A value that can take several forms: a menu of them, and the fields of the one it has. */
function ChoiceEditor({ schema, value, path, ctx }: { schema: Schema; value: unknown; path: Path; ctx: Ctx }) {
  const choices = choicesOf(schema, ctx.root), at = branchOf({ anyOf: choices.map((c) => c.schema) }, value, ctx.root);
  const chosen = choices[at] && follow(choices[at].schema, ctx.root);
  return (
    <div className="fchoice">
      <select className={`in${chosen ? "" : " bad"}`} value={at} aria-label="Form" onChange={(e) => ctx.onChange(path, changeForm(value, choices[Number(e.target.value)].schema, ctx.root))}>
        {!chosen && <option value={-1} disabled>{value === undefined ? "choose…" : `${short(value)} (unknown)`}</option>}
        {choices.map((c, i) => <option key={i} value={i}>{c.label}</option>)}
      </select>
      {chosen && typeOf(chosen) !== "enum" && <Editor schema={chosen} value={value} path={path} ctx={ctx} />}
    </div>
  );
}

/**
 * Number input that keeps what is typed while it is incomplete ("", "-", "1."). `keep`: while it is empty it is
 * only marked, and leaving it brings the last number back.
 */
function NumberInput({ value, keep, integer, min, max, onChange }: { value: number | undefined; keep: boolean; integer: boolean; min?: number; max?: number; onChange: (n: number | undefined) => void }) {
  const [text, setText] = useState(value === undefined ? "" : String(value));
  const empty = keep && unfinished(text, value);
  useEffect(() => setText(syncText(text, value, keep)), [value]); // eslint-disable-line react-hooks/exhaustive-deps
  const range = min !== undefined || max !== undefined ? `${min ?? "…"} to ${max ?? "…"}` : "";
  return (
    <div className="row-gap">
      <input className={`in num${empty ? " bad" : ""}`} type="number" placeholder={keep ? "number?" : undefined} value={text} min={min} max={max} step={integer ? 1 : "any"}
        onChange={(e) => {
          setText(e.target.value);
          const next = typed(e.target.value, keep);
          if (next.send) onChange(next.value);
        }} onBlur={keep ? () => setText(syncText(text, value, true)) : undefined} />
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
  // A list with a place for each item has nothing to add, move or remove.
  if (schema.prefixItems) {
    return <div className="fctl">{schema.prefixItems.map((item, i) => (
      <div key={i} className="list-item"><span className="muted small">{i + 1}.</span><Editor schema={item} value={value[i]} path={[...path, i]} ctx={ctx} /><Errors list={ctx.errors.get(pathKey([...path, i]))} /></div>
    ))}</div>;
  }
  const item = schema.items || {};
  const complex = ["object", "record", "array", "choice"].includes(typeOf(follow(item, ctx.root)) ?? "");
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
        onClick={() => ctx.onChange(path, [...value, value.length && !complex ? value[value.length - 1] : emptyFor(item, ctx)])}>+ add</button>
        {(schema.minItems !== undefined || schema.maxItems !== undefined) && <span className="muted small"> {schema.minItems ?? 0}–{schema.maxItems ?? "∞"} items</span>}</div>
    </div>
  );
}

/** `taken`: names that a new entry can't have, beside those there are. */
function RecordEditor({ schema, value, path, ctx, taken = [] }: { schema: Schema; value: Record<string, unknown>; path: Path; ctx: Ctx; taken?: string[] }) {
  const item = schema.additionalProperties as Schema;
  const keyPattern = schema.propertyNames?.pattern;
  const [newKey, setNewKey] = useState(""), word = ctx.compact ? "name" : "key";
  const keyOk = (k: string) => !!k && !(k in value) && !taken.includes(k) && (!keyPattern || new RegExp(keyPattern).test(k));
  return (
    <div className="fctl">
      {Object.entries(value).map(([k, v]) => {
        const side = ctx.extra?.([...path, k], v);
        return (
        <div key={k} className={`subform${side ? " with-extra" : ""}`}>
          <div>
          <div className="subform-head">
            <span className="row-gap">{word} <KeyInput wide={ctx.compact} value={k} ok={(x) => x === k || keyOk(x)} onRename={(to) => ctx.onRename(path, k, to)} />
              {typeof v === "object" && v && "name" in v && typeof v.name !== "object" ? <span className="muted">{String(v.name)}</span> : null}</span>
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
        <input className={`in${newKey && !keyOk(newKey) ? " bad" : ""}`} style={{ width: ctx.compact ? 160 : 90 }} placeholder={`new ${word}`} value={newKey} onChange={(e) => setNewKey(e.target.value)}
          title={keyPattern ? `pattern ${keyPattern}` : undefined} />
        <button className="btn small" disabled={!keyOk(newKey)} onClick={() => { ctx.onChange([...path, newKey], emptyFor(item, ctx)); setNewKey(""); }}>+ add</button>
        {keyPattern && <span className="muted small">keys match {keyPattern}</span>}
      </div>
    </div>
  );
}

function KeyInput({ value, ok, onRename, wide }: { value: string; ok: (k: string) => boolean; onRename: (to: string) => void; wide?: boolean }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const commit = () => { if (text !== value && ok(text)) onRename(text); else setText(value); };
  return <input className={`in${ok(text) ? "" : " bad"}`} style={{ width: wide ? 160 : 60, fontFamily: "ui-monospace, Consolas, monospace" }} value={text}
    onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit(); }} />;
}
