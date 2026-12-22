import { useEffect, useMemo, useState } from "react";
import { DEFAULT_MAX_PLIES, type AnyGame } from "../../core/game.js";
import type { RuleProfile } from "../../core/profile.js";
import { stuckTurns } from "../../games/battle/inspect.js";
import { getFamily } from "../../games/registry.js";
import { viewOf } from "../../sim/replay.js";
import { sampleStart, sanityCheck, type Sanity } from "../lib/engine.js";
import { BoardView } from "../ui/BoardView.js";
import { Card, ErrorBox } from "../ui/common.js";
import { ActivationPanel } from "./ActivationPanel.js";
import { ProfilePanel } from "./ProfilePanel.js";

/** "Valid … ruleset · 2 players". */
export function ValidNote({ family, game }: { family: string; game: AnyGame }) {
  return <div className="errors ok">Valid {family} ruleset · {game.numPlayers} players{game.teams ? ` in ${game.teams.length} teams` : ""}</div>;
}

/**
 * What a ruleset looks like in play, without bots: its start position, a few random games, its rule
 * profile and whether the edits matter. `game` and `rules` belong together (`rules` with defaults
 * filled in); without a game there is nothing to show. `changed`: the top-level fields that differ from `saved`.
 */
export function RuleChecks({ family, game, rules, saved, changed }: { family: string; game?: AnyGame; rules: unknown; saved: unknown; changed: string[] }) {
  const [sanity, setSanity] = useState<Sanity | null>(null);
  const [profile, setProfile] = useState<{ profile: RuleProfile | null; error: string | null } | null>(null);
  const start = useMemo(() => {
    if (!game) return null;
    try { return { ...sampleStart(game), error: null }; } catch (e) { return { state: null, chancePlies: 0, error: (e as Error).message }; }
  }, [game]);

  // Random playouts after edits settle (does every game end? are move texts unique?).
  useEffect(() => {
    setSanity(null);
    if (!game) return;
    const t = setTimeout(() => { try { setSanity(sanityCheck(game, 6)); } catch (e) { setSanity({ games: [], capped: 0, endless: 0, collisions: [`playout crashed: ${(e as Error).message}`], ms: 0 }); } }, 700);
    return () => clearTimeout(t);
  }, [game]);

  // The rule profile (what the rules imply without play), also after edits settle.
  const profiler = getFamily(family).profile;
  useEffect(() => {
    setProfile(null);
    if (!game || !profiler) return;
    const t = setTimeout(() => {
      try { setProfile({ profile: profiler(rules), error: null }); } catch (e) { setProfile({ profile: null, error: (e as Error).message }); }
    }, 900);
    return () => clearTimeout(t);
  }, [game, rules, profiler]);

  return (
    <>
      <Card title="Preview" note={start?.chancePlies ? `start position after the opening deal/draw (seed 1, ${start.chancePlies} chance plies)` : "start position"}>
        {!game ? <p className="muted">Fix the problems above to see the position.</p> : (
          <div className="viewer">
            <div className="board">
              {start?.error ? <ErrorBox error={start.error} /> : <BoardView view={viewOf(game, start!.state)} players={game.numPlayers} cell={36} />}
            </div>
            <div>
              <dl className="kv">
                <dt>Players</dt><dd>{game.numPlayers}{game.teams ? ` (teams ${game.teams.map((t) => t.map((p) => `P${p + 1}`).join("+")).join(" vs ")})` : ""}</dd>
                <dt>First to act</dt><dd>{start && !start.error ? (() => { const a = game.actor(start.state); return a === null ? "nobody (game over at once!)" : a === "chance" ? "chance" : `P${a + 1}`; })() : "–"}</dd>
                <dt>Legal moves</dt><dd>{start && !start.error && game.actor(start.state) !== null ? game.legalMoves(start.state).length : "–"}</dd>
                <dt>Hidden info</dt><dd>{game.observe ? "yes (bots and players see only their own cards)" : "no"}</dd>
              </dl>
              <h3 className="sub-h" style={{ marginTop: 12 }}>Random playouts <span className="muted small">(a conformance check, not a balance measure)</span></h3>
              {!sanity ? <p className="muted small">running…</p> : (
                <div className="small">
                  {sanity.endless > 0 && <div className="errors">{stuckTurns(sanity.endless, sanity.games.length)}</div>}
                  {sanity.capped > sanity.endless && <div className="errors">{sanity.capped - sanity.endless} of {sanity.games.length} random games hit the {(game.maxPlies ?? DEFAULT_MAX_PLIES).toLocaleString("en-GB")}-ply safety cap: the rules may not always end. Add or tighten an end condition.</div>}
                  {sanity.capped === 0 && <div>All {sanity.games.length} random games ended (lengths {Math.min(...sanity.games.map((g) => g.plies))}–{Math.max(...sanity.games.map((g) => g.plies))} plies; endings: {[...new Set(sanity.games.map((g) => g.reason))].join(", ")}).</div>}
                  {sanity.collisions.length > 0
                    ? <div className="errors">Move texts are not unique, so saved games could not be replayed: {sanity.collisions.slice(0, 3).join("; ")}</div>
                    : <div className="muted">Move texts are unique in every position tried.</div>}
                </div>
              )}
            </div>
          </div>
        )}
      </Card>

      {profiler && (
        <Card title="Rule profile" note="what these rules imply before any bot plays them: exact rule properties, models with their assumptions, and predictions a sweep should confirm">
          {!game ? <p className="muted">Fix the problems above to see the profile.</p>
            : !profile ? <p className="muted small">computing…</p>
              : profile.error ? <ErrorBox error={`profile failed: ${profile.error}`} />
                : <ProfilePanel profile={profile.profile!} />}
        </Card>
      )}

      <Card title="Does the change matter?" note="rule activation: how often the edits change anything in positions games actually reach, compared with the saved version">
        {!game ? <p className="muted">Fix the problems above to probe the change.</p>
          : <ActivationPanel family={family} saved={saved} draft={rules} changed={changed} />}
      </Card>
    </>
  );
}
