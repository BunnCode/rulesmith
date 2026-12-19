# CLAUDE.md

This repo is a **tool for exploring game-ruleset design space** (chess-likes, card games, board games): rules as data → AI self-play at scale → balance/depth/drama metrics → design insight. It is *not* a game. Read [plan.md](plan.md) first: it has the roadmap, decisions, warnings and open questions. Background: [docs/research.md](docs/research.md) and [docs/game-types.md](docs/game-types.md).

## Commands

```sh
npm test                 # vitest: rules (incl. chess perft), agents, metrics, replay, architecture guards (~2s)
                         #   single-file runs (npx vitest run watch) need an upper-case drive cwd (C:\...), see plan warning 11
npm run typecheck        # tsc --noEmit
npm run sim   -- --rules mini6 --a ab2 --b ab2 --games 40 [--show 1]
npm run sim   -- --family chesslike --rules my-variant.json
npm run sim   -- --family tricks --rules three --a ismcts200 --b random --games 60   # families: chesslike, lines, race, tricks, duel
npm run sweep -- --exp mini6-rules          # experiments/mini6-rules.json; parallel; flags + baseline diffs, auto-confirmed on fresh seeds;
                                            #   writes results/<exp>-<time>.{json,csv,records.jsonl}  (--no-confirm 1, --brief <name>)
npm run analyze -- --run results/<file>.json [--brief <name>]   # recompute the report from saved records (no games played)
npm run app                                 # the browser app on http://localhost:5178 (`npm run dashboard` = same): runs, rulesets,
                                            #   play, experiments, playtests (--watch 0 = no replays/live boards). Vite runs inside it (HMR)
npm run build:app                           # optional: static bundle in dist/app (checks the app bundles, worker included)
npm run ladder -- --rules mini6 --agents random,greedy,ab1,ab2,ab3 --games 40   # Bradley–Terry Elo, skill-chain depth
npm run bench  [-- --agents random,ab2 --games 10]   # games/s per family × agent, single thread (--watch 1: with live reporting on)
npm run compare -- --run results/<file>.json --base baselines/m1b/mini6-rules.json [--agent ab2]   # per-variant z-tests, Holm-corrected
npm run schemas                             # regenerate schemas/*.json after changing a Zod schema (a test checks they're current)
npm run pieces -- --rules mini6 --betza "NN,FD"
npm run profile -- --family duel --rules blockade   # rule profile: exact rule properties, models, predictions; no bot games
npm run profile -- --family race --rules race24 --set '{"hitting":false}'   # --set = JSON merge patch; --budget N for bigger exact solves
npm run activation -- --family lines --rules line43 --set '{"overline":"doesNotWin"}'   # how often a rule change makes any difference (lockstep games)
```

Agent specs: `random`, `greedy`, `abN` (alpha-beta depth N, expectimax at chance nodes; two players or two teams only), `mctsN` / `mctsNrD` (N iterations, D-ply random rollout; `r0` = score leaves with the evaluator), `ismctsN` / `ismctsNrD` (single-observer information-set MCTS; any number of players, hidden information), `perfect` (exact solver, `src/agents/solver.ts`; small perfect-information games with `stateKey`), `omni:<spec>` (sees hidden information; strength upper bound). Depth counts *plies* (player decisions), not turns: in multi-stone or split-dice turns, ab2 may never see the opponent reply.

Experiments are JSON in `experiments/` (schema: `schemas/experiment.schema.json`). Axis values apply `set` (JSON merge patch) or a named family `transform`; every variant is validated against the family's Zod schema. `selfPlay.agents` lists strengths (every metric is reported per strength); `selfPlay.adaptive`, `ladder`, `baseline`, `brief`, `alpha` and `confirm` are optional.

Design briefs (target band per metric) are `"default"` (built in, `src/analysis/brief.ts`) or JSON in `briefs/` (schema: `schemas/brief.schema.json`). Metric ids are the `METRICS` registry in `src/analysis/metrics.ts`; a new metric added there automatically gets CIs, brief checks, baseline tests, confirmation and a convergence test. Give it a `kind` (`value`: defined by optimal play; `player`: depends on who plays; see `src/analysis/evidence.ts`).

## Architecture rules (enforced by tests where possible)

- **Engine code is browser-safe.** Only `src/node/` (worker pool) and `src/cli/` may use Node APIs. `src/core`, `src/agents`, `src/sim`, `src/games`, `src/experiments`, `src/analysis` must run in a browser (test/architecture.test.ts). Simulation loops that need parallelism take an injected job runner (`RunJobs` in `src/experiments/driver.ts`) instead of importing the pool.
- **Simulate once, analyse many times.** Metrics, flags and findings are computed from records by pure code (`analyzeSweep` in `src/analysis/report.ts`; run comparison `compare.ts`; playtest summaries `playtests.ts`). Never compute a reported number only inside a CLI, a worker or the app page. Sweeps append each game to `records.jsonl` as it finishes; the app server (`src/node/server/runs-live.ts`) re-runs `analyzeSweep` on the growing file, so `analyzeSweep` must stay fast (~0.3 s for 10k games) and independent of record order.
- **The app** (M2). `src/app/` is React + TypeScript, browser-only, served by Vite in middleware mode inside the Node server (`src/node/server/app-server.ts`, one port, no build step). It imports the engine directly (validation, the ruleset editor's previews, Play, replays of playtests) but reaches server code only over HTTP (architecture test: `src/app` is browser-safe and imports `src/node`/`src/cli` as types only). No statistics in the page: it draws what the server's analysis code returns. Forms are generated from the Zod schemas (`z.toJSONSchema` → `SchemaForm`), so a new knob needs no UI code. Chart colours follow the dataviz palette roles in `styles.css` (series 1–3 = self-play strengths).
- **App files and API.** The server's `Library` (`src/node/server/library.ts`) owns `rulesets/<family>/<name>.json`, `experiments/<name>.json`, `briefs/<name>.json` and `playtests/<family>.jsonl`, and validates everything before writing it (presets are read-only; a playtest must replay to its recorded ending). Sweeps started from the app are the `sweep` CLI forked with an IPC channel (`SweepManager`, one at a time; "stop" keeps the finished games and marks the run `stopped`). The endpoint list is at the top of `app-server.ts`.
- **Play** (`src/app/play/`). Bots run in a Web Worker (`bot.worker.ts`), rebuilding the game from `{family, rules}` and the move texts. Chance at ply i and the bot at ply i use their own streams (`session.ts`: `chanceStream`, `botStream`), so undo never rerolls. Click-to-move uses the optional `Game.moveAnchors` (cells as in the view's marks, or a card's zone and index plus `targets`, the cards or slots clicked after it, resolved by prefix in `session.ts` `clickOnCard`); a conformance test checks that every anchored move of every preset can be reached by clicking. Hidden information: `view(s, last, viewer)` must hide what `viewer` cannot see (test: the view is identical across determinizations of the viewer's observation), and the move log hides chance texts (deals) while cards are hidden.
- **Rule profiles** (`Family.profile`, format in `src/core/profile.ts`). Pure, browser-safe, under ~1 s: the Rulesets page runs it after every edit. Each section states its kind (rule / value / player), method (exact / bound / model / simulation) and assumptions; predictions name a metric id so sweeps can confirm them. Compute exactly where possible; a sampled model (the duel goldfish clock) is seeded and plays no bot games. Families with a profile: duel, race, lines. `scripts/measurement/profile-vs-sweep.ts <run>` sets a run's measurements against its profile predictions (bounds included).
- **Quick check.** Each family has `quickCheck` defaults (self-play strengths, games, skill test) in its `Family` object; the Rulesets page and new experiments use them.
- **Watching games** (M1c). Server endpoints: `/api/stream` (analysis snapshots, SSE), `/api/games` (filtered/ordered game lists via `listGames`), `/api/game` (one game replayed: views per ply, calibrated win probability, drama events), `/api/live` (the sweep's `<run>.live.json`). Records are replayed by matching `moveToString` against legal moves (`src/sim/replay.ts`), so **move texts must be unique per state** (conformance test covers every family preset). Families draw through `Game.view()`, plain JSON data (`grid`, `track`, `zones`; zones hold short strings or `CardFace`s, and `slots` zones show `null` as an empty slot; add kinds in `src/core/game.ts` and a drawing in `src/app/ui/BoardView.tsx`); without it the text `render()` is shown. Views without a `viewer` show every hand (replays are omniscient). Drama events come from `dramaEvents` in `calibration.ts`, the same definitions the metrics use. Live reporting (`onPly`, `src/node/live.ts`) only observes, and a test checks records are identical with it on and off. `--watch 0` on sweep/app turns it off.
- **All randomness is seeded.** Never `Math.random` (enforced). Use `makeRng`/`deriveSeed`. The runner gives the game's chance (stream 0) and each seat's agent (stream i+1) separate streams, so one agent's behaviour never shifts another's dice or deals.
- **Agent budgets are iterations/depth, never wall-clock time**, so results reproduce on any machine.
- **States are immutable.** `applyMove` returns a new state. Lazily cached fields on a state (e.g. `_legal`) are fine.
- **Rulesets are JSON-serializable data.** Game-specific code lives only in `src/games/<family>/`. Agents, metrics and sweeps talk only to the `Game` interface in `src/core/game.ts`, and build games from `{family, rules}` through `src/games/registry.ts`.
- **One Zod schema per family is the source of truth** for ruleset types, validation, defaults, ranges and descriptions (`src/games/<family>/rules.ts`). New knobs go there, with `.describe()` and a range.
- **Randomness in games is explicit chance nodes** (`actor(s) === "chance"`, outcomes = `legalMoves`, probabilities = `chanceWeights`). `initialState()` is deterministic; never draw random numbers inside `applyMove`.
- **Hidden information goes through `observe`/`determinize`.** The runner hands agents observations, never the true state (except `omni:` agents). An observation must not depend on unseen cards (tricks test "no leak").
- **`duel` is data-driven.** Cards, decks and seats live in the ruleset (`src/games/duel/rules.ts`); a new card mechanic is a schema value plus a case in `duel.ts` `applyEffect`/selectors, never card-specific code. Everything automatic (draws, triggers, attacks, turn steps) goes through the state's step queue; random choices are chance steps at its head. Bots assume open decklists (observations merge the opponent's hand and deck). Use ISMCTS for this family (turns are many plies, warning 12).
- **N players.** Records carry `teams` when the game has them. Calibration and the drama metrics need two sides (2 players or 2 teams; `twoSided` in `calibration.ts`); `firstPlayerShare` is two-sided only, `firstSeatResult` works for any N. Sweep seats come from `seatShape` in the driver: self-play fills every seat; skill games rotate the strong agent (or team) through every seat on one seed (duplicate deals); ladder pairs alternate seats.
- **Luck.** The runner records `luck` per chance ply (evaluated value after the outcome minus the expectation over outcomes, `chanceLuck`); chance nodes with more than 400 outcomes are skipped.
- **ESM + strict TypeScript.** Import specifiers end in `.js` (resolved to `.ts` by tsx/vitest). No build step.

## Validating changes

- Touching chesslike move generation → the perft test must still give 20 / 400 / 8902 / 197281.
- Touching the app → `npm run typecheck`, `npm test` (`test/app.test.ts`: play logic, click-to-move and no-leak conformance; `test/server.test.ts`: the API on a temp folder, incl. a real sweep run and stop), then look at the page in a browser.
- Refactoring engine, agents or metrics → re-run the experiments and compare with `baselines/m1b/` (`--agent ab2` / `ab3`; `baselines/m0/` still works for ab2). Exact numbers will differ if the random-number consumption changes; metrics should agree within confidence intervals.
- Only **confirmed** findings (re-tested on fresh seeds by the sweep, Holm-corrected) with **evidence grade C or better** may be reported as findings (`src/analysis/evidence.ts`, docs/measurement-strategy.md). Grade D (one strength, confirmed only at some strengths, or strengths not shown to agree on a game value) is a hypothesis, like a "watch" or an unconfirmed flag. Sweeps test many variants, so false flags are expected (see research.md pitfalls). Running with `--no-confirm 1` is for quick looks only.
- Metrics measure *rules + agents*. Before attributing an effect to a rule, check whether the bots could cause it (search depth, evaluation, horizon): measure at two or more strengths (`selfPlay.agents: ["ab2", "ab3"]`) and report the finding's scope ("all strengths" vs "only ab2") and grade. The report's convergence table ("Do A and B agree?") shows which game values still move with strength. Several mini6 effects reverse between depth 2 and 3. Prefer computing or solving a number (docs/measurement-strategy.md) over simulating it.
- Drama metrics (lead changes, comebacks, mop-up) use calibrated win probability, fitted per variant and strength. A calibration whose Brier score is barely below the constant baseline means the signal is uninformative there; don't trust the drama numbers for that condition.

## Content rule

Test rulesets use generic, original mechanics. Don't recreate commercial games (names, characters, card text, art, distinctive layouts), even renamed.

## Housekeeping

- `results/` is gitignored scratch output; `baselines/` is committed reference output.
- When a milestone or plan item is finished or changed, update plan.md (status + decisions) in the same piece of work.
