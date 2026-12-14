/**
 * Inspect pieces: mobility and estimated value on a given board size.
 * Useful when inventing pieces: compare a new Betza string against known ones.
 *
 *   npm run pieces -- --rules mini6
 *   npm run pieces -- --betza "NN,FD,WA,C" --size 8
 */
import { parseBetza } from "../games/chesslike/betza.js";
import { averageMobility, estimateValue } from "../games/chesslike/chesslike.js";
import { PRESETS } from "../games/chesslike/rules.js";
import { parseArgs } from "./args.js";

const args = parseArgs(process.argv.slice(2), { rules: "", betza: "", size: "8" });
const rows: { name: string; betza: string; given?: number; w: number; h: number }[] = [];
if (args.rules) {
  const r = PRESETS[args.rules];
  if (!r) throw new Error(`Unknown preset ${args.rules}`);
  for (const [sym, p] of Object.entries(r.pieces)) {
    rows.push({ name: `${sym} ${p.name}${p.royal ? " (royal)" : ""}`, betza: p.betza, given: p.value, w: r.width, h: r.height });
  }
}
for (const b of args.betza.split(",").filter(Boolean)) {
  const n = Number(args.size);
  rows.push({ name: b, betza: b, w: n, h: n });
}
if (!rows.length) {
  console.log("Pass --rules <preset> and/or --betza \"N,NN,FD\" [--size 8]");
  process.exit(0);
}
console.log("piece".padEnd(24) + "betza".padEnd(16) + "board  mobility  est.value  given");
for (const r of rows) {
  const rules = parseBetza(r.betza);
  console.log(
    r.name.padEnd(24) + r.betza.padEnd(16) + `${r.w}x${r.h}`.padEnd(7) +
    averageMobility(rules, r.w, r.h).toFixed(2).padStart(8) +
    estimateValue(rules, r.w, r.h).toFixed(1).padStart(11) +
    (r.given !== undefined ? String(r.given).padStart(7) : ""),
  );
}
