// M3a seat check (plan.md, "What M3a's first runs showed" 2): first-player share with and without the
// second-player compensation, ismcts100 self-play. Run: npx tsx scripts/m3a/seat-check.ts [games=60]
import { agentFromSpec } from "../../src/agents/agents.js";
import { makeGame, resolveRules } from "../../src/games/registry.js";
import { playGame } from "../../src/sim/runner.js";

const N = Number(process.argv[2] ?? 60);
for (const preset of ["skirmish", "steady"]) {
  for (const comp of [true, false]) {
    const rules = { ...resolveRules("duel", preset), ...(comp ? {} : { firstPlayerSkipsDraw: false, secondPlayerExtraCards: 0 }) };
    const g = makeGame({ family: "duel", rules });
    let p0 = 0, decisive = 0;
    for (let i = 0; i < N; i++) {
      const r = playGame(g, [agentFromSpec("ismcts100"), agentFromSpec("ismcts100")], 1000 + i);
      if (r.winner !== null) { decisive++; if (r.winner === 0) p0++; }
    }
    console.log(`${preset} compensation=${comp}: first player wins ${p0}/${decisive} (${Math.round(100 * p0 / decisive)}%)`);
  }
}
