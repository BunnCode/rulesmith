# Ruleset Explorer

A tool for **exploring the design space of board-game rulesets**: define rules as data, let AI agents play thousands of games, and compare variants on balance, decisiveness, depth and drama. The goal is to help *design* a board game's gameplay. This repo is not a game itself.

The first ruleset family is **chess-like games**. Board, setup, win conditions and pieces are all configurable, and pieces are written in Betza notation. The core engine only knows a generic `Game` interface, so other families can be added.

## Quick start

```sh
npm install
npm test                                     # rules (incl. chess perft), agents, metrics, architecture guards
npm run sim   -- --rules mini6 --a ab2 --b ab2 --games 40
npm run sim   -- --rules chess --a ab2 --b ab1 --games 10 --show 1
npm run sweep                                # list experiments
npm run sweep -- --exp mini6-rules           # run one (uses all CPU cores)
npm run pieces -- --rules mini6 --betza "NN,FD,C" --size 6
```

Agents: `random`, `greedy` (1-ply), `abN` (alpha-beta depth N), `mctsN` / `mctsNrD` (MCTS with N iterations and a D-ply random rollout; `r0` scores leaves with the evaluator, which is much faster and stronger for chess-likes). For tactical chess-likes, alpha-beta is the strongest option.

Sweep output goes to `results/<experiment>-<timestamp>`:
- `.json`: summary per variant, plus the exact rules and provenance (git commit, Node version);
- `.csv`: the summary table;
- `.records.jsonl`: every game, with moves and eval trace, for replays and new metrics later.

The console table shows automatic red flags (`SEAT-BIAS`, `DRAWISH`, `LOW-SKILL-GRADIENT`, `LONG-MOP-UP`, `SHORT`, `CRAMPED`). A flag from one sweep is a hypothesis: confirm it on fresh seeds (`--seed`) before trusting it.

## Layout

```
src/core/          Game interface, seeded RNG             (ruleset-agnostic)
src/agents/        random, greedy, alpha-beta, MCTS      (ruleset-agnostic)
src/sim/           runner, metrics, diagnostics, experiment expansion   (browser-safe)
src/node/          worker-thread pool for parallel sweeps               (Node only)
src/games/chesslike/
  betza.ts         Betza piece-notation parser
  rules.ts         ChesslikeRules data type + presets (chess, mini6)
  chesslike.ts     engine driven entirely by a ChesslikeRules object
src/experiments/   design questions written as base ruleset + axes of variation
src/cli/           sim, sweep, pieces                                   (Node only)
test/              vitest suites, incl. chess perft and architecture guards
baselines/m0/      reference sweep results for checking refactors
scripts/           one-off analyses behind documented findings (re-runnable)
docs/research.md   prior work, metric rationale, pitfalls, mechanics library seed
docs/game-types.md game types to cover and what each needs from the engine
plan.md            roadmap, decisions, warnings, open questions
CLAUDE.md          working rules for AI-assisted development
```

## Adding things

- **A rule variant to test**: add an axis or an experiment in [src/experiments/index.ts](src/experiments/index.ts).
- **A new piece**: give it a Betza string (`"NN"`, `"mfWcfF"`, `"FD"` …). Check it with `npm run pieces`.
- **A new ruleset family**: implement `Game<S, M>` from [src/core/game.ts](src/core/game.ts). Agents and metrics work unchanged. The sweep worker currently builds `Chesslike` games and needs a small registry to dispatch on family.

## Caveats

Metrics measure *rules + agents*. Weak or mis-calibrated bots can invent or hide effects. See the pitfalls section of [docs/research.md](docs/research.md).
