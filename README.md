# Ruleset Explorer

A tool for **exploring the design space of board-game rulesets**: define rules as data, let AI agents play thousands of games, and compare variants on balance, decisiveness, depth and drama. The goal is to help *design* a board game's gameplay. This repo is not a game itself.

Six ruleset families share one generic `Game` interface (agents, sweeps, metrics and the browser app work with all of them):
- **`chesslike`**: chess-like games. Board, setup, win conditions and pieces are configurable, and pieces are written in Betza notation.
- **`lines`**: k-in-a-row placement games, with board size, gravity, stones per turn, the pie rule and misère as knobs. Small boards are solved exactly, which gives ground truth for seat bias.
- **`race`**: dice races on a shared track, with hitting, safe cells, blockades, split or summed dice and bonus turns as knobs. Dice are explicit chance nodes, and every roll is luck-scored.
- **`tricks`**: trick-taking card games for 2–6 players, with partnerships, deck shape, trump, follow-suit and scoring as knobs. Hands are hidden; agents see only what their seat can see.
- **`duel`**: two-player TCG-style card duels. Cards are data: units and spells with cost, stats, keywords and effects from a small vocabulary (damage, heal, draw, discard, resources, summon, buff, destroy, bounce, grant; chosen, random or area targets; triggers; conditions). The knobs cover three combat models (the attacker picks targets, the defender blocks, or lanes), resource cards / any card as a resource / an automatic gain per turn / colours, mulligans, first-player compensation and deck-out rules. A ruleset holds its card pool, deck lists and each seat's deck.
- **`battle`**: two-player card battles whose rules are files as well: a game is a folder with its rules, cards, decks and small tests, written with one list of building blocks and read back as English sentences. To design one, follow [docs/designing-a-card-battle.md](docs/designing-a-card-battle.md); every block is explained in [docs/battle-blocks.md](docs/battle-blocks.md). It comes with two examples: `ember-arena`, with attacks one at a time and defence from the hand, and `lands-and-creatures`, with lands that pay for cards, attacks of all creatures together and blockers.

## Quick start

```sh
npm install
npm run app                                  # the browser app: http://localhost:5178 (see "The app" below)
npm test                                     # rules (incl. chess perft), agents, metrics, architecture guards
npm run sim   -- --rules mini6 --a ab2 --b ab2 --games 40
npm run sim   -- --rules chess --a ab2 --b ab1 --games 10 --show 1
npm run sim   -- --family tricks --rules partners --a ismcts200 --b ab2 --games 40
npm run sim   -- --family duel --rules skirmish --a ismcts400 --b greedy --games 20
npm run sweep -- --exp lines-solved         # bots vs the exact solution on tiny boards
npm run sweep                                # list experiments
npm run sweep -- --exp mini6-rules           # run one (uses all CPU cores), with automatic confirmation runs
npm run analyze -- --run results/<file>.json # re-judge a saved run (new metrics, another --brief) without playing
npm run ladder -- --rules mini6 --agents random,greedy,ab1,ab2,ab3 --games 40
npm run bench                                # games/s per agent, to catch performance regressions
npm run pieces -- --rules mini6 --betza "NN,FD,C" --size 6
npm run check  -- --rules ember-arena        # check a battle game's folder: mistakes, scenarios, random games
```

In PowerShell, quote the two dashes (`npm run check "--" --rules ember-arena`): it drops them otherwise.

Agents: `random`, `greedy` (1-ply), `abN` (alpha-beta depth N, expectimax at chance nodes; two players or two teams), `mctsN` / `mctsNrD` (MCTS with N iterations and a D-ply random rollout; `r0` scores leaves with the evaluator, which is much faster and stronger for chess-likes), `ismctsN` (information-set MCTS for hidden information and any number of players; it and `mctsN` use a game's own search settings where the spec says nothing, which only `battle` has), `perfect` (exact solver; small perfect-information games only) and `omni:<spec>` (sees hidden cards; an upper bound on strength). For tactical chess-likes, alpha-beta is the strongest option; for card games, ISMCTS.

A sweep measures every variant at every self-play strength in the experiment (e.g. ab2 *and* ab3), optionally with adaptive sample sizes, a strong-vs-weak skill test and an agent ladder (Bradley–Terry Elo, skill-chain depth). It then:
1. checks each metric against a **design brief** (target bands; `briefs/<name>.json` or the built-in `default`) and compares each variant with the **baseline variant**, both Holm-corrected;
2. **re-tests every flag and difference on fresh seeds**, and reports only confirmed ones as findings, with their scope ("all strengths" or "only ab2").

Drama metrics (lead changes, comebacks, mop-up) use win probability calibrated from each variant's own self-play, so their thresholds mean the same in every game family. They need two sides (two players or two teams). For any number of players there are seat results (0.5 = fair), decision density (share of turns with a real choice), the runaway-leader rate, and luck (how often the player the dice or deals favoured wins).

## The app

`npm run app` (or `npm run dashboard`, the old name) serves http://localhost:5178. It is a local tool: it reads and writes plain JSON files in the repo (the same files the CLI uses), and sweeps started from it are ordinary `npm run sweep` runs. Pages:

- **Rulesets.** The library of presets and your rulesets (`rulesets/<family>/<name>.json`). The editor is a form generated from the family's schema, with every knob's description, range and default, plus a JSON tab. It validates as you type and shows the start position, a random-playout sanity check (do games end? are move texts unique?) and, for chess-likes, each piece's reach next to its Betza string. **Quick check** runs a one-click sweep of the ruleset (two self-play strengths, a skill test, the design brief, confirmation runs) and opens it in Runs.
- **Play.** Play any ruleset (saved, preset, or unsaved edits) against bots or hot-seat. Every seat is a person or any agent spec. Move by clicking the board, or pick from the move list. Undo is available, chance comes from a seed (undo never rerolls), and hidden cards stay hidden from whoever is not holding them. When a game ends, a 10-second rating (fun, tension, agency) is saved with the game to `playtests/<family>.jsonl`.
- **Experiments.** Build a sweep: choose a base ruleset, then add axes by picking a knob and listing values (or a family transform). Choose which bots measure it, a design brief and the baseline. The page expands and validates every variant as you type, shows what each variant changes and how many games the sweep will play, saves to `experiments/<name>.json` and runs it in the background (one sweep at a time; stoppable).
- **Runs.** Live and finished sweeps (it follows the newest run). It shows:
  - progress per stage;
  - every variant × strength with CIs and brief flags;
  - a forest plot, or a two-axis heatmap, of any metric;
  - CI convergence, calibration, game lengths and the agent ladder for the selected variant;
  - flags and findings with their confirmation status, each linked to its games.

  The game viewer shows boards in progress and replays any finished game, with a calibrated win-probability strip (lead changes, the winner's low point, where it was decided). Filters and orderings find games worth watching. **Compare runs** tests two runs (or a run against a baseline) metric by metric, Holm-corrected.
- **Playtests.** The games people played, with their ratings per ruleset (small samples: notes, not findings) and a replay of each.

The page computes no statistics of its own: the numbers come from the same analysis code as the CLI. If watching ever slows a sweep down: `npm run sweep -- ... --watch 0` stops workers reporting games in progress (results are identical either way), `npm run app -- --watch 0` serves statistics only, and the Runs page's "Show games" switch stops all replay and live requests.

Sweep output goes to `results/<experiment>-<timestamp>` (written live, as games finish):
- `.json`: the full report (estimates with CIs, brief checks, baseline differences, confirmations, findings, ladders), the exact rules, the brief and provenance (git commit, Node version);
- `.csv`: one row per variant and strength, with CIs;
- `.records.jsonl`: every game, with moves, eval and search traces. `npm run analyze` recomputes everything from it, and the app replays games from it;
- `.live.json`: games in progress while the sweep runs (deleted at the end; not written with `--watch 0`).

## Layout

```
src/core/          Game interface, seeded RNG             (ruleset-agnostic)
src/agents/        random, greedy, alpha-beta, MCTS, ISMCTS, exact solver   (ruleset-agnostic)
src/sim/           game runner and records                             (browser-safe)
src/analysis/      stats, win-prob calibration, metric registry, design brief,
                   agent ladder, sweep report (flags, baseline diffs, confirmation)   (browser-safe)
src/experiments/   experiment schema + expansion, sweep driver (adaptive, confirm)   (browser-safe)
src/node/          worker-thread pool for parallel sweeps; server/ = the app's API server   (Node only)
src/app/           the browser app (React + Vite): runs, rulesets, play, experiments, playtests
src/games/chesslike/
  betza.ts         Betza piece-notation parser
  rules.ts         ChesslikeRules data type + presets (chess, mini6)
  chesslike.ts     engine driven entirely by a ChesslikeRules object
src/games/lines/   k-in-a-row placement (grid view)
src/games/race/    dice races (track view)
src/games/tricks/  trick-taking card games, hidden hands (zones view)
src/games/battle/  card battles from files: blocks/ (the words), format.ts and check.ts (mistakes), compile.ts, engine.ts
src/games/duel/    TCG-style card duels: rules.ts (knobs, card and effect schema), cards.ts (sample pool, decks, presets), duel.ts (engine)
experiments/       design questions as JSON: base ruleset + axes of variation
briefs/            design briefs (target bands per metric)
src/cli/           app, sim, sweep, analyze, ladder, bench, compare, pieces, schemas, check, blocks   (Node only)
rulesets/          your rulesets, saved by the app (rulesets/<family>/<name>.json; battle games are folders)
playtests/         games played in the app, with ratings (playtests/<family>.jsonl)
test/              vitest suites, incl. chess perft and architecture guards
baselines/         reference sweep results for checking refactors (m0, m1b)
scripts/           one-off analyses behind documented findings (re-runnable)
docs/research.md   prior work, metric rationale, pitfalls, mechanics library seed
docs/designing-a-card-battle.md   guide for people who design a card battle
docs/battle-blocks.md   every building block with examples (npm run blocks)
docs/game-types.md game types to cover and what each needs from the engine
plan.md            roadmap, decisions, warnings, open questions
CLAUDE.md          working rules for AI-assisted development
```

## Adding things

- **A rule variant to test**: add an axis or an experiment JSON in [experiments/](experiments/).
- **A metric**: add it to `METRICS` in [src/analysis/metrics.ts](src/analysis/metrics.ts) as per-game values; it gets CIs, brief checks, baseline tests and confirmation automatically.
- **Your own targets**: write a brief in `briefs/` (see [briefs/example.json](briefs/example.json)) and set `"brief"` in the experiment, or pass `--brief`.
- **A new piece**: give it a Betza string (`"NN"`, `"mfWcfF"`, `"FD"` …). Check it with `npm run pieces`.
- **A new ruleset family**: implement `Game<S, M>` from [src/core/game.ts](src/core/game.ts) and register it in [src/games/registry.ts](src/games/registry.ts). Agents, sweeps and metrics work unchanged. For the app, add `view` (what to draw, as plain data) and `moveAnchors` (where each move touches the board, for click-to-move), and give the family `quickCheck` defaults. The ruleset editor and experiment builder come from the family's Zod schema.

## Caveats

Metrics measure *rules + agents*. Weak or mis-calibrated bots can invent or hide effects. See the pitfalls section of [docs/research.md](docs/research.md).
