# CLAUDE.md

This repo is a **tool for exploring game-ruleset design space** (chess-likes, card games, board games): rules as data → AI self-play at scale → balance/depth/drama metrics → design insight. It is *not* a game. Read [plan.md](plan.md) first: it has the roadmap, decisions, warnings and open questions. Background: [docs/research.md](docs/research.md) and [docs/game-types.md](docs/game-types.md).

## Commands

```sh
npm test                 # vitest: rules (incl. chess perft), agents, metrics, replay, architecture guards (~2s)
                         #   single-file runs (npx vitest run watch) need an upper-case drive cwd (C:\...), see plan warning 11
npm run typecheck        # tsc --noEmit
npm run sim   -- --rules mini6 --a ab2 --b ab2 --games 40 [--show 1]
npm run sim   -- --family chesslike --rules my-variant.json
npm run sim   -- --family tricks --rules three --a ismcts200 --b random --games 60   # families: chesslike, lines, race, tricks
npm run sweep -- --exp mini6-rules          # experiments/mini6-rules.json; parallel; flags + baseline diffs, auto-confirmed on fresh seeds;
                                            #   writes results/<exp>-<time>.{json,csv,records.jsonl}  (--no-confirm 1, --brief <name>)
npm run analyze -- --run results/<file>.json [--brief <name>]   # recompute the report from saved records (no games played)
npm run dashboard                           # http://localhost:5178 : live view of running and finished sweeps (follows the newest run),
                                            #   incl. live boards per worker and a replay viewer (--watch 0 = statistics only)
npm run ladder -- --rules mini6 --agents random,greedy,ab1,ab2,ab3 --games 40   # Bradley–Terry Elo, skill-chain depth
npm run bench  [-- --agents random,ab2 --games 10]   # games/s per family × agent, single thread (--watch 1: with live reporting on)
npm run compare -- --run results/<file>.json --base baselines/m1b/mini6-rules.json [--agent ab2]   # per-variant z-tests, Holm-corrected
npm run schemas                             # regenerate schemas/*.json after changing a Zod schema (a test checks they're current)
npm run pieces -- --rules mini6 --betza "NN,FD"
```

Agent specs: `random`, `greedy`, `abN` (alpha-beta depth N, expectimax at chance nodes; two players or two teams only), `mctsN` / `mctsNrD` (N iterations, D-ply random rollout; `r0` = score leaves with the evaluator), `ismctsN` / `ismctsNrD` (single-observer information-set MCTS; any number of players, hidden information), `perfect` (exact solver, `src/agents/solver.ts`; small perfect-information games with `stateKey`), `omni:<spec>` (sees hidden information; strength upper bound). Depth counts *plies* (player decisions), not turns: in multi-stone or split-dice turns, ab2 may never see the opponent reply.

Experiments are JSON in `experiments/` (schema: `schemas/experiment.schema.json`). Axis values apply `set` (JSON merge patch) or a named family `transform`; every variant is validated against the family's Zod schema. `selfPlay.agents` lists strengths (every metric is reported per strength); `selfPlay.adaptive`, `ladder`, `baseline`, `brief`, `alpha` and `confirm` are optional.

Design briefs (target band per metric) are `"default"` (built in, `src/analysis/brief.ts`) or JSON in `briefs/` (schema: `schemas/brief.schema.json`). Metric ids are the `METRICS` registry in `src/analysis/metrics.ts`; a new metric added there automatically gets CIs, brief checks, baseline tests and confirmation.

## Architecture rules (enforced by tests where possible)

- **Engine code is browser-safe.** Only `src/node/` (worker pool) and `src/cli/` may use Node APIs. `src/core`, `src/agents`, `src/sim`, `src/games`, `src/experiments`, `src/analysis` must run in a browser (test/architecture.test.ts). Simulation loops that need parallelism take an injected job runner (`RunJobs` in `src/experiments/driver.ts`) instead of importing the pool.
- **Simulate once, analyse many times.** Metrics, flags and findings are computed from records by pure code (`analyzeSweep` in `src/analysis/report.ts`). Never compute a reported number only inside a CLI, a worker or the dashboard page. Sweeps append each game to `records.jsonl` as it finishes; the dashboard server (`src/cli/dashboard.ts`) re-runs `analyzeSweep` on the growing file, so `analyzeSweep` must stay fast (~0.3 s for 10k games) and independent of record order.
- **Dashboard client** (`src/dashboard/`, `games.js` = game viewer) is plain JS + hand-built SVG until M2 brings Vite + TS. It only draws what the server sends; no statistics in the page. Chart colours follow the dataviz palette roles in `style.css` (series 1–3 = self-play strengths).
- **Watching games** (M1c). Server endpoints: `/api/stream` (analysis snapshots, SSE), `/api/games` (filtered/ordered game lists via `listGames`), `/api/game` (one game replayed: views per ply, calibrated win probability, drama events), `/api/live` (the sweep's `<run>.live.json`). Records are replayed by matching `moveToString` against legal moves (`src/sim/replay.ts`), so **move texts must be unique per state** (conformance test covers every family preset). Families draw through `Game.view()`, plain JSON data (`grid`, `track`, `zones`; add kinds in `src/core/game.ts` and a drawing in `games.js`); without it the text `render()` is shown. Views of hidden-information games show every hand (replays are omniscient). Drama events come from `dramaEvents` in `calibration.ts`, the same definitions the metrics use. Live reporting (`onPly`, `src/node/live.ts`) only observes, and a test checks records are identical with it on and off. `--watch 0` on sweep/dashboard turns it off.
- **All randomness is seeded.** Never `Math.random` (enforced). Use `makeRng`/`deriveSeed`. The runner gives the game's chance (stream 0) and each seat's agent (stream i+1) separate streams, so one agent's behaviour never shifts another's dice or deals.
- **Agent budgets are iterations/depth, never wall-clock time**, so results reproduce on any machine.
- **States are immutable.** `applyMove` returns a new state. Lazily cached fields on a state (e.g. `_legal`) are fine.
- **Rulesets are JSON-serializable data.** Game-specific code lives only in `src/games/<family>/`. Agents, metrics and sweeps talk only to the `Game` interface in `src/core/game.ts`, and build games from `{family, rules}` through `src/games/registry.ts`.
- **One Zod schema per family is the source of truth** for ruleset types, validation, defaults, ranges and descriptions (`src/games/<family>/rules.ts`). New knobs go there, with `.describe()` and a range.
- **Randomness in games is explicit chance nodes** (`actor(s) === "chance"`, outcomes = `legalMoves`, probabilities = `chanceWeights`). `initialState()` is deterministic; never draw random numbers inside `applyMove`.
- **Hidden information goes through `observe`/`determinize`.** The runner hands agents observations, never the true state (except `omni:` agents). An observation must not depend on unseen cards (tricks test "no leak").
- **N players.** Records carry `teams` when the game has them. Calibration and the drama metrics need two sides (2 players or 2 teams; `twoSided` in `calibration.ts`); `firstPlayerShare` is two-sided only, `firstSeatResult` works for any N. Sweep seats come from `seatShape` in the driver: self-play fills every seat; skill games rotate the strong agent (or team) through every seat on one seed (duplicate deals); ladder pairs alternate seats.
- **Luck.** The runner records `luck` per chance ply (evaluated value after the outcome minus the expectation over outcomes, `chanceLuck`); chance nodes with more than 400 outcomes are skipped.
- **ESM + strict TypeScript.** Import specifiers end in `.js` (resolved to `.ts` by tsx/vitest). No build step.

## Validating changes

- Touching chesslike move generation → the perft test must still give 20 / 400 / 8902 / 197281.
- Refactoring engine, agents or metrics → re-run the experiments and compare with `baselines/m1b/` (`--agent ab2` / `ab3`; `baselines/m0/` still works for ab2). Exact numbers will differ if the random-number consumption changes; metrics should agree within confidence intervals.
- Only **confirmed** findings (re-tested on fresh seeds by the sweep, Holm-corrected) may be reported as findings. A "watch" or an unconfirmed flag is a hypothesis. Sweeps test many variants, so false flags are expected (see research.md pitfalls). Running with `--no-confirm 1` is for quick looks only.
- Metrics measure *rules + agents*. Before attributing an effect to a rule, check whether the bots could cause it (search depth, evaluation, horizon): measure at two or more strengths (`selfPlay.agents: ["ab2", "ab3"]`) and report the finding's scope ("all strengths" vs "only ab2"). Several mini6 effects reverse between depth 2 and 3.
- Drama metrics (lead changes, comebacks, mop-up) use calibrated win probability, fitted per variant and strength. A calibration whose Brier score is barely below the constant baseline means the signal is uninformative there; don't trust the drama numbers for that condition.

## Content rule

Test rulesets use generic, original mechanics. Don't recreate commercial games (names, characters, card text, art, distinctive layouts), even renamed.

## Housekeeping

- `results/` is gitignored scratch output; `baselines/` is committed reference output.
- When a milestone or plan item is finished or changed, update plan.md (status + decisions) in the same piece of work.
