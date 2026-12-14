import { useEffect, useState, type ReactNode } from "react";

export function Card({ title, note, right, children, id }: { title?: ReactNode; note?: ReactNode; right?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section className="card" id={id}>
      {(title || right) && (
        <div className="card-head">
          <h2>{title} {note && <span className="muted small">{note}</span>}</h2>
          {right}
        </div>
      )}
      {children}
    </section>
  );
}

export const Empty = ({ children }: { children: ReactNode }) => <div className="empty">{children}</div>;

export function Tiles({ tiles }: { tiles: [string, string, string][] }) {
  return (
    <div className="tiles">
      {tiles.map(([label, value, sub]) => (
        <div className="tile" key={label}><div className="label">{label}</div><div className="value">{value}</div><div className="sub">{sub}</div></div>
      ))}
    </div>
  );
}

export function Pill({ status, children }: { status: string; children: ReactNode }) {
  return <div className={`pill ${status}`}><span className="dot" />{children}</div>;
}

/** Segmented control. */
export function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: { id: T; label: string; title?: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="seg" role="tablist" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} role="tab" aria-selected={o.id === value} title={o.title} onClick={() => onChange(o.id)}>{o.label}</button>
      ))}
    </div>
  );
}

export function Tabs<T extends string>({ value, options, onChange }: { value: T; options: { id: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="tabs" role="tablist">
      {options.map((o) => <button key={o.id} role="tab" aria-selected={o.id === value} className={o.id === value ? "on" : ""} onClick={() => onChange(o.id)}>{o.label}</button>)}
    </div>
  );
}

export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null;
  return <div className="errors">{error instanceof Error ? error.message : String(error)}</div>;
}

/** A coloured seat marker (matches board discs). */
export const SeatDot = ({ p }: { p: number }) => (
  <span className={`dot p${p < 0 ? "" : p}${p < 0 ? " chance" : ""}`} style={{ display: "inline-block", width: 10, height: 10, borderRadius: "50%", border: "1px solid var(--disc-edge)" }} />
);

/** Load data once (and again when `deps` change); returns [data, error, reload]. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]): [T | undefined, unknown, () => void] {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<unknown>();
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    setError(undefined);
    load().then((d) => { if (live) setData(d); }, (e) => { if (live) setError(e); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return [data, error, () => setTick((t) => t + 1)];
}

/** Re-render every `ms` (for clocks and elapsed times). */
export function useTicker(ms: number, on = true): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setN((x) => x + 1), ms);
    return () => clearInterval(t);
  }, [ms, on]);
  return n;
}
