import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { issueText, type Issue } from "../../../games/battle/check.js";
import { createBattle } from "../../../games/battle/engine.js";
import { parseText, type FileText } from "../../../games/battle/files.js";
import { battleJsonSchemas } from "../../../games/battle/format.js";
import { ApiError, libraryApi } from "../../lib/api.js";
import { issuesByPath, setAt } from "../../lib/paths.js";
import { href, navigate } from "../../lib/router.js";
import type { Schema } from "../../lib/schema.js";
import { Seg, Tabs } from "../../ui/common.js";
import { EditorHead, type SaveMessage } from "../EditorHead.js";
import { RuleChecks, ValidNote } from "../RuleChecks.js";
import { SchemaForm } from "../SchemaForm.js";
import { afterSave, isChanged, isUpToDate, look, openDraft, setRules, setText, setValue, textOf, type Draft, type Found, type Look } from "./draft.js";
import { TextFile, type Goal, type Note } from "./TextFile.js";

/**
 * The editor of a battle game: a folder of files, edited here and by hand at the same time. The texts
 * are what is kept and saved; forms change them, too. While something is broken, play and the checks
 * go on with the last version that worked.
 */

type Tab = "rules" | "cards" | "decks" | "problems";
const FAMILY = "battle";
const RULES = "rules.json";

const tabOf = (file: string): Tab =>
  file.startsWith("cards/") ? "cards" : file.startsWith("decks/") ? "decks" : file.startsWith("scenarios/") ? "problems" : "rules";

/** Unsaved changes in this browser tab. `good`: the last files that could be played, if these can't. */
interface Kept { files: FileText[]; base: FileText[]; good?: FileText[] }
const keptKey = (name: string) => `rx.draft.${FAMILY}.${name}`;
function keptFor(name: string): Kept | null {
  const kept = JSON.parse(sessionStorage.getItem(keptKey(name)) ?? "null") as Partial<Kept> | null;
  return kept && Array.isArray(kept.files) && Array.isArray(kept.base) ? kept as Kept : null;
}
function keep(name: string, d: Draft, good?: FileText[]): void {
  if (isChanged(d)) sessionStorage.setItem(keptKey(name), JSON.stringify({ files: d.files, base: d.base, good } satisfies Kept));
  else sessionStorage.removeItem(keptKey(name));
}

/** The last version that could be played. */
interface Good { files: FileText[]; look: Look }

function firstGood(...versions: (FileText[] | undefined)[]): Good | null {
  for (const files of versions) {
    if (!files) continue;
    const found = look(openDraft(files));
    if (found.playable) return { files, look: found };
  }
  return null;
}

export function BattleEditor({ name, preset, files, problems, onSaved }: {
  name: string; preset: boolean;
  /** As they are on disk, and what the server says is wrong with them. */
  files: FileText[]; problems: Issue[];
  onSaved: () => void;
}) {
  const [kept] = useState(() => keptFor(name));
  const [draft, setDraft] = useState<Draft>(() => (kept ? { files: kept.files, base: kept.base } : openDraft(files)));
  const [restored, setRestored] = useState(kept !== null);
  const [msg, setMsg] = useState<SaveMessage | null>(null);
  const [tab, setTab] = useState<Tab>("rules");
  const [goal, setGoal] = useState<Goal | null>(null);

  // Typing comes first; what is worked out from the texts follows.
  const settled = useDeferredValue(draft.files);
  const seen = useMemo(() => look(openDraft(settled)), [settled]);
  // What only the server can say: a file's name that it wouldn't save.
  const unsavable = useMemo(() => {
    const known = new Set(look(openDraft(files)).problems.map(issueText));
    return problems.filter((p) => !known.has(issueText(p)));
  }, [files, problems]);

  const [firstVersion] = useState(() => (seen.playable ? null : firstGood(kept?.good, draft.base, files)));
  const good = useRef<Good | null>(firstVersion);
  if (seen.playable) good.current = { files: settled, look: seen };
  const rules = good.current?.look.battle ?? null, rulesText = rules && JSON.stringify(rules);
  const game = useMemo(() => (rules ? createBattle(rules) : undefined), [rulesText]);
  const steadyRules = useMemo(() => rules, [rulesText]);
  const savedRules = useMemo(() => look(openDraft(draft.base)).battle, [draft.base]);
  const changed = useMemo(() => {
    if (!savedRules || !steadyRules) return [];
    const [a, b] = [savedRules, steadyRules] as unknown as Record<string, unknown>[];
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
  }, [savedRules, steadyRules]);

  const dirty = isChanged(draft);
  const latest = useRef(draft);
  latest.current = draft;
  useEffect(() => keep(name, draft, seen.playable ? undefined : good.current?.files), [name, draft, seen]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [dirty]);

  // Every tab stays in the page, so its texts keep their cursor; where the page was scrolled to is kept here.
  const scrolls = useRef<Partial<Record<Tab, number>>>({}), scrollBack = useRef<number | null>(null);
  const openTab = (t: Tab) => {
    if (t === tab) return;
    scrolls.current[tab] = scrollY;
    scrollBack.current = scrolls.current[t] ?? null;
    setTab(t);
  };
  useLayoutEffect(() => {
    if (scrollBack.current !== null) scrollTo({ top: scrollBack.current });
    scrollBack.current = null;
  }, [tab]);
  const goTo = ({ file, line }: Goal) => {
    openTab(tabOf(file));
    scrollBack.current = null;
    setGoal({ file, line });
  };

  const loadFromDisk = async () => {
    if (isChanged(latest.current) && !confirm("Load the files as they are on disk? Your unsaved changes here will be gone.")) return;
    try {
      setDraft(openDraft((await libraryApi.ruleset(FAMILY, name)).files!));
      setRestored(false);
      setMsg({ ok: true, text: "Loaded the files from disk." });
      onSaved();
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  };
  const save = async (as?: string) => {
    setMsg(null);
    const sent = latest.current;
    try {
      const saved = await libraryApi.saveFiles(FAMILY, as ?? name, sent.files, as === undefined ? sent.base : null);
      const now = afterSave(latest.current, sent, saved.files);
      onSaved();
      if (as !== undefined) {
        sessionStorage.removeItem(keptKey(name));
        keep(as, now);
        navigate(href("rulesets", FAMILY, as));
        return;
      }
      setDraft(now);
      setRestored(false);
      setMsg({ ok: true, text: "Saved." });
    } catch (e) {
      const conflict = as === undefined && e instanceof ApiError && e.status === 409;
      setMsg({
        ok: false, text: `Not saved: ${(e as Error).message}`,
        more: conflict && <div style={{ marginTop: 6 }}><button className="btn small" onClick={loadFromDisk}>Load the files from disk</button></div>,
      });
    }
  };
  const remove = async () => {
    if (!confirm(`Delete the game "${name}" with all its files? This cannot be undone from the app.`)) return;
    try {
      await libraryApi.deleteRuleset(FAMILY, name);
      sessionStorage.removeItem(keptKey(name));
      onSaved();
      navigate(href("rulesets"));
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  };
  const play = () => {
    const unsaved = dirty || !seen.playable;
    if (unsaved) sessionStorage.setItem("rx.playDraft", JSON.stringify({ family: FAMILY, name, rules }));
    navigate(href("play", { family: FAMILY, ruleset: name, draft: unsaved ? 1 : undefined }));
  };
  // Restored changes may belong to files that have changed on disk since: then back to the newer ones.
  const revert = () => { setDraft(openDraft(restored ? files : draft.base)); setRestored(false); setMsg(null); };

  const oneFile = draft.files.length === 1 && draft.files[0].path === RULES;
  const wrong = seen.problems.length + unsavable.length;
  const blocked = !seen.savable || unsavable.length > 0;
  const toFix = wrong + seen.failing.length;
  const old = !seen.playable && good.current ? good.current.look : null;
  const change = (path: string) => (text: string) => setDraft((d) => setText(d, path, text));

  /** The notes beside a file: what is wrong there, and what its cards do. */
  const notesOf = (path: string): Note[] => {
    const lines = (textOf(settled, path) ?? "").split("\n");
    const at = (card: string) => lines.findIndex((l) => l.trimStart().startsWith(`${JSON.stringify(card)}:`)) + 1;
    return [
      ...seen.problems.filter((p) => p.file === path).map((p): Note => ({ line: p.line, kind: "problem", text: p.message })),
      ...seen.warnings.filter((p) => p.file === path).map((p): Note => ({ line: p.line, kind: "warning", text: p.message })),
      ...seen.cards.filter((c) => c.file === path).map((c): Note => ({ line: c.line, kind: "reads", text: c.reads })),
      ...(old?.cards ?? []).filter((c) => c.file === path && at(c.name)).map((c): Note => ({ line: at(c.name), kind: "old", text: c.reads })),
    ];
  };
  const textFile = (path: string, inTab: Tab, open = true) => (
    <TextFile key={path} path={path} text={textOf(draft.files, path) ?? ""} notes={notesOf(path)} goal={goal && tabOf(goal.file) === inTab ? goal : null}
      shown={open && tab === inTab} onChange={change(path)} />
  );
  const cardFiles = draft.files.filter((f) => f.path.startsWith("cards/")).map((f) => f.path);
  const scenarioFiles = draft.files.filter((f) => f.path.startsWith("scenarios/")).map((f) => f.path);
  const errorsIn: ErrorsIn = (file, inside = []) =>
    issuesByPath(seen.problems.filter((p) => p.file === file && inside.every((k, i) => p.at[i] === k)).map((p) => ({ path: p.at.slice(inside.length), message: p.message })));

  return (
    <>
      <EditorHead family={FAMILY} name={name} preset={preset} file={`rulesets/${FAMILY}/${name}${oneFile ? "" : "/"}`} dirty={dirty} msg={msg}
        cantSave={blocked ? "fix the problems first" : undefined} cantCheck={rules ? undefined : "fix the problems first"}
        play={{ can: rules !== null, extra: !seen.playable ? "last version that worked" : dirty ? "unsaved" : undefined, go: play }} quickRules={rules}
        restored={restored && <>Restored unsaved changes from earlier in this browser tab.{isUpToDate(draft, files) ? "" : " The files on disk have changed since then, so these can only be saved under another name."}</>}
        onSave={save} onRevert={revert} onDelete={remove}>
        {wrong > 0 ? (
          <div className="errors">
            <b>{wrong} problem{wrong > 1 ? "s" : ""}{blocked ? `; the game can be saved once ${wrong > 1 ? "they are" : "it is"} fixed` : " in the scenarios"}:</b>
            {seen.problems.slice(0, 3).map((p, i) => <Finding key={i} found={p} onGo={goTo} />)}
            {unsavable.map((p, i) => <div key={i}>{issueText(p)}</div>)}
            {seen.problems.length > 3 && <div><button className="link" onClick={() => openTab("problems")}>… and {seen.problems.length - 3} more</button></div>}
            {!seen.playable && rules && <div className="muted small" style={{ marginTop: 4 }}>Until then, Play, the quick check and the preview below use the last version that worked.</div>}
          </div>
        ) : <ValidNote family={FAMILY} game={game!} />}
        {seen.failing.length > 0 && (
          <div className="notice" style={{ marginTop: 8 }}>
            {seen.failing.length} of {seen.scenarios} scenarios {seen.failing.length === 1 ? "doesn't" : "don't"} end as {seen.failing.length === 1 ? "it says" : "they say"}. <button className="link" onClick={() => openTab("problems")}>See which</button>
          </div>
        )}
      </EditorHead>

      <section className="card">
        <div className="battle-tabs">
          <Tabs value={tab} onChange={openTab} options={[
            { id: "rules", label: "Rules" }, { id: "cards", label: "Cards" }, { id: "decks", label: "Decks" },
            { id: "problems", label: toFix ? `Problems (${toFix})` : "Problems" },
          ]} />
        </div>
        <div hidden={tab !== "rules"}>
          <RulesTab text={textOf(draft.files, RULES) ?? ""} rules={seen.rules} errors={errorsIn(RULES)} goal={goal}
            onChange={(v) => setDraft((d) => setRules(d, v))}>{(open) => textFile(RULES, "rules", open)}</RulesTab>
        </div>
        <div hidden={tab !== "cards"}>
          <p className="muted small">Beside each card is what the tool reads from it. The words that cards are written with are explained in <code>docs/battle-blocks.md</code>.
            {old && " Until the problems are fixed, the grey sentences are those of the last version that worked."}</p>
          {(cardFiles.length || !oneFile ? cardFiles : [RULES]).map((path) => <div key={path} className="ft-file"><h3 className="sub-h"><code>{path}</code></h3>{textFile(path, "cards")}</div>)}
          {!cardFiles.length && !oneFile && <p className="muted">This game has no files in <code>cards/</code>.</p>}
        </div>
        <div hidden={tab !== "decks"}>
          <DecksTab files={draft.files} rules={seen.rules} warnings={seen.warnings} errorsIn={errorsIn} goal={goal}
            onChange={(path, v) => setDraft((d) => setValue(d, path, v))} textFile={(path, open) => textFile(path, "decks", open)} />
        </div>
        <div hidden={tab !== "problems"}>
          <h3 className="sub-h">Problems</h3>
          {wrong === 0 && <p className="muted">None.</p>}
          {seen.problems.map((p, i) => <Finding key={i} found={p} onGo={goTo} />)}
          {unsavable.map((p, i) => <div key={i} className="finding">{issueText(p)}</div>)}
          {seen.warnings.length > 0 && <><h3 className="sub-h" style={{ marginTop: 14 }}>Warnings <span className="muted small">the game can be played, but this looks wrong</span></h3>
            {seen.warnings.map((p, i) => <Finding key={i} found={p} onGo={goTo} />)}</>}
          <h3 className="sub-h" style={{ marginTop: 14 }}>Scenarios <span className="muted small">small tests: a position, some moves, and how it must stand afterwards</span></h3>
          {!seen.battle ? <p className="muted">They can run once the problems are fixed.</p>
            : seen.failing.length === 0 ? <p className="muted">{seen.scenarios ? `All ${seen.scenarios} are as they should be.` : "This game has none."}</p>
              : <>
                <p className="muted small">These end differently now. If you meant to change that, change what the scenario expects; if not, undo the change that did it.</p>
                {seen.failing.map((f, i) => (
                  <div key={i} className="finding">
                    <button className="link" onClick={() => goTo(f)}>{f.scenario}</button> <span className="muted small">{f.file}, line {f.line}</span>
                    {f.why.map((w, j) => <div key={j}>{w}</div>)}
                  </div>
                ))}
              </>}
          {scenarioFiles.map((path) => <div key={path} className="ft-file"><h3 className="sub-h"><code>{path}</code></h3>{textFile(path, "problems")}</div>)}
        </div>
      </section>

      <RuleChecks family={FAMILY} game={game} rules={steadyRules} saved={savedRules} changed={changed} />
    </>
  );
}

/** A problem or warning; a click opens its file at the line. */
function Finding({ found, onGo }: { found: Found; onGo: (g: Goal) => void }) {
  return <div className="finding"><button className="link" onClick={() => onGo(found)}>{found.place}</button>: {found.message}</div>;
}

const without = (schema: Schema, ...fields: string[]): Schema =>
  ({ ...schema, properties: Object.fromEntries(Object.entries(schema.properties!).filter(([k]) => !fields.includes(k))) });

/** The problems in a file by their place in it, or in the part of it at `inside`. */
type ErrorsIn = (file: string, inside?: string[]) => Map<string, string[]>;

const FORM_OR_TEXT = [{ id: "form", label: "Form" }, { id: "text", label: "Text" }] as const;

/** A file's form, or its text: the text also while the file can't be read, or when a line in it was asked for. */
function useFormOrText(path: string, goal: Goal | null): ["form" | "text", (v: "form" | "text") => void] {
  const [view, setView] = useState<"form" | "text">("form");
  useLayoutEffect(() => { if (goal?.file === path) setView("text"); }, [goal]); // eslint-disable-line react-hooks/exhaustive-deps
  return [view, setView];
}

/** The rules without cards and decks, which have tabs of their own. `rules`: the whole ruleset, whose words the form offers. */
function RulesTab({ text, rules, errors, goal, onChange, children }: {
  text: string; rules: unknown; errors: Map<string, string[]>; goal: Goal | null; onChange: (rules: unknown) => void; children: (open: boolean) => React.ReactNode;
}) {
  const [view, setView] = useFormOrText(RULES, goal);
  const parsed = useMemo(() => parseText(text), [text]);
  const root = useMemo(() => battleJsonSchemas(rules).rules as Schema, [rules]);
  const form = "value" in parsed && view === "form";
  return (
    <>
      <FileHead path={RULES} view={form ? "form" : "text"} canForm={"value" in parsed} onView={setView} />
      {form && <SchemaForm schema={without(root, "$schema", "format", "cards", "decks")} root={root} value={parsed.value} errors={errors} onChange={onChange} partial compact />}
      <div hidden={form}>{children(!form)}</div>
    </>
  );
}

function FileHead({ path, title, view, canForm, onView }: { path: string; title?: string; view: "form" | "text"; canForm: boolean; onView: (v: "form" | "text") => void }) {
  return (
    <div className="card-head">
      <h3 className="sub-h">{title} <code>{path}</code></h3>
      {canForm ? <Seg label={`Show ${path} as`} value={view} onChange={onView} options={[...FORM_OR_TEXT]} />
        : <span className="muted small">The form is back once the file can be read.</span>}
    </div>
  );
}

function DecksTab({ files, rules, warnings, errorsIn, goal, onChange, textFile }: {
  files: FileText[]; rules: unknown; warnings: Found[]; errorsIn: ErrorsIn; goal: Goal | null;
  onChange: (path: string, value: unknown) => void; textFile: (path: string, open: boolean) => React.ReactNode;
}) {
  const schemas = useMemo(() => battleJsonSchemas(rules) as Record<"rules" | "deck", Schema>, [rules]);
  const paths = files.filter((f) => f.path.startsWith("decks/")).map((f) => f.path);
  // A game in one file has its decks there.
  const parsed = useMemo(() => parseText(textOf(files, RULES) ?? ""), [files]), whole = "value" in parsed ? parsed.value as any : null;
  const inside = Object.entries((whole?.decks ?? {}) as Record<string, unknown>).filter(([k, v]) => k !== "note" && v !== null && typeof v === "object");
  const inRules = schemas.rules.properties!.decks.additionalProperties as Schema;
  return (
    <div className="decks">
      {paths.map((path) => (
        <DeckFile key={path} path={path} text={textOf(files, path)!} schema={schemas.deck} errors={errorsIn(path)} warnings={warnings.filter((w) => w.file === path)}
          goal={goal} onChange={(v) => onChange(path, v)}>{(open) => textFile(path, open)}</DeckFile>
      ))}
      {inside.map(([deck, value]) => (
        <div key={deck} className="subform">
          <h3 className="sub-h">{deck} <DeckSize value={value} /> <code>{RULES}</code></h3>
          <DeckForm schema={inRules} root={schemas.rules} value={value} warnings={warnings.filter((w) => w.path[0] === "decks" && w.path[1] === deck)}
            errors={errorsIn(RULES, ["decks", deck])} onChange={(v) => onChange(RULES, setAt(whole, ["decks", deck], v))} />
        </div>
      ))}
      {!paths.length && !inside.length && <p className="muted">This game has no decks yet.</p>}
    </div>
  );
}

function DeckFile({ path, text, schema, errors, warnings, goal, onChange, children }: {
  path: string; text: string; schema: Schema; errors: Map<string, string[]>; warnings: Found[]; goal: Goal | null; onChange: (v: unknown) => void; children: (open: boolean) => React.ReactNode;
}) {
  const [view, setView] = useFormOrText(path, goal);
  const parsed = useMemo(() => parseText(text), [text]), form = "value" in parsed && view === "form";
  return (
    <div className={`subform${form ? "" : " wide"}`}>
      <FileHead path={path} view={form ? "form" : "text"} canForm={"value" in parsed} onView={setView} />
      {form && <><DeckSize value={parsed.value} /><DeckForm schema={schema} root={schema} value={parsed.value} errors={errors} warnings={warnings} onChange={onChange} /></>}
      <div hidden={form}>{children(!form)}</div>
    </div>
  );
}

function DeckForm({ schema, root, value, errors, warnings, onChange }: {
  schema: Schema; root: Schema; value: unknown; errors: Map<string, string[]>; warnings: Found[]; onChange: (v: unknown) => void;
}) {
  return (
    <>
      {warnings.map((w, i) => <div key={i} className="ft-note warning">{w.message}</div>)}
      <SchemaForm schema={without(schema, "$schema")} root={root} value={value} errors={errors} onChange={onChange} partial compact />
    </>
  );
}

/** "30 cards". */
function DeckSize({ value }: { value: unknown }) {
  const counts = Object.values((value as { cards?: Record<string, unknown> } | null)?.cards ?? {}).filter((n) => typeof n === "number");
  const total = counts.reduce((a, b) => a + b, 0);
  return <span className="muted small">{total} card{total === 1 ? "" : "s"}, {counts.length} different</span>;
}
