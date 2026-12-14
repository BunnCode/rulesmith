import { parseBetza } from "../../games/chesslike/betza.js";
import { estimateValue, pieceReach } from "../../games/chesslike/chesslike.js";
import { BoardView } from "../ui/BoardView.js";

/**
 * Chesslike only: where a piece moves, drawn from its Betza string on an empty board
 * (player 0's view, forward = up). Blue = move only, red = capture only, purple = both;
 * a dot marks first-move-only squares.
 */
export function PiecePreview({ symbol, name, betza, width, height }: { symbol: string; name: string; betza: string; width: number; height: number }) {
  let rules;
  try { rules = parseBetza(betza); } catch (e) { return <div className="ferr">{(e as Error).message}</div>; }
  const size = Math.min(9, Math.max(5, Math.max(width, height) | 1));
  const { from, squares } = pieceReach(rules, size);
  const tint = new Map<number, string>();
  for (const [i, f] of squares) tint.set(i, f.move && f.capture ? "sq-both" : f.move ? "sq-move" : "sq-capture");
  const cells = Array.from({ length: size * size }, (_, i) => (i === from ? { glyph: symbol, owner: 0 } : null));
  const initial = new Set([...squares].filter(([, f]) => f.initialOnly).map(([i]) => i));
  return (
    <figure>
      <BoardView view={{ kind: "grid", width: size, height: size, cells, legend: { [symbol]: name },
        marks: [...initial].map((cell) => ({ cell, kind: "to" as const })) }} cell={22} labels={false} tint={tint} />
      <figcaption className="small" style={{ fontWeight: 400, marginTop: 4 }}>
        <b>{symbol}</b> {name} · <code>{betza}</code><br />
        <span className="muted">{squares.size} squares from the centre · est. value {estimateValue(rules, width, height).toFixed(1)} on {width}×{height}{initial.size ? " · highlighted = first move only" : ""}</span>
      </figcaption>
    </figure>
  );
}
