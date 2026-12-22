import { Component, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { parseText } from "../../../games/battle/files.js";
import { Seg } from "../../ui/common.js";
import type { Goal } from "./TextFile.js";

/**
 * A file as a form or as text. The text is shown, too, when the file can't be read, when a line in it
 * was asked for, and when the form fails: whatever is in a file, its text can be reached. It then stays
 * until the form is picked, so that it never goes away under somebody's typing.
 */

type View = "form" | "text";

/** What to show of a file, after `view`. */
export const viewOf = (view: View, readable: boolean): View => (readable ? view : "text");

export function FormOrText({ path, text, goal, form, children }: {
  path: string; text: string; goal: Goal | null;
  form: (value: unknown) => ReactNode;
  /** The text's box; `open`: whether it can be seen. */
  children: (open: boolean) => ReactNode;
}) {
  const [view, setView] = useState<View>("form");
  /** The text that the form failed on. */
  const [failedOn, setFailedOn] = useState<string | null>(null);
  const parsed = useMemo(() => parseText(text), [text]), readable = "value" in parsed, now = viewOf(view, readable);
  if (now !== view) setView(now);
  useLayoutEffect(() => { if (goal?.file === path) setView("text"); }, [goal]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <FileView path={path} view={now} canForm={readable} failed={failedOn === text}
      onView={(v) => { setFailedOn(null); setView(v); }}
      form={() => (
        <FormGuard onFail={() => { setFailedOn(text); setView("text"); }}>{"value" in parsed && form(parsed.value)}</FormGuard>
      )}>{children}</FileView>
  );
}

export function FileView({ path, view, canForm, failed, onView, form, children }: {
  path: string; view: View; canForm: boolean; failed: boolean; onView: (v: View) => void; form: () => ReactNode; children: (open: boolean) => ReactNode;
}) {
  return (
    <>
      <div className="card-head">
        <h3 className="sub-h"><code>{path}</code></h3>
        {canForm ? <Seg label={`Show ${path} as`} value={view} onChange={onView} options={[{ id: "form", label: "Form" }, { id: "text", label: "Text" }]} />
          : <span className="muted small">You can go back to the form once the file can be read.</span>}
      </div>
      {failed && view === "text" && <div className="notice" style={{ marginBottom: 8 }}>The form can't show this file as it is. Here is its text; nothing in it was changed.</div>}
      {view === "form" && form()}
      <div className="file-text" hidden={view === "form"}>{children(view === "text")}</div>
    </>
  );
}

/** Keeps an error in a form from taking the page with it. `instead` is shown until `of`, what the form is about, changes. */
export class FormGuard extends Component<{ onFail?: () => void; of?: unknown; instead?: ReactNode; children?: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override componentDidCatch() { this.props.onFail?.(); }
  override componentDidUpdate(before: { of?: unknown }) { if (this.state.failed && before.of !== this.props.of) this.setState({ failed: false }); }
  override render() { return this.state.failed ? this.props.instead ?? null : this.props.children; }
}
