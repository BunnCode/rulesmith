// Exact resource development for duel decks that use resource cards (docs/measurement-strategy.md, P1).
// No bots, no sampling: draws from a deck are hypergeometric, so the chance of being "on curve"
// (one resource played on each of your turns) is computed exactly, per seat and per
// first-player compensation setting.
// Model: no mulligan; a player plays a resource card whenever they hold one (one per turn).
// Run: npx tsx scripts/measurement/resource-curve.ts [preset=blockade] [turn=4]
import { resolveRules } from "../../src/games/registry.js";
import type { DuelRules } from "../../src/games/duel/rules.js";

interface TurnStats { onCurve: number; missedTwoPlus: number; expectedInPlay: number }

/** Resources in play after each of a player's turns 1..T, exact over all draw orders. */
function development(deckSize: number, resources: number, seenBy: (t: number) => number, T: number): TurnStats[] {
  const add = (m: Map<string, number>, k: string, p: number) => { if (p > 0) m.set(k, (m.get(k) ?? 0) + p); };
  let states = new Map<string, number>([["0,0", 1]]); // "resources seen,resources played" -> probability
  let drawn = 0;
  const out: TurnStats[] = [];
  for (let t = 1; t <= T; t++) {
    const target = Math.min(deckSize, seenBy(t));
    for (; drawn < target; drawn++) {
      const next = new Map<string, number>();
      for (const [k, p] of states) {
        const [seen, played] = k.split(",").map(Number);
        const q = (resources - seen) / (deckSize - drawn);
        add(next, `${seen + 1},${played}`, p * q);
        add(next, `${seen},${played}`, p * (1 - q));
      }
      states = next;
    }
    const next = new Map<string, number>();
    for (const [k, p] of states) {
      const [seen, played] = k.split(",").map(Number);
      add(next, `${seen},${seen > played ? played + 1 : played}`, p);
    }
    states = next;
    const row: TurnStats = { onCurve: 0, missedTwoPlus: 0, expectedInPlay: 0 };
    for (const [k, p] of states) {
      const played = Number(k.split(",")[1]);
      if (played === t) row.onCurve += p;
      if (played <= t - 2) row.missedTwoPlus += p;
      row.expectedInPlay += p * played;
    }
    out.push(row);
  }
  return out;
}

const preset = process.argv[2] ?? "blockade";
const turn = Number(process.argv[3] ?? 4);
const rules = resolveRules("duel", preset) as DuelRules;
if (rules.resources.anyCardAsResource || rules.resources.gainPerTurn > 0 || rules.resources.playsPerTurn !== 1) {
  console.log(`${preset}: this model needs resource cards only (no anyCardAsResource, no gainPerTurn, one resource play per turn).`);
  process.exit(1);
}
const deckOf = (seat: number) => {
  const list = rules.decks[rules.seats[seat]];
  let size = 0, res = 0;
  for (const [card, k] of Object.entries(list)) { size += k; if (rules.cards[card].type === "resource") res += k; }
  return { size, res };
};
const pct = (x: number) => `${(100 * x).toFixed(0)}%`.padStart(4);
console.log(`${preset}: seat decks ${rules.seats.join(" / ")}; ${rules.startingHand}-card opening hands; standing at turn ${turn} (each player's own turns)`);
const extra = Math.max(1, rules.secondPlayerExtraCards);
const settings: [string, boolean, number][] = [
  ["none", false, 0], ["first skips draw", true, 0], [`second +${extra} card(s)`, false, extra], ["both", true, extra],
];
for (const [label, skip, plus] of settings) {
  const isPreset = skip === rules.firstPlayerSkipsDraw && plus === rules.secondPlayerExtraCards;
  const [a, b] = [0, 1].map((seat) => {
    const d = deckOf(seat);
    const seen = seat === 0 ? (t: number) => rules.startingHand + t - (skip ? 1 : 0) : (t: number) => rules.startingHand + plus + t;
    return development(d.size, d.res, seen, turn)[turn - 1];
  });
  console.log(
    `${(label + (isPreset ? " (preset)" : "")).padEnd(30)} on curve P1 ${pct(a.onCurve)} P2 ${pct(b.onCurve)}` +
    `   missed 2+ drops P1 ${pct(a.missedTwoPlus)} P2 ${pct(b.missedTwoPlus)}` +
    `   resources in play P1 ${a.expectedInPlay.toFixed(2)} P2 ${b.expectedInPlay.toFixed(2)}`,
  );
}
