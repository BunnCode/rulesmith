import type { CardFace, GameView, GridView, TrackView, ZonesView } from "../../core/game.js";
import { esc, seatName } from "../lib/format.js";
import { useCardArt } from "./CardArt.js";

/**
 * Draws any GameView (plain data from `Game.view`) with no family code: grids, race
 * tracks, card zones, or the text fallback. With `interact`, cells and cards become
 * clickable (Play page); without it, it is a picture (replays, live boards, previews).
 */

export interface Interact {
  /** The cell a move is being built from. */
  selected?: number | null;
  /** Cells that complete a move (highlighted). */
  targets?: Set<number>;
  /** Cells that do something when clicked (pieces to pick up, and targets). */
  clickable?: Set<number>;
  onCell?: (cell: number) => void;
  /** Cards (or empty slots) that do something when clicked, as "zone:index". */
  cardTargets?: Set<string>;
  /** Cards clicked so far for a move that needs more clicks (e.g. an attacker before its target). */
  cardPicked?: Set<string>;
  onCard?: (zone: number, index: number) => void;
}

interface Props {
  view: GameView | null | undefined;
  /** Pixels per grid square; small values draw thumbnails without labels. */
  cell?: number;
  labels?: boolean;
  /** Players in the game (for tooltips). */
  players?: number;
  interact?: Interact;
  /** Extra per-cell tint (e.g. piece-move previews): cell -> CSS class. */
  tint?: Map<number, string>;
}

export function BoardView({ view, cell = 56, labels = true, players = 2, interact, tint }: Props) {
  if (!view) return <div className="empty">No position.</div>;
  switch (view.kind) {
    case "text": return <pre>{view.text}</pre>;
    case "grid": return <Grid view={view} cell={cell} labels={labels} players={players} interact={interact} tint={tint} />;
    case "track": return <Track view={view} cell={cell} labels={labels} players={players} interact={interact} />;
    case "zones": return <Zones view={view} labels={labels} interact={interact} />;
    default: return <div className="empty">This board kind ({(view as { kind: string }).kind}) has no drawing yet.</div>;
  }
}

function Grid({ view, cell, labels, players, interact, tint }: { view: GridView; cell: number; labels: boolean; players: number; interact?: Interact; tint?: Map<number, string> }) {
  const { width: w, height: h } = view;
  const m = labels ? Math.round(cell * 0.4) : 0;
  const W = w * cell + m, H = h * cell + m;
  const marks = new Set((view.marks ?? []).map((k) => k.cell));
  const files = view.files ?? Array.from({ length: w }, (_, x) => String.fromCharCode(97 + x));
  const ranks = view.ranks ?? Array.from({ length: h }, (_, y) => String(y + 1));
  const squares = [], pieces = [], hits = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const px = m + x * cell, py = (h - 1 - y) * cell, idx = y * w + x;
    squares.push(<rect key={`s${idx}`} x={px} y={py} width={cell} height={cell} className={(x + y) % 2 ? "sq-l" : "sq-d"} />);
    if (marks.has(idx)) squares.push(<rect key={`m${idx}`} x={px} y={py} width={cell} height={cell} className="sq-mark" />);
    const t = tint?.get(idx);
    if (t) squares.push(<rect key={`t${idx}`} x={px} y={py} width={cell} height={cell} className={t} />);
    if (interact?.selected === idx) squares.push(<rect key={`sel${idx}`} x={px} y={py} width={cell} height={cell} className="sq-sel" />);
    const pc = view.cells[idx];
    if (pc) {
      const cx = px + cell / 2, cy = py + cell / 2, r = cell * 0.38, o = Math.min(3, pc.owner);
      const name = view.legend?.[pc.glyph] ?? pc.glyph;
      const tip = labels ? `<b>${esc(name)}</b> (${esc(seatName(pc.owner, players))})${pc.royal ? "<br>royal" : ""}<br>${esc(files[x])}${esc(ranks[y])}` : undefined;
      pieces.push(
        <g key={`p${idx}`} data-tip={interact ? undefined : tip}>
          <circle cx={cx} cy={cy} r={r} className={`disc${o}`} />
          {pc.royal && <circle cx={cx} cy={cy} r={r * 0.8} className={`ring${o}`} />}
          {(labels || cell >= 10) && pc.glyph && (
            <text x={cx} y={cy + cell * 0.14} textAnchor="middle" className={`glyph${o}`} style={{ fontSize: Math.round(cell * 0.4) }}>{pc.glyph}</text>
          )}
        </g>,
      );
    }
    if (interact?.targets?.has(idx)) {
      pieces.push(pc
        ? <circle key={`tg${idx}`} cx={px + cell / 2} cy={py + cell / 2} r={cell * 0.45} fill="none" stroke="var(--series-1)" strokeWidth={3} />
        : <circle key={`tg${idx}`} cx={px + cell / 2} cy={py + cell / 2} r={cell * 0.14} fill="var(--series-1)" opacity={0.75} />);
    }
    if (interact?.clickable?.has(idx)) {
      hits.push(<rect key={`h${idx}`} x={px} y={py} width={cell} height={cell} className="hit clickable" onClick={() => interact.onCell?.(idx)} />);
    }
  }
  const axes = labels ? [
    ...files.map((f, x) => <text key={`f${x}`} x={m + x * cell + cell / 2} y={h * cell + m * 0.75} textAnchor="middle">{f}</text>),
    ...ranks.map((r, y) => <text key={`r${y}`} x={m * 0.5} y={(h - 1 - y) * cell + cell / 2 + 4} textAnchor="middle">{r}</text>),
  ] : [];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Board position">
      {squares}{pieces}{axes}{hits}
    </svg>
  );
}

/**
 * A race track: cells 1..length snake left-to-right, then right-to-left, in rows of up to
 * 12; the start box sits before cell 1 and the finish box after the last cell.
 */
function Track({ view, cell, labels, players, interact }: { view: TrackView; cell: number; labels: boolean; players: number; interact?: Interact }) {
  const cols = Math.min(12, view.length), rows = Math.ceil(view.length / cols);
  const c = labels ? cell * 0.75 : cell * 1.4;
  const top = labels ? c * 0.9 : 0;
  const W = (cols + 2) * c, H = top + rows * c;
  const safe = new Set(view.safe ?? []);
  const marks = new Set((view.marks ?? []).map((k) => k.cell));
  const at = (i: number): [number, number] => {
    const r = Math.floor((i - 1) / cols), k = (i - 1) % cols;
    return [c * (1 + (r % 2 ? cols - 1 - k : k)), top + r * c];
  };
  const out = [];
  const discs = (key: string, x: number, y: number, size: number, list: { owner: number; count: number }[]) => list.map((t, j) => {
    const n = list.length, cx = x + size * ((j + 1) / (n + 1)), cy = y + size / 2, r = size * (n > 1 ? 0.22 : 0.32);
    const o = Math.min(3, t.owner);
    return (
      <g key={`${key}d${j}`}>
        <circle cx={cx} cy={cy} r={r} className={`disc${o}`} />
        {t.count > 1 && (labels || size >= 10) && <text x={cx} y={cy + r * 0.45} textAnchor="middle" className={`glyph${o}`} style={{ fontSize: Math.round(r * 1.3) }}>{t.count}</text>}
      </g>
    );
  });
  const box = (id: number, x: number, y: number, cls: string, list: { owner: number; count: number }[], label: string) => {
    out.push(<rect key={`b${id}`} x={x + 1} y={y + 1} width={c - 2} height={c - 2} rx={3} className={cls} />);
    if (marks.has(id)) out.push(<rect key={`m${id}`} x={x + 1} y={y + 1} width={c - 2} height={c - 2} rx={3} className="sq-mark" />);
    if (interact?.selected === id) out.push(<rect key={`sel${id}`} x={x + 1} y={y + 1} width={c - 2} height={c - 2} rx={3} className="sq-sel" />);
    if (label && labels) out.push(<text key={`l${id}`} x={x + 3} y={y + 10} className="trk-num">{label}</text>);
    out.push(...discs(`c${id}`, x, y, c, list));
    if (interact?.targets?.has(id)) out.push(<rect key={`tg${id}`} x={x + 3} y={y + 3} width={c - 6} height={c - 6} rx={3} className="track-target" />);
    if (interact?.clickable?.has(id)) out.push(<rect key={`h${id}`} x={x} y={y} width={c} height={c} className="hit clickable" onClick={() => interact.onCell?.(id)} />);
  };
  const pile = (counts: number[]) => counts.map((count, owner) => ({ owner, count })).filter((t) => t.count > 0);
  box(0, 0, top, "trk-end", pile(view.start), "start");
  const lastRow = rows - 1;
  box(view.length + 1, lastRow % 2 ? 0 : (cols + 1) * c, top + lastRow * c, "trk-end", pile(view.finished), "finish");
  for (let i = 1; i <= view.length; i++) {
    const [x, y] = at(i);
    box(i, x, y, safe.has(i) ? "trk-safe" : i % 2 ? "sq-l" : "sq-d", view.cells[i - 1] ?? [], String(i));
  }
  if (view.dice && labels) {
    out.push(
      <text key="dice" x={0} y={c * 0.6} className="trk-dice">
        {seatName(view.dice.player, players)} to move · dice {view.dice.values.map((d, k) => <tspan key={k} className="die">{d} </tspan>)}
      </text>,
    );
  }
  return <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Race track">{out}</svg>;
}

/**
 * Card zones: one row per zone. Cards are chips (short strings) or faces (name, cost,
 * stats, rules text, state); face-down cards are blanks, and in a `slots` zone `null` is an
 * empty slot (dashed) that moves can target.
 */
function Zones({ view, labels, interact }: { view: ZonesView; labels: boolean; interact?: Interact }) {
  /** Neighbouring zones of one owner share lines where they are short. */
  const sides: number[][] = [];
  view.zones.forEach((z, i) => { if (i && view.zones[i - 1].owner === z.owner) sides.at(-1)!.push(i); else sides.push([i]); });
  return (
    <div className={`zones${labels ? "" : " small"}`}>
      {labels && view.phase ? <div className="zphase"><b>{view.phase.name}</b><span>{view.phase.text}</span></div> : null}
      {labels && view.info?.length ? <div className="zinfo">{view.info.join(" · ")}</div> : null}
      {sides.map((side) => <div className="zside" key={side[0]}>{side.map((zi) => {
        const z = view.zones[zi], marked = new Set(z.marks ?? []);
        return (
          <div className="zone" key={zi} style={z.owner === undefined ? undefined : { borderLeftColor: `var(--series-${(z.owner % 4) + 1})` }}>
            <div className="zname">{z.name}</div>
            <div className="zcards">
              {z.cards.length ? z.cards.map((cd, i) => {
                const key = `${zi}:${i}`;
                const target = interact?.cardTargets?.has(key);
                const state = `${marked.has(i) ? " mark" : ""}${target ? " target" : ""}${interact?.cardPicked?.has(key) ? " picked" : ""}`;
                const onClick = target ? () => interact!.onCard?.(zi, i) : undefined;
                if (cd !== null && typeof cd === "object") return <Face key={i} face={cd} labels={labels} cls={state} onClick={onClick} />;
                const kind = cd === null ? (z.slots ? " slot" : " down") : "";
                return <span key={i} className={`pcard${kind}${state}`} onClick={onClick}>{cd ?? ""}</span>;
              }) : <span className="muted small">empty</span>}
            </div>
          </div>
        );
      })}</div>)}
    </div>
  );
}

function Face({ face, labels, cls, onClick }: { face: CardFace; labels: boolean; cls: string; onClick?: () => void }) {
  const tip = [face.name, face.cost && `cost ${face.cost}`, face.stats, face.text, face.tags?.join(", ")].filter(Boolean).join(" · ");
  const art = useCardArt(face.name);
  if (!labels) return <span className={`pcard${face.dim ? " dim" : ""}${cls}`} title={tip}>{face.stats ?? face.name.slice(0, 3)}</span>;
  return (
    <div className={`fcard${face.dim ? " dim" : ""}${cls}`} onClick={onClick} title={tip}>
      <div className="fc-top">
        {face.cost ? <span className="fc-cost">{face.cost}</span> : null}
        <span className="fc-name">{face.name}</span>
      </div>
      {art ? <img className="fc-art" src={art} alt="" draggable={false} /> : null}
      {face.text ? <div className="fc-text">{face.text}</div> : <div className="fc-text" />}
      {face.tags?.length ? <div className="fc-tags">{face.tags.map((t) => <span key={t} className="fc-tag">{t}</span>)}</div> : null}
      {face.stats ? <div className="fc-stats">{face.stats}</div> : null}
    </div>
  );
}
