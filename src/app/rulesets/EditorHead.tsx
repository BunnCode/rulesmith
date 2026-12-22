import { useState, type ReactNode } from "react";
import { href } from "../lib/router.js";
import { Card } from "../ui/common.js";
import { QuickCheck } from "../ui/QuickCheck.js";

/** What the last save (or try) came to. `more`: what can be done about it. */
export interface SaveMessage { ok: boolean; text: string; more?: ReactNode }

/** The top of a ruleset's editor: saving, reverting, playing, and the quick check. `children`: what is wrong with it. */
export function EditorHead({ family, name, preset, file, dirty, cantSave, play, quickRules, cantCheck, msg, restored, onSave, onRevert, onDelete, children }: {
  family: string; name: string; preset: boolean;
  /** Where it is kept, for people. */
  file: string;
  dirty: boolean;
  /** Why it can't be saved, if it can't. */
  cantSave?: string;
  /** `extra`: what will be played, if that isn't the saved version. */
  play: { can: boolean; extra?: string; go: () => void };
  /** What the quick check plays, and why it can't. */
  quickRules: unknown; cantCheck?: string;
  msg: SaveMessage | null;
  /** Unsaved changes from earlier were found; says so. */
  restored: ReactNode;
  /** `as`: under another name. */
  onSave: (as?: string) => void; onRevert: () => void; onDelete: () => void;
  children: ReactNode;
}) {
  const [saveAs, setSaveAs] = useState(preset ? `my-${name}` : `${name}-copy`);
  const wrongName = /^[\w.-]+$/.test(saveAs) && !saveAs.includes("..") ? undefined : "use letters, digits, - _ . and no spaces";
  return (
    <Card title={<>{name} <span className="muted small">· {family}{preset ? " · built-in preset (read-only)" : ` · ${file}`}{dirty ? " · unsaved changes" : ""}</span></>}>
      <div className="row-gap" style={{ marginBottom: 10 }}>
        {!preset && <button className="btn primary" disabled={!dirty || !!cantSave} onClick={() => onSave()} title={cantSave ?? ""}>Save</button>}
        <input className="in" style={{ width: 170 }} value={saveAs} onChange={(e) => setSaveAs(e.target.value)} aria-label="Save as name" />
        <button className={`btn${preset ? " primary" : ""}`} disabled={!!cantSave || !!wrongName} onClick={() => onSave(saveAs)} title={wrongName ?? cantSave ?? ""}>Save as</button>
        {wrongName && <span className="small" role="status">{wrongName}</span>}
        <button className="btn" disabled={!dirty} onClick={onRevert}>Revert</button>
        <span className="spacer" />
        <button className="btn" disabled={!play.can} onClick={play.go}>Play{play.extra ? ` (${play.extra})` : ""}</button>
        <a className="btn" href={href("experiments", "new", { family, ruleset: name })} title="A sweep with axes of variation based on this ruleset (uses the saved version)">New experiment</a>
        {!preset && <button className="btn danger" onClick={onDelete}>Delete</button>}
      </div>
      {restored && <div className="notice" style={{ marginBottom: 8 }}>{restored} <button className="link" onClick={onRevert}>discard them</button></div>}
      {msg && <div className={`errors${msg.ok ? " ok" : ""}`} style={{ marginBottom: 8 }}>{msg.text}{msg.more}</div>}
      <QuickCheck family={family} name={name} rules={quickRules} disabled={cantCheck} />
      <div style={{ marginTop: 10 }}>{children}</div>
    </Card>
  );
}
