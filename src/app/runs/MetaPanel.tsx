import { useState } from "react";
import type { CardImpact } from "../../analysis/cards.js";
import { SUPPORT_MIN, type MetaCheck, type MetaCondition, type MetaConvergence, type MetaReport } from "../../analysis/meta.js";
import { getFamily } from "../../games/registry.js";
import type { Snapshot } from "../lib/api.js";
import { banDraft } from "../lib/drafts.js";
import { esc, isNum, pct, shortName } from "../lib/format.js";
import { href, navigate } from "../lib/router.js";
import { agentColor } from "../ui/chart.js";
import { Card, Empty, Seg, Tiles } from "../ui/common.js";
import { MiniCI, type ShowGames } from "./panels.js";

/**
 * The meta (M3b): matchups between the entries (decks) of each variant at each self-play
 * strength, the Nash equilibrium of the matchup matrix, and card impact. Every number is
 * the server's (src/analysis/meta.ts, cards.ts); the page only draws.
 */

interface Selection {
  s: Snapshot;
  /** Variant index (shared with the rest of the Runs page). */
  vi: number;
  onVariant: (v: number) => void;
  agent: string;
  onAgent: (a: string) => void;
  showGames: ShowGames | null;
}

const pts = (x: number, d = 1) => (isNum(x) ? `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toFixed(d)}` : "–");
const range = (ci: [number, number] | undefined, d = 0) => (ci && isNum(ci[0]) ? `${pct(ci[0], d)}–${pct(ci[1], d)}` : "–");
const checkWord = (c?: MetaCheck) => (!c ? "" : c.status === "in" ? "in band" : `${c.status}${isNum(c.pAdj) ? ` (p<sub>adj</sub> ${c.pAdj.toFixed(3)})` : ""}`);

/** Variant and strength pickers, shared by the meta and card panels. */
function Pickers({ s, vi, onVariant, agent, onAgent }: Selection) {
  const vs = s.report.variants, agents = s.report.agents;
  return (
    <div className="row-gap">
      {vs.length > 1 && (
        <label className="ctl">Variant
          <select className="in" value={vi} onChange={(e) => onVariant(Number(e.target.value))}>
            {vs.map((v, i) => <option key={i} value={i}>{shortName(v.variant, 50)}{v.isBaseline ? " (baseline)" : ""}</option>)}
          </select>
        </label>
      )}
      {agents.length > 1 && <Seg label="Strength" value={agent} onChange={onAgent} options={agents.map((a) => ({ id: a, label: a, title: `${a} self-play` }))} />}
    </div>
  );
}

export function MetaPanel(props: Selection) {
  const { s, vi, agent, showGames } = props;
  const meta = s.report.meta!;
  const mv = meta.variants[vi];
  const c = mv?.conditions.find((x) => x.agent === agent);
  const noun = meta.noun, m = meta.entries.length;
  const color = agentColor(s.report.agents, agent);
  const watch = (entry: string) => showGames?.({ filters: { variant: String(vi), kind: "meta", agent, entry } });
  return (
    <Card title={`Meta: ${noun}s against each other`} note={`every pair of ${noun}s plays both seatings of each seed, at each self-play strength`} right={<Pickers {...props} />}>
      {!c ? <Empty>No meta games for this variant at {agent} yet.</Empty> : (
        <>
          <MetaTiles meta={meta} c={c} />
          <div className="grid2" style={{ marginTop: 12 }}>
            <figure>
              <figcaption>Matchups <span className="muted small">(row {noun}'s mean score against the column {noun}; both seatings per seed{showGames ? "; click a cell to watch those games" : ""})</span></figcaption>
              <div className="chart"><MatchupHeatmap meta={meta} c={c} onPick={showGames ? (a, b) => watch(`${a}|${b}`) : undefined} /></div>
              <HeatLegend meta={meta} />
            </figure>
            <figure>
              <figcaption>The meta <span className="muted small">(weight of each {noun} in the maximum-entropy Nash equilibrium of the matrix; 95% bootstrap interval)</span></figcaption>
              <div className="chart"><NashBars meta={meta} c={c} color={color} /></div>
              <p className="muted small">A {noun} with weight is part of a mix no other {noun} beats on average; weight 0 = some mix of the others does better against everything. Diversity = the effective number of {noun}s in the meta ({m} = all equally).</p>
            </figure>
          </div>
          <h3 className="sub-h" style={{ marginTop: 18 }}>{noun[0].toUpperCase() + noun.slice(1)}s</h3>
          <DeckTable meta={meta} c={c} color={color} isBaseline={mv.isBaseline} onWatch={showGames ? watch : undefined} />
          <MetaAgreement meta={meta} conv={mv.convergence} />
        </>
      )}
    </Card>
  );
}

function MetaTiles({ meta, c }: { meta: MetaReport; c: MetaCondition }) {
  const noun = meta.noun, m = meta.entries.length;
  const checks = [...c.pairs.map((p) => p.check), ...c.decks.flatMap((d) => [d.check, d.dominance])].filter((x): x is MetaCheck => !!x);
  const flags = checks.filter((x) => x.status === "flag").length, watch = checks.filter((x) => x.status === "watch").length;
  const inMeta = c.decks.filter((d) => (d.weight ?? 0) >= SUPPORT_MIN).length;
  const n = c.nash;
  return (
    <Tiles tiles={[
      ["Meta games", c.games.toLocaleString(), `${c.pairs.length} of ${(m * (m - 1)) / 2} matchups played · ${c.agent}`],
      ["Diversity", n ? n.diversity.toFixed(1) : "–", n ? `effective ${noun}s in the meta${n.diversityCi ? ` [${n.diversityCi[0].toFixed(1)}–${n.diversityCi[1].toFixed(1)}]` : ""} of ${m}` : "once every matchup has games"],
      [`${noun[0].toUpperCase() + noun.slice(1)}s in the meta`, n ? `${inMeta} of ${m}` : "–", n ? `weight ≥ ${pct(SUPPORT_MIN, 1)}${n.bootstrap ? ` · bootstrap: ${n.bootstrap} resamples of ${n.seeds} seeds` : ""}` : ""],
      ["First seat", pct(c.firstSeat.value, 1), `mean result seated first [${range(c.firstSeat.ci)}] over ${c.firstSeat.games.toLocaleString()} games`],
      ["Meta flags", String(flags), `${watch} on watch · lopsided matchups, ${meta.noun} scores, dominance`],
    ]} />
  );
}

function HeatLegend({ meta }: { meta: MetaReport }) {
  const b = meta.bands.matchup;
  return (
    <div className="row-gap small" style={{ marginTop: 6 }}>
      <span className="meta-legend">row loses <span className="ramp" /> row wins</span>
      <span className="muted">grey = even (50%){b ? ` · ▲ flag / ● watch: outside the brief's ${pct(b.min ?? 0)}–${pct(b.max ?? 1)} band` : ""}</span>
    </div>
  );
}

function MatchupHeatmap({ meta, c, onPick }: { meta: MetaReport; c: MetaCondition; onPick?: (a: string, b: string) => void }) {
  const E = meta.entries, m = E.length, noun = meta.noun;
  const pairOf = (i: number, j: number) => c.pairs.find((p) => (p.a === i && p.b === j) || (p.a === j && p.b === i));
  const cw = 64, ch = 44, L = 92, T = 34;
  const W = L + m * cw + 4, H = T + m * ch + 4;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Matchup matrix: each row ${noun}'s score against each column ${noun}`} style={{ maxWidth: W * 1.2 }}>
      {E.map((e, j) => <text key={e} x={L + j * cw + cw / 2} y={T - 10} textAnchor="middle" className="ink">{shortName(e, 10)}</text>)}
      {E.map((rowE, i) => (
        <g key={rowE}>
          <text x={L - 8} y={T + i * ch + ch / 2 + 4} textAnchor="end" className="ink">{shortName(rowE, 13)}</text>
          {E.map((colE, j) => {
            const x0 = L + j * cw, y0 = T + i * ch;
            if (i === j) {
              const mir = c.decks[i]?.mirror;
              const tip = `<b>${esc(rowE)} mirror</b><br>` + (mir ? `first seat scores ${pct(mir.value, 1)} [${range(mir.ci)}] over ${mir.games} games` : "not played (meta.mirrors is off); the matrix only needs different " + esc(noun) + "s");
              return (
                <g key={colE} data-tip={tip}>
                  <rect x={x0} y={y0} width={cw} height={ch} className="hm-cell hm-diag" />
                  <text x={x0 + cw / 2} y={y0 + ch / 2 + 4} textAnchor="middle">{mir ? `1st ${pct(mir.value)}` : "—"}</text>
                </g>
              );
            }
            const p = pairOf(i, j);
            if (!p) return <rect key={colE} x={x0} y={y0} width={cw} height={ch} className="hm-cell hm-diag" data-tip={`<b>${esc(rowE)} vs ${esc(colE)}</b><br>no complete seed yet`} />;
            const forRow = p.a === i;
            const v = forRow ? p.value : 1 - p.value;
            // NaN arrives as null in the JSON snapshot: flip only real numbers.
            const ci: [number, number] = !isNum(p.ci[0]) ? [NaN, NaN] : forRow ? p.ci : [1 - p.ci[1], 1 - p.ci[0]];
            const [first, second] = forRow ? [p.aFirst, p.aSecond] : [1 - p.aSecond, 1 - p.aFirst];
            const k = Math.min(1, Math.abs(v - 0.5) / 0.25);
            const fill = `color-mix(in srgb, var(${v >= 0.5 ? "--div-pos" : "--div-neg"}) ${Math.round(55 * k)}%, var(--div-mid))`;
            const chk = p.check;
            // Mark the favoured side's cell: check side "high" = a above the band.
            const marked = chk && chk.status !== "in" && (chk.side === "high") === forRow ? chk : undefined;
            const tip = `<b>${esc(rowE)} vs ${esc(colE)}</b><br>${esc(rowE)} scores ${pct(v, 1)} [${range(ci, 1)}] over ${p.n} seeds (${2 * p.n} games)` +
              `<br>seated first ${pct(first, 1)}, second ${pct(second, 1)}` +
              (chk ? `<br>brief: ${checkWord(chk)}` : "") + (onPick ? "<br><i>click to watch these games</i>" : "");
            return (
              <g key={colE} data-tip={tip} onClick={onPick ? () => onPick(rowE, colE) : undefined} style={onPick ? { cursor: "pointer" } : undefined}>
                <rect x={x0} y={y0} width={cw} height={ch} fill={fill} className="hm-cell" />
                {marked && <rect x={x0 + 2} y={y0 + 2} width={cw - 4} height={ch - 4} className={marked.status === "flag" ? "hm-flag" : "hm-watch"} />}
                {marked && <text x={x0 + 7} y={y0 + 13} className={marked.status === "flag" ? "hm-ico-flag" : "hm-ico-watch"}>{marked.status === "flag" ? "▲" : "●"}</text>}
                <text x={x0 + cw / 2} y={y0 + ch / 2 + 1} textAnchor="middle" className="ink hm-val">{pct(v)}</text>
                <text x={x0 + cw / 2} y={y0 + ch / 2 + 14} textAnchor="middle" className="ink hm-sub">{range(ci)}</text>
              </g>
            );
          })}
        </g>
      ))}
    </svg>
  );
}

/** Bar with a 4px rounded data end, square at the baseline. */
function barPath(x0: number, x1: number, y: number, h: number, r = 4) {
  const rr = Math.min(r, (x1 - x0) / 2, h / 2);
  if (x1 - x0 < 0.5) return "";
  return `M${x0},${y}H${x1 - rr}Q${x1},${y} ${x1},${y + rr}V${y + h - rr}Q${x1},${y + h} ${x1 - rr},${y + h}H${x0}Z`;
}

function NashBars({ meta, c, color }: { meta: MetaReport; c: MetaCondition; color: string }) {
  if (!c.nash) return <Empty>The equilibrium needs every matchup played at least once.</Empty>;
  const E = meta.entries, noun = meta.noun;
  const top = Math.min(1, Math.max(0.5, ...c.decks.map((d) => d.weightCi?.[1] ?? d.weight ?? 0)));
  const dmax = Math.ceil(top * 4) / 4;
  const L = 92, R = 150, T = 18, rowH = 44, W = 520;
  const H = T + E.length * rowH + 8;
  const x = (w: number) => L + (w / dmax) * (W - L - R);
  const ticks = [0, 0.25, 0.5, 0.75, 1].filter((t) => t <= dmax + 1e-9);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Nash weight of each ${noun}`}>
      {ticks.map((t) => (
        <g key={t}>
          <line className="grid" x1={x(t)} x2={x(t)} y1={T - 4} y2={H - 6} />
          <text x={x(t)} y={T - 7} textAnchor="middle">{pct(t)}</text>
        </g>
      ))}
      {E.map((e, i) => {
        const d = c.decks[i];
        const w = d.weight ?? 0, y = T + i * rowH + rowH / 2;
        const out = w < SUPPORT_MIN;
        const tip = `<b>${esc(e)}</b>: weight ${pct(w, 1)}${d.weightCi ? ` [${range(d.weightCi, 1)}]` : ""}` +
          (isNum(d.support) ? `<br>in the meta in ${pct(d.support)} of bootstrap resamples` : "") +
          `<br>score against the meta mix: ${pct(d.rating, 1)}${d.ratingCi ? ` [${range(d.ratingCi, 1)}]` : ""}` +
          (out ? `<br>out of the meta: a mix of the other ${esc(noun)}s does at least as well against everything` : "");
        return (
          <g key={e} data-tip={tip}>
            <rect x={0} y={y - rowH / 2} width={W} height={rowH} fill="transparent" />
            <text x={L - 8} y={y + 4} textAnchor="end" className="ink">{shortName(e, 13)}</text>
            {!out && <path d={barPath(x(0), x(w), y - 7, 14)} fill={color} />}
            {out && <line x1={x(0)} x2={x(0) + 3} y1={y} y2={y} stroke={color} strokeWidth={2} />}
            {d.weightCi && <line x1={x(d.weightCi[0])} x2={x(d.weightCi[1])} y1={y + 12} y2={y + 12} stroke="var(--text-secondary)" strokeWidth={1.5} strokeLinecap="round" />}
            <text x={W - R + 10} y={y} className="ink">{pct(w, 1)}</text>
            <text x={W - R + 10} y={y + 13}>{isNum(d.support) ? `in ${pct(d.support)} of resamples` : out ? "out of the meta" : ""}</text>
          </g>
        );
      })}
    </svg>
  );
}

function MetaChip({ check, what }: { check: MetaCheck; what: string }) {
  const why = check.status === "flag" ? "flag: significant after Holm correction (still needs confirmation on fresh seeds)" : "watch: point estimate outside, evidence not significant";
  const tip = `<b>${esc(check.flag)}</b><br>${esc(what)}<br>${why}${isNum(check.pAdj) ? `<br>p<sub>adj</sub> ${check.pAdj.toFixed(3)}` : ""}`;
  return <span className={`chip ${check.status}`} data-tip={tip}><span className="ico">{check.status === "flag" ? "▲" : "●"}</span>{check.flag}</span>;
}

function DeckTable({ meta, c, color, isBaseline, onWatch }: { meta: MetaReport; c: MetaCondition; color: string; isBaseline: boolean; onWatch?: (entry: string) => void }) {
  const band = meta.bands.deck;
  const mirrors = c.decks.some((d) => d.mirror);
  const diffs = !isBaseline && c.decks.some((d) => d.diff);
  return (
    <div className="table-wrap">
      <table className="data compact">
        <thead>
          <tr>
            <th>{meta.noun[0].toUpperCase() + meta.noun.slice(1)}</th>
            <th title={`Mean score against the other ${meta.noun}s, each weighing the same`}>Field score [95% CI]</th><th />
            <th className="num" title="Score against the Nash mix: 50% for members of the meta, less for the others">vs the meta</th>
            <th className="num" title="Mean score when seated first / second, against any other entry">1st / 2nd seat</th>
            {mirrors && <th className="num" title="Mirror games: the first seat's mean result">Mirror 1st seat</th>}
            {diffs && <th title="Field score minus the same entry's in the baseline variant, paired by seed (points)">vs baseline</th>}
            <th className="num">Games</th><th>Flags</th>{onWatch && <th />}
          </tr>
        </thead>
        <tbody>
          {c.decks.map((d) => {
            const chips = [d.check, d.dominance].filter((x): x is MetaCheck => !!x && x.status !== "in");
            return (
              <tr key={d.entry}>
                <td>{d.entry}</td>
                <td><MiniCI est={!isNum(d.field) ? undefined : { value: d.field, ci: isNum(d.ci[0]) ? d.ci : [d.field, d.field] }} band={band} color={color} /></td>
                <td className="num">{pct(d.field, 1)} <span className="muted">[{range(d.ci, 1)}]</span></td>
                <td className="num" data-tip={d.ratingCi ? `95% bootstrap interval ${range(d.ratingCi, 1)}` : undefined}>{pct(d.rating, 1)}</td>
                <td className="num">{pct(d.first)} / {pct(d.second)}</td>
                {mirrors && <td className="num" data-tip={d.mirror ? `[${range(d.mirror.ci)}] over ${d.mirror.games} games` : undefined}>{d.mirror ? pct(d.mirror.value) : "–"}</td>}
                {diffs && (
                  <td data-tip={d.diff ? `${pct(d.diff.value, 1)} here vs ${pct(d.diff.baseline, 1)} in the baseline, paired by seed<br>p ${d.diff.p.toFixed(4)}, p<sub>adj</sub> ${d.diff.pAdj.toFixed(4)} (Holm, every ${esc(meta.noun)} of every variant)` : undefined}>
                    {d.diff ? <>{pts(d.diff.diff)} pts <span className="muted">[{pts(d.diff.ci[0])}, {pts(d.diff.ci[1])}]</span>{d.diff.significant && <span className="chip" style={{ marginLeft: 6 }}>significant</span>}</> : "–"}
                  </td>
                )}
                <td className="num">{d.games.toLocaleString()}</td>
                <td><div className="chips">{chips.map((k, i) => <MetaChip key={i} check={k} what={k === d.dominance ? `beats every other ${meta.noun}` : `field score ${pct(d.field, 1)} vs band edge ${pct(k.edge)}`} />)}</div></td>
                {onWatch && <td><button className="link" title={`Watch ${d.entry}'s meta games at this strength`} onClick={() => onWatch(d.entry)}>games</button></td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const VERDICT: Record<string, [string, string]> = {
  converged: ["=", "agree"],
  diverged: ["≠", "differ: bot-limited"],
  unresolved: ["?", "not settled"],
};

/** Do the two strongest strengths agree on each matchup and field score? */
function MetaAgreement({ meta, conv }: { meta: MetaReport; conv: MetaConvergence[] }) {
  if (!conv.length) return <p className="muted small">With two or more self-play strengths, the matchups are also checked for agreement between the two strongest (game values that move with strength are bot-limited).</p>;
  const [a, b] = conv[0].strengths;
  const by = (metric: string, verdict: string) => conv.filter((c) => c.metric === metric && c.verdict === verdict).length;
  const total = (metric: string) => conv.filter((c) => c.metric === metric).length;
  const rows = [...conv].sort((x, y) => (x.verdict === y.verdict ? 0 : x.verdict === "diverged" ? -1 : y.verdict === "diverged" ? 1 : x.verdict === "unresolved" ? -1 : 1));
  return (
    <details style={{ marginTop: 10 }}>
      <summary className="small">
        Do {a} and {b} agree? Matchups: {by("matchup", "converged")} of {total("matchup")} agree, {by("matchup", "diverged")} differ ·
        {" "}{meta.noun} scores: {by("deck", "converged")} of {total("deck")} agree, {by("deck", "diverged")} differ <span className="muted">(the rest: not settled yet)</span>
      </summary>
      <div className="table-wrap">
        <table className="data compact">
          <thead><tr><th>Matchup or {meta.noun}</th><th className="num">{a}</th><th className="num">{b}</th><th className="num">Tolerance</th><th>Agree?</th></tr></thead>
          <tbody>
            {rows.map((c) => {
              const [mark, word] = VERDICT[c.verdict];
              const tip = `difference ${pts(c.diff)} points [${pts(c.ci[0])}, ${pts(c.ci[1])}], p<sub>equivalent</sub> ${c.pEquivalent.toFixed(3)}, p<sub>differ, adj</sub> ${c.pDifferAdj.toFixed(3)}` +
                (c.gamesNeeded ? `<br>about ${c.gamesNeeded.toLocaleString()} games per strength would settle it` : "");
              return (
                <tr key={`${c.metric}|${c.subject}`}>
                  <td>{c.metric === "matchup" ? c.subject : `${c.subject} (field score)`}</td>
                  <td className="num">{pct(c.values[0], 1)}</td><td className="num">{pct(c.values[1], 1)}</td>
                  <td className="num muted">±{+(c.tolerance * 100).toFixed(1)} pts</td>
                  <td data-tip={tip}><span className={`verdict-${c.verdict}`}>{mark}</span> {word}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </details>
  );
}

// ---------------------------------------------------------------------------------------
// Card impact.

function openDraft(draft: Record<string, unknown>) {
  const id = String(Date.now());
  sessionStorage.setItem(`rx.draft.${id}`, JSON.stringify(draft));
  navigate(href("experiments", "new", { draft: id }));
}

/** Opening-deal effect on a symmetric axis around 0 (difference in mean result). */
function EffectCI({ o, span, color }: { o: NonNullable<CardImpact["opening"]>; span: number; color: string }) {
  const W = 120, H = 14;
  const x = (v: number) => W / 2 + (v / span) * (W / 2 - 3);
  const cl = (v: number) => Math.max(2, Math.min(W - 2, x(v)));
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      <line className="axis" x1={W / 2} x2={W / 2} y1={1} y2={H - 1} />
      <line x1={cl(o.ci[0])} x2={cl(o.ci[1])} y1={H / 2} y2={H / 2} stroke={color} strokeWidth={2} strokeLinecap="round" />
      <circle cx={cl(o.effect)} cy={H / 2} r={3.5} fill={o.significant ? color : "var(--surface-1)"} stroke={color} strokeWidth={1.5} />
    </svg>
  );
}

export function CardsPanel(props: Selection & { meta: boolean }) {
  const { s, vi, agent } = props;
  const cards = s.report.cards!;
  const cond = cards.conditions.find((c) => c.variant === vi && c.agent === agent);
  const decks = cond?.decks ?? [];
  const [deckPick, setDeck] = useState("");
  const deck = decks.find((d) => d.entry === deckPick) ?? decks[0];
  const canBan = !!getFamily(s.run.family).transforms.banCard && !!s.run.definition;
  const color = agentColor(s.report.agents, agent);
  const noun = s.report.meta?.noun ?? "deck";
  const rows = deck ? [...deck.cards].sort((a, b) => (b.opening?.effect ?? -Infinity) - (a.opening?.effect ?? -Infinity) || b.seen - a.seen) : [];
  const span = Math.min(0.5, Math.max(0.1, ...rows.flatMap((c) => (c.opening ? [Math.abs(c.opening.ci[0]), Math.abs(c.opening.ci[1])] : []))));
  return (
    <Card title="Card impact" note="which cards go with winning: a hypothesis generator; a ban test (a variant) is what turns one into a finding"
      right={props.meta ? undefined : <Pickers {...props} />}>
      {!deck ? <Empty>No games with card content for this variant at {agent} yet.</Empty> : (
        <>
          <div className="row-gap" style={{ marginBottom: 8 }}>
            <label className="ctl">{noun[0].toUpperCase() + noun.slice(1)}
              <select className="in" value={deck.entry} onChange={(e) => setDeck(e.target.value)}>
                {decks.map((d) => <option key={d.entry} value={d.entry}>{d.entry}</option>)}
              </select>
            </label>
            <span className="muted small">{deck.games.toLocaleString()} games of {deck.entry} at {agent} · mean result {pct(deck.result, 1)} · {cards.tests} opening-deal tests in the run, Holm-corrected together</span>
          </div>
          <div className="table-wrap">
            <table className="data compact">
              <thead>
                <tr>
                  <th>Card</th>
                  <th title="Mean result with the card in the opening deal minus without, stratified by opponent and seat. Causal: the shuffle decides the deal">Opening-deal effect</th><th />
                  <th className="num" title="Games with the card in the opening deal / without">With / without</th>
                  <th className="num" title="Share of games the card was seen (dealt or drawn)">Seen</th>
                  <th className="num" title="Share of games the card was played">Played</th>
                  <th className="num" title="Mean result in games where the card was played / not played. An association, not an effect: the side that is ahead plays more cards">Result played / not</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => {
                  const o = c.opening;
                  const tip = o ? `<b>${esc(c.card)}</b> in the opening deal: ${pct(o.with, 1)} with (${o.n[0]} games), ${pct(o.without, 1)} without (${o.n[1]} games)` +
                    `<br>stratified effect ${pts(o.effect)} points [${pts(o.ci[0])}, ${pts(o.ci[1])}], p ${o.p.toFixed(4)}, p<sub>adj</sub> ${o.pAdj.toFixed(4)}` : `<b>${esc(c.card)}</b>: too few games with (or without) it in the opening deal`;
                  return (
                    <tr key={c.card}>
                      <td>{c.card}</td>
                      <td data-tip={tip}>{o ? <EffectCI o={o} span={span} color={color} /> : <span className="muted">–</span>}</td>
                      <td className="num" data-tip={tip}>{o ? <>{pts(o.effect)} pts <span className="muted">[{pts(o.ci[0], 0)}, {pts(o.ci[1], 0)}]</span>{o.significant && <span className="chip" style={{ marginLeft: 6 }}>significant</span>}</> : ""}</td>
                      <td className="num">{o ? `${o.n[0]} / ${o.n[1]}` : "–"}</td>
                      <td className="num">{pct(c.seen)}</td>
                      <td className="num">{pct(c.played)}</td>
                      <td className="num muted">{pct(c.resultPlayed)} / {pct(c.resultNotPlayed)}</td>
                      <td>{canBan && <button className="link small" title={`Draft an experiment: this variant with and without ${c.card} in ${deck.entry} (opens the experiment editor; nothing runs until you save and start it)`}
                        onClick={() => openDraft(banDraft(s.run.definition!, s.report.variants[vi]?.labels ?? {}, c.card, deck.entry))}>ban test…</button>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="muted small">Filled dot = significant after Holm correction. Opening-deal effects compare games that differ only by the shuffle, so they estimate what the card does; seen/played results are associations (long games see more cards, and the side that is ahead plays more). A card that stands out is a candidate for a ban test.</p>
        </>
      )}
    </Card>
  );
}
