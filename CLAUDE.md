# CLAUDE.md

This repo is a **tool for exploring game-ruleset design space** (chess-likes, card games, board games): rules as data → AI self-play at scale → balance/depth/drama metrics → design insight. It is *not* a game. Read [plan.md](plan.md) first: it has the roadmap, decisions, warnings and open questions. Background: [docs/research.md](docs/research.md) and [docs/game-types.md](docs/game-types.md).

## Commands

```sh
npm test                 # vitest: rules (incl. chess perft), agents, metrics, architecture guards (~1s)
npm run typecheck        # tsc --noEmit
npm run sim   -- --rules mini6 --a ab2 --b ab2 --games 40 [--show 1]
npm run sim   -- --family chesslike --rules my-variant.json
npm run sweep -- --exp mini6-rules          # experiments/mini6-rules.json; parallel; writes results/<exp>-<time>.{json,csv,records.jsonl}
npm run compare -- --run results/<file>.json --base baselines/m0/mini6-rules.json   # per-variant z-tests, Holm-corrected
npm run schemas                             # regenerate schemas/*.json after changing a Zod schema (a test checks they're current)
npm run pieces -- --rules mini6 --betza "NN,FD"
```

Agent specs: `random`, `greedy`, `abN` (alpha-beta depth N, expectimax at chance nodes), `mctsN` / `mctsNrD` (N iterations, D-ply random rollout; `r0` = score leaves with the evaluator), `omni:<spec>` (sees hidden information; strength upper bound).

Experiments are JSON in `experiments/` (schema: `schemas/experiment.schema.json`). Axis values apply `set` (JSON merge patch) or a named family `transform`; every variant is validated against the family's Zod schema.

## Architecture rules (enforced by tests where possible)

- **Engine code is browser-safe.** Only `src/node/` (worker pool) and `src/cli/` may use Node APIs. `src/core`, `src/agents`, `src/sim`, `src/games`, `src/experiments` must run in a browser (test/architecture.test.ts).
- **All randomness is seeded.** Never `Math.random` (enforced). Use `makeRng`/`deriveSeed`. The runner gives the game's chance (stream 0) and each seat's agent (stream i+1) separate streams, so one agent's behaviour never shifts another's dice or deals.
- **Agent budgets are iterations/depth, never wall-clock time**, so results reproduce on any machine.
- **States are immutable.** `applyMove` returns a new state. Lazily cached fields on a state (e.g. `_legal`) are fine.
- **Rulesets are JSON-serializable data.** Game-specific code lives only in `src/games/<family>/`. Agents, metrics and sweeps talk only to the `Game` interface in `src/core/game.ts`, and build games from `{family, rules}` through `src/games/registry.ts`.
- **One Zod schema per family is the source of truth** for ruleset types, validation, defaults, ranges and descriptions (`src/games/<family>/rules.ts`). New knobs go there, with `.describe()` and a range.
- **Randomness in games is explicit chance nodes** (`actor(s) === "chance"`, outcomes = `legalMoves`, probabilities = `chanceWeights`). `initialState()` is deterministic; never draw random numbers inside `applyMove`.
- **Hidden information goes through `observe`/`determinize`.** The runner hands agents observations, never the true state (except `omni:` agents).
- **ESM + strict TypeScript.** Import specifiers end in `.js` (resolved to `.ts` by tsx/vitest). No build step.

## Validating changes

- Touching chesslike move generation → the perft test must still give 20 / 400 / 8902 / 197281.
- Refactoring engine, agents or metrics → re-run the experiments and compare with `baselines/m0/`. Exact numbers will differ if the random-number consumption changes; metrics should agree within confidence intervals.
- A flag (`SEAT-BIAS`, `DRAWISH`, …) from one sweep is a hypothesis. Confirm it on fresh seeds (`--seed`) with more games before reporting it as a finding. Sweeps test many variants, so false flags are expected (see research.md pitfalls).
- Metrics measure *rules + agents*. Before attributing an effect to a rule, check whether the bots could cause it (search depth, evaluation, horizon): re-measure at a second strength (e.g. ab2 *and* ab3). The review found a rule effect that vanished at depth 3.

## Content rule

Test rulesets use generic, original mechanics. Don't recreate commercial games (names, characters, card text, art, distinctive layouts), even renamed.

## Housekeeping

- `results/` is gitignored scratch output; `baselines/` is committed reference output.
- When a milestone or plan item is finished or changed, update plan.md (status + decisions) in the same piece of work.
