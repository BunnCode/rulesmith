import type { ContentLog } from "../../core/content.js";

/**
 * What each player was dealt, drew and played in a recorded duel, from its move texts
 * (`Duel.moveToString`): draws are chance plies `draw <card>>P<n>`, casts are
 * `play <card>[ @L<lane>][ > <target>]`, any-card-as-resource plays are `resource <card>`.
 * Card names can't contain "@" or ">" (rules.ts), so the texts parse unambiguously.
 * The opening deal is everything a player drew before their first decision (the mulligan,
 * or their first move without one). test/meta.test.ts checks this against the engine.
 */

const DRAW = /^draw (.+)>P(\d+)$/;
const PLAY = /^play (.+?)(?: @L\d+)?(?: > .+)?$/;
const RESOURCE = /^resource (.+)$/;

export function duelContent(moves: string[], actors: number[]): ContentLog {
  const log: ContentLog = { opening: [[], []], drawn: [[], []], played: [[], []], other: [[], []] };
  const decided = [false, false];
  for (let i = 0; i < moves.length; i++) {
    const text = moves[i], a = actors[i];
    if (a < 0) {
      const d = DRAW.exec(text);
      if (!d) continue; // random targets and discards
      const p = Number(d[2]) - 1;
      if (p === 0 || p === 1) (decided[p] ? log.drawn : log.opening)[p].push(d[1]);
      continue;
    }
    if (a !== 0 && a !== 1) continue;
    decided[a] = true;
    const play = PLAY.exec(text);
    if (play) { log.played[a].push(play[1]); continue; }
    const res = RESOURCE.exec(text);
    if (res) log.other[a].push(res[1]);
  }
  return log;
}
