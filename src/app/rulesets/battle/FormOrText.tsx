import { Component, type ReactNode } from "react";
import { parseText } from "../../../games/battle/files.js";
import { Seg } from "../../ui/common.js";
import type { Goal } from "./TextFile.js";

/**
 * A file as a form or as text. The text is shown, too, when the file can't be read, when a line in it
 * was asked for, and when the form fails: whatever is in a file, its text can be reached. It then stays
 * until the form is picked, so that it never goes away under somebody's typing.
 */

type View = "form" | "text";

interface Props {
  path: string; text: string; goal: Goal | null;
  form: (value: unknown) => ReactNode;
  /** The text's box; `open`: whether it can be seen. */
  children: (open: boolean) => ReactNode;
}
interface State {
  view: View;
  /** The text that the form failed on. */
  failedOn: string | null;
  /** What `view` was last worked out from. */
  text: string | null; parsed: ReturnType<typeof parseText> | null; goal: Goal | null;
}

/** A class, so that a test can run what decides between form and text without a browser. */
export class FormOrText extends Component<Props, State> {
  override state: State = { view: "form", failedOn: null, text: null, parsed: null, goal: null };
  static getDerivedStateFromProps({ path, text, goal }: Props, was: State): Partial<State> {
    const parsed = was.parsed && text === was.text ? was.parsed : parseText(text), asked = goal !== was.goal && goal?.file === path;
    return { text, parsed, goal, view: "value" in parsed && !asked ? was.view : "text" };
  }
  override render() {
    const { path, text, form, children } = this.props, { view, failedOn } = this.state, parsed = this.state.parsed!;
    return (
      <FileView path={path} view={view} canForm={"value" in parsed} failed={failedOn === text}
        onView={(v) => this.setState({ failedOn: null, view: v })}
        form={() => (
          <FormGuard onFail={() => this.setState({ failedOn: text, view: "text" })}>{"value" in parsed && form(parsed.value)}</FormGuard>
        )}>{children}</FileView>
    );
  }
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
