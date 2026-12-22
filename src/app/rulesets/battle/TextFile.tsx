import { useEffect, useLayoutEffect, useRef } from "react";

/**
 * One file as text, with line numbers, and beside it notes at the lines they are about. The box is as
 * high as its text, so that both scroll with the page.
 */

/** Pixels per line and above the first one, as in styles.css (`.ft-box`, `.ft-nums`). */
const LINE = 18, PAD = 8;

/** "reads": what a card does; "old": what it did before the file was broken. */
export interface Note { line: number; kind: "reads" | "old" | "problem" | "warning"; text: string }

/** A line to show, in a file. A new object is a new request, even for the same line. */
export interface Goal { file: string; line: number }

export function TextFile({ path, text, notes, goal, shown, onChange }: {
  path: string; text: string; notes: Note[]; goal: Goal | null;
  /** Whether the text can be seen: only then can notes be measured and a line be shown. */
  shown: boolean;
  onChange: (text: string) => void;
}) {
  const box = useRef<HTMLTextAreaElement>(null), side = useRef<HTMLDivElement>(null), reached = useRef<Goal | null>(null);
  const lines = text.split("\n").length, bad = new Set(notes.filter((n) => n.kind === "problem").map((n) => n.line));
  const sorted = [...notes].sort((a, b) => a.line - b.line || Number(b.kind === "problem") - Number(a.kind === "problem"));

  // Each note stands at its line, or below the one before if that needs more room.
  const key = JSON.stringify(sorted);
  useLayoutEffect(() => {
    if (!shown) return;
    const place = () => {
      let end = PAD;
      for (const el of side.current!.children as HTMLCollectionOf<HTMLElement>) {
        const top = Math.max(end, PAD + (Number(el.dataset.line) - 1) * LINE);
        el.style.top = `${top}px`;
        end = top + el.offsetHeight + 6;
      }
      side.current!.style.minHeight = `${end}px`;
    };
    place();
    addEventListener("resize", place);
    return () => removeEventListener("resize", place);
  }, [key, shown]);

  useEffect(() => {
    const el = box.current!;
    if (!goal || goal.file !== path || !shown || reached.current === goal) return;
    reached.current = goal;
    const before = el.value.split("\n").slice(0, goal.line - 1), start = before.reduce((n, l) => n + l.length + 1, 0);
    const end = el.value.indexOf("\n", start);
    el.focus({ preventScroll: true });
    el.setSelectionRange(start, end < 0 ? el.value.length : end);
    el.scrollLeft = 0;
    scrollTo({ top: el.getBoundingClientRect().top + scrollY + (goal.line - 1) * LINE - innerHeight / 3 });
  }, [goal, shown]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className={`ft${notes.length ? "" : " alone"}`}>
      <div className="ft-text">
        <div className="ft-nums" aria-hidden>{Array.from({ length: lines }, (_, i) => <div key={i} className={bad.has(i + 1) ? "bad" : ""}>{i + 1}</div>)}</div>
        <textarea ref={box} className={`in ft-box${bad.size ? " bad" : ""}`} spellCheck={false} wrap="off" aria-label={path} value={text}
          style={{ height: lines * LINE + 2 * PAD + 18 }} onChange={(e) => onChange(e.target.value)} />
      </div>
      <div className="ft-side" ref={side}>
        {sorted.map((n, i) => <div key={i} data-line={n.line} className={`ft-note ${n.kind}`}>{n.kind === "problem" && <b>Line {n.line}: </b>}{n.text}</div>)}
      </div>
    </div>
  );
}
