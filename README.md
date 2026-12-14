# Ruleset Explorer

A tool for **exploring the design space of board-game rulesets**: define rules as data, let AI agents play thousands of games, and compare variants on balance, decisiveness, depth and drama. The goal is to help *design* a board game's gameplay. This repo is not a game itself.

Four ruleset families share one generic `Game` interface (agents, sweeps, metrics and the dashboard work with all of them):
- **`chesslike`**: chess-like games. Board, setup, win conditions and pieces are configurable, and pieces are written in Betza notation.
- **`lines`**: k-in-a-row placement games, with board size, gravity, stones per turn, the pie rule and misère as knobs. Small boards are solved exactly, which gives ground truth for seat bias.
- **`race`**: dice races on a shared track, with hitting, safe cells, blockades, split or summed dice and bonus turns as knobs. Dice are explicit chance nodes, and every roll is luck-scored.
- **`tricks`**: trick-taking card games for 2–6 players, with partnerships, deck shape, trump, follow-suit and scoring as knobs. Hands are hidden; agents see only what their seat can see.

## Quick start

```sh
npm install
npm test                                     # rules (incl. chess perft), agents, metrics, architecture guards
npm run sim   -- --rules mini6 --a ab2 --b ab2 --games 40
npm run sim   -- --rules chess --a ab2 --b ab1 --games 10 --show 1
npm run sim   -- --family tricks --rules partners --a ismcts200 --b ab2 --games 40
npm run sweep -- --exp lines-solved         # bots vs the exact solution on tiny boards
npm run sweep                                # list experiments
npm run sweep -- --exp mini6-rules           # run one (uses all CPU cores), with automatic confirmation runs
npm run analyze -- --run results/<file>.json # re-judge a saved run (new metrics, another --brief) without playing
npm run dashboard                            # live analytics in the browser: http://localhost:5178
npm run ladder -- --rules mini6 --agents random,greedy,ab1,ab2,ab3 --games 40
npm run bench                                # games/s per agent, to catch performance regressions
npm run pieces -- --rules mini6 --betza "NN,FD,C" --size 6
```

Agents: `random`, `greedy` (1-ply), `abN` (alpha-beta depth N, expectimax at chance nodes; two players or two teams), `mctsN` / `mctsNrD` (MCTS with N iterations and a D-ply random rollout; `r0` scores leaves with the evaluator, which is much faster and stronger for chess-likes), `ismctsN` (information-set MCTS for hidden information and any number of players), `perfect` (exact solver; small perfect-information games only) and `omni:<spec>` (sees hidden cards; an upper bound on strength). For tactical chess-likes, alpha-beta is the strongest option; for card games, ISMCTS.

A sweep measures every variant at every self-play strength in the experiment (e.g. ab2 *and* ab3), optionally with adaptive sample sizes, a strong-vs-weak skill test and an agent ladder (Bradley–Terry Elo, skill-chain depth). It then:
1. checks each metric against a **design brief** (target bands; `briefs/<name>.json` or the built-in `default`) and compares each variant with the **baseline variant**, both Holm-corrected;
2. **re-tests every flag and difference on fresh seeds**, and reports only confirmed ones as findings, with their scope ("all strengths" or "only ab2").

Drama metrics (lead changes, comebacks, mop-up) use win probability calibrated from each variant's own self-play, so their thresholds mean the same in every game family. They need two sides (two players or two teams). For any number of players there are seat results (0.5 = fair), decision density (share of turns with a real choice), the runaway-leader rate, and luck (how often the player the dice or deals favoured wins).

**Watching sweeps live.** Run `npm run dashboard` in one terminal and open http://localhost:5178. Then start sweeps in another terminal. The page follows the newest run, and any finished run can be opened from the run menu. It updates about once a second:
- progress per stage and games/s;
- every variant × strength with CIs and brief flags;
- a forest plot to compare variants on any metric;
- for the selected variant: CI convergence, win-probability calibration, the game-length distribution and the agent ladder;
- flags and findings with their confirmation status;
- the latest games;
- **the games themselves**: a board for each worker's game in progress (click one to follow it), and a replay viewer for any finished game, with a move list, controls and a calibrated win-probability strip that marks lead changes, the winner's low point and where the game was decided. Auto-play steps through the newest games; filters and orderings (variant, stage, agent, ending, result; longest, biggest comeback, most lead changes, longest mop-up) find games worth watching, e.g. "ab3, no-progress draws". Click a row in "Latest games" to replay it.

The numbers come from the same analysis code as the CLI.

If visualisation ever slows a sweep down: `npm run sweep -- ... --watch 0` stops workers reporting games in progress (results are identical either way), `npm run dashboard -- --watch 0` serves statistics only, and the page's "Show games" switch stops all replay and live requests. `npm run bench -- --watch 1` measures the cost (within noise at the time of writing).

Sweep output goes to `results/<experiment>-<timestamp>` (written live, as games finish):
- `.json`: the full report (estimates with CIs, brief checks, baseline differences, confirmations, findings, ladders), the exact rules, the brief and provenance (git commit, Node version);
- `.csv`: one row per variant and strength, with CIs;
- `.records.jsonl`: every game, with moves, eval and search traces. `npm run analyze` recomputes everything from it, and the dashboard replays games from it;
- `.live.json`: games in progress while the sweep runs (deleted at the end; not written with `--watch 0`).

## Layout

```
src/core/          Game interface, seeded RNG             (ruleset-agnostic)
src/agents/        random, greedy, alpha-beta, MCTS, ISMCTS, exact solver   (ruleset-agnostic)
src/sim/           game runner and records                             (browser-safe)
src/analysis/      stats, win-prob calibration, metric registry, design brief,
                   agent ladder, sweep report (flags, baseline diffs, confirmation)   (browser-safe)
src/experiments/   experiment schema + expansion, sweep driver (adaptive, confirm)   (browser-safe)
src/node/          worker-thread pool for parallel sweeps               (Node only)
src/games/chesslike/
  betza.ts         Betza piece-notation parser
  rules.ts         ChesslikeRules data type + presets (chess, mini6)
  chesslike.ts     engine driven entirely by a ChesslikeRules object
src/games/lines/   k-in-a-row placement (grid view)
src/games/race/    dice races (track view)
src/games/tricks/  trick-taking card games, hidden hands (zones view)
experiments/       design questions as JSON: base ruleset + axes of variation
briefs/            design briefs (target bands per metric)
src/cli/           sim, sweep, analyze, ladder, bench, compare, pieces, schemas, dashboard server   (Node only)
src/dashboard/     dashboard page (plain JS + SVG until M2)
test/              vitest suites, incl. chess perft and architecture guards
baselines/         reference sweep results for checking refactors (m0, m1b)
scripts/           one-off analyses behind documented findings (re-runnable)
docs/research.md   prior work, metric rationale, pitfalls, mechanics library seed
docs/game-types.md game types to cover and what each needs from the engine
plan.md            roadmap, decisions, warnings, open questions
CLAUDE.md          working rules for AI-assisted development
```

## Adding things

- **A rule variant to test**: add an axis or an experiment JSON in [experiments/](experiments/).
- **A metric**: add it to `METRICS` in [src/analysis/metrics.ts](src/analysis/metrics.ts) as per-game values; it gets CIs, brief checks, baseline tests and confirmation automatically.
- **Your own targets**: write a brief in `briefs/` (see [briefs/example.json](briefs/example.json)) and set `"brief"` in the experiment, or pass `--brief`.
- **A new piece**: give it a Betza string (`"NN"`, `"mfWcfF"`, `"FD"` …). Check it with `npm run pieces`.
- **A new ruleset family**: implement `Game<S, M>` from [src/core/game.ts](src/core/game.ts) and register it in [src/games/registry.ts](src/games/registry.ts). Agents, sweeps and metrics work unchanged.

## Caveats

Metrics measure *rules + agents*. Weak or mis-calibrated bots can invent or hide effects. See the pitfalls section of [docs/research.md](docs/research.md).
