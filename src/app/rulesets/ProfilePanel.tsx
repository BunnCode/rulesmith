import type { CellFormat, ProfileSection, RuleProfile } from "../../core/profile.js";
import { METHODS, NUMBER_KINDS } from "../../analysis/evidence.js";
import { pct } from "../lib/format.js";

/**
 * A ruleset's rule profile (Family.profile): what the rules imply before any bot plays,
 * exact where it can be and modelled where it can't, with the assumptions next to the
 * numbers. Drawn generically from the profile's tables and items.
 */
export function ProfilePanel({ profile }: { profile: RuleProfile }) {
  return (
    <div className="profile">
      {profile.sections.map((s) => <Section key={s.id} s={s} />)}
      <p className="muted small">Computed in the browser in {profile.ms ?? "?"} ms, no bot games. Same numbers in a terminal: <code>npm run profile -- --family &lt;family&gt; --rules &lt;name or file&gt;</code></p>
    </div>
  );
}

function cell(x: string | number | null, f: CellFormat | undefined): string {
  if (x === null || x === undefined) return "–";
  if (typeof x === "string") return x;
  if (!Number.isFinite(x)) return "–";
  if (f === "pct") return pct(x);
  if (f === "int") return String(Math.round(x));
  return Math.abs(x) >= 100 ? x.toFixed(0) : x.toFixed(1);
}

function Section({ s }: { s: ProfileSection }) {
  const t = s.table;
  return (
    <section className="profile-section">
      <h3 className="sub-h">{s.title} <span className="chip" data-tip={`${NUMBER_KINDS[s.kind].description}<br>${METHODS[s.method]}`}>{NUMBER_KINDS[s.kind].label} · {s.method}</span></h3>
      <p className="muted small">{s.note}</p>
      {s.assumptions.length > 0 && <p className="muted small"><b>Assumes:</b> {s.assumptions.join("; ")}.</p>}
      {t && t.rows.length > 0 && (
        <div className="table-wrap">
          <table className="data compact">
            <thead><tr>{t.columns.map((c, i) => <th key={i} className={i && t.formats?.[i] !== "text" ? "num" : ""}>{c}</th>)}</tr></thead>
            <tbody>
              {t.rows.map((r, k) => (
                <tr key={k}>{r.map((x, i) => <td key={i} className={i && t.formats?.[i] !== "text" ? "num" : ""}>{cell(x, t.formats?.[i])}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {(s.items ?? []).map((it, k) => <div key={k} className={it.level === "warn" ? "errors" : "small"}>{it.level === "warn" ? "▲ " : ""}{it.text}</div>)}
      {(s.predictions ?? []).map((p, k) => (
        <div key={k} className="small"><b>Prediction:</b> {p.metric} {p.bound === "atLeast" ? "≥ " : p.bound === "atMost" ? "≤ " : ""}{cell(p.value, p.format ?? "pct")}{p.interval ? ` [${cell(p.interval[0], p.format ?? "pct")}–${cell(p.interval[1], p.format ?? "pct")}]` : ""} <span className="muted">({p.basis}; a sweep should confirm it)</span></div>
      ))}
    </section>
  );
}
