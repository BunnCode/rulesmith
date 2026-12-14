import { wilson, type SelfPlayMetrics } from "./metrics.js";

/**
 * Rule-of-thumb red flags. Thresholds are deliberately simple and editable;
 * they are prompts for a designer to look closer, not verdicts.
 */
export interface Diagnosis {
  flag: string;
  detail: string;
}

export function diagnose(m: SelfPlayMetrics, skill?: number): Diagnosis[] {
  const out: Diagnosis[] = [];
  const decisive = Math.round((1 - m.drawRate) * m.games);
  const w0 = Math.round(m.seat0WinRate * m.games);
  const [lo, hi] = wilson(w0, decisive);
  if (decisive >= 10 && (lo > 0.5 || hi < 0.5)) {
    out.push({
      flag: "SEAT-BIAS",
      detail: `${lo > 0.5 ? "first" : "second"} player wins ${(m.firstPlayerShare * 100).toFixed(0)}% of decisive games`,
    });
  }
  if (m.drawRate > 0.4) out.push({ flag: "DRAWISH", detail: `${(m.drawRate * 100).toFixed(0)}% draws` });
  if (skill !== undefined && skill < 0.7) {
    out.push({ flag: "LOW-SKILL-GRADIENT", detail: `stronger search only scores ${(skill * 100).toFixed(0)}%` });
  }
  if (m.mopUpFraction > 0.4) {
    out.push({ flag: "LONG-MOP-UP", detail: `${(m.mopUpFraction * 100).toFixed(0)}% of play happens after the game is decided` });
  }
  if (m.lengthMedian < 20) out.push({ flag: "SHORT", detail: `median ${m.lengthMedian} plies` });
  if (m.branchingMean < 6) out.push({ flag: "CRAMPED", detail: `only ${m.branchingMean.toFixed(1)} moves per turn on average` });
  return out;
}
