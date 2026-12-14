# Plan: Ruleset Explorer

## Goal

A tool for **exploring the design space of game rulesets**: chess-likes, card games (including TCGs), modern board games and similar. Express a ruleset as data, vary it, let AI agents play it at scale, and show where it is balanced, decisive, deep and dramatic. The output is *design insight* that feeds a human-designed browser board game.

**Non-goals.** Building the final game itself. Recreating existing commercial games: test rulesets use generic mechanics. Replacing human playtesting: the tool narrows the search, and people judge fun.

## Where we are

**M0 (done 2026-12-13).**
- Generic `Game` interface (2-player, perfect information). Agents: random, greedy, alpha-beta, MCTS.
- Seeded runner and metrics:
  - first-player share with Wilson CIs
  - draws, length, branching
  - lead changes, comebacks, mop-up
  - strong-vs-weak skill score
- Red-flag diagnostics.
- `chesslike` family driven by a JSON ruleset, with pieces in Betza notation.
- Experiments (base ruleset × axes) swept on all cores.

**Review pass (2026-12-13).** Fixed and added:
- **Search fix:** alpha-beta perspective bug for games whose terminal states keep the mover as current player (latent in chess; would have broken M1 families). Regression test uses a tiny Nim game.
- **Separate RNG streams** for game chance and each seat (`deriveSeed`), so one agent's behaviour can't shift another's dice or deals.
- **Keep everything:** sweeps save **raw game records** (`*.records.jsonl` with moves and eval traces) and **provenance** (git commit, dirty flag, Node version).
- **New tests:** chess **perft** to depth 4 (verifies move generation and check rules); **architecture guards** (engine code can't import Node APIs or use `Math.random`); Node-only code moved to `src/node/`.
- **MCTS rollout depth** is now a spec option (`mcts200r0`).
- `CLAUDE.md` (working rules), `baselines/m0/` (reference results for refactors), and `scripts/review-2026-12/` (the checks behind the findings below).

**What the review taught us** (details in [docs/research.md](docs/research.md) §3):
1. **Single-sweep seat-bias flags are mostly noise.** None of the three flags so far held up in 1,000-game confirmation runs:
   - nightrider: 59% shrank to 53%;
   - pawn double-step: 58% became 46%, the opposite direction;
   - WD: 42% became 51%.

   Large effects on draws and length did replicate.
2. **Search depth confounds rule comparisons.** "Capture-the-king is drawish" (41% vs 13% at depth 2) disappeared at depth 3 (25% vs 27%). Also, draws under checkmate rules doubled from depth 2 to depth 3. Metrics change with skill, so they must be reported against skill.
3. **MCTS is weak in tactical chess-likes** (~15% vs depth-2 alpha-beta). Use alpha-beta there, and MCTS/ISMCTS for chance and hidden-info games.

**M1a (done 2026-12-13).** Core v2 and declarative rules:
- **Game v2** (`src/core/game.ts`): `actor()` (player / `"chance"` / null), explicit chance nodes with `chanceWeights`, `Outcome.scores` + `results()` (normalised, team-aware), `observe`/`determinize`, per-player `evaluate` in 0..1, `features`, `moveHints`.
- **Agent API v2**: `createPlayer(game, seat, rng)` → `decide(view)` → `{ move, value }`. Alpha-beta does expectimax at chance nodes and orders moves by `moveHints`; MCTS samples chance nodes by weight; search agents determinize hidden-info views; `omni:<spec>` sees everything.
- **Records** now hold `scores`, `results`, `actors` (-1 = chance), `evalTrace` as per-player vectors, and `searchTrace` (each decision's own search value, the better drama signal for M1b).
- **Zod 4 schema** for chesslike rulesets (validation with paths, defaults, ranges, descriptions); `npm run schemas` exports JSON Schema to `schemas/`.
- **Declarative experiments**: JSON in `experiments/` with `set` (merge-patch) and named `transform` ops; the experiment as written is saved with results.
- **Family registry** (`src/games/registry.ts`): workers and CLIs build any game from `{family, rules}`.
- **Port check**: `npm run compare` against `baselines/m0/`: 0 of 48 proportion tests differ (Holm). Two agent bugs found by the new chance tests and fixed: alpha-beta scored chance nodes at the horizon with the static eval instead of expanding them, and its ±10 "proven result" scale made values averaged over chance meaningless (now everything is in [-1, 1], with heuristics shrunk to ±0.91 so proven results still dominate).

Consequence for the roadmap: measurement quality (M1b) is not polish. Without confirmation runs and the agent ladder, the tool produces confident-looking wrong answers.

## Architecture direction

```
┌──────────────────────────────────────────────────────────────┐
│ Browser app: ruleset editor · play/hot-seat vs bots ·        │
│ replay viewer · sweep dashboard · human ratings · mechanics  │
├──────────────────────────────────────────────────────────────┤
│ Exploration: declarative experiments · sampling ·            │
│ sensitivity · target search · MAP-Elites · LLM-proposed      │
│ variants · meta-game analysis (decks/factions)               │
├──────────────────────────────────────────────────────────────┤
│ Analysis: metrics from records · win-prob calibration ·      │
│ paired stats + confirmation runs · agent ladder / Elo ·      │
│ design brief (target bands) → flags & objectives             │
├──────────────────────────────────────────────────────────────┤
│ Simulation: runner · seeded streams · records + provenance · │
│ job pool (Node worker_threads for CLI, Web Workers in app)   │
├──────────────────────────────────────────────────────────────┤
│ Agents: alpha-beta · MCTS · ISMCTS · personas · omniscient   │
├──────────────────────────────────────────────────────────────┤
│ Game families (engine + config schema): chesslike · lines ·  │
│ race · tricks · duel · workers · regions …                   │
│ Shared components: boards (grid/hex/graph) · decks & zones · │
│ dice · resources · scoring                                   │
├──────────────────────────────────────────────────────────────┤
│ Core: Game v2 (N players, chance nodes, observations,        │
│ compound turns, hints/features) · RNG · family registry      │
└──────────────────────────────────────────────────────────────┘
```

Principles (the enforceable ones are in [CLAUDE.md](CLAUDE.md)):
- **Pure TypeScript engine with no Node dependencies**, so the same code runs in the CLI and the browser.
- **Family engines + schema-described JSON configs, not one universal rule language.** A universal game description language (Ludii's approach) is a multi-year effort. Shared components give most of the reuse.
- **Everything reproducible** from (ruleset JSON, experiment JSON, agent specs, seed, code commit).
- **Simulate once, analyse many times.** Metrics are computed from saved records, so new metrics apply to old runs.

## Roadmap

The order is chosen so the cheap "shape" changes happen while only one family exists, and so results become trustworthy before we multiply game families.

### M1a: Core v2 and declarative rules (shape changes while there's one family) (done)

Implemented as sketched below, with these differences: `Game` keeps a `name` for display; `outcome()` returns raw `scores` and `results()` normalises them (rank-based, team-aware); experiment axis values may write a single op inline (`set` or `transform`/`args`) or a list (`ops`). Not done yet: transposition tables / tree reuse (the API allows them), ISMCTS (M1c).

1. **Game v2 interface.** Sketch:
   ```ts
   interface Game<S, M, Obs = S> {
     readonly family: string;
     readonly numPlayers: number;
     readonly teams?: PlayerId[][];
     initialState(): S;                         // deterministic; random setup = chance moves
     actor(s: S): PlayerId | "chance" | null;   // null = terminal
     legalMoves(s: S): M[];                     // for "chance": the possible outcomes
     chanceWeights?(s: S): number[];            // aligned with legalMoves at chance nodes
     applyMove(s: S, m: M): S;                  // pure
     outcome(s: S): { scores: number[]; reason: string } | null;  // e.g. win 1 / draw .5 / loss 0, or points
     observe?(s: S, p: PlayerId): Obs;          // hidden info: what p can see
     determinize?(obs: Obs, p: PlayerId, rng: Rng): S;  // sample a full state consistent with obs
     evaluate?(s: S): number[];                 // per-player value estimate, 0..1
     features?(s: S, p: PlayerId): number[];    // for learned evaluators / piece values
     moveHints?(s: S, m: M): { noisy?: boolean; priority?: number }; // ordering & quiescence
     moveToString(s: S, m: M): string;
   }
   ```
   Recommended: **explicit chance nodes** rather than an `rng` inside `applyMove`. They give expectimax and chance-aware MCTS, duplicate replays (same deal, seats swapped), **luck analysis** (value after a roll minus the expected value over all rolls, as GNU Backgammon does), and visible dice/deal events in the UI. Simultaneous moves = sequential commits that `observe` hides until reveal.
2. **Agent API v2:** `createPlayer(game, seat, rng)` returns a player with per-game memory (tree reuse, beliefs). It receives observations (not states) in hidden-info games. Each decision returns `{ move, value? }`. Recording the agent's own search value gives a far better "eval trace" than a static evaluation, for any game. Add an **omniscient** agent (sees everything) as a strength upper bound.
3. **Config schemas ("knobs").** One schema per family is the single source of truth for validation, editor forms (M2), sampling ranges (M4), LLM-proposed variants (M4) and docs. Each knob has a type, default, range and description. Recommended: Zod 4, which can export JSON Schema.
4. **Declarative experiments.** Experiments become JSON: axes made of `set` patches (`{"checkRule": false}`) or named transforms with arguments (`{"transform": "replacePiece", "args": {"symbol": "N", "betza": "NN"}}`). They are saved with results, editable in the UI and generatable by search. Today's axes are code closures, so they can't be saved or generated.
5. **Family registry**, so workers and the UI build any family from `{family, rules}` JSON.
6. **Port `chesslike` to v2.** Perft must still pass, and metrics must agree with `baselines/m0/` within CIs.

### M1b: Measurement quality (make results trustworthy)

1. **Win-probability calibration.** Fit outcome ~ evaluation (logistic) per variant from its own self-play. Then express drama metrics in probability space: a lead change is a crossing of 50%, a comeback is the winner dropping below 25%, and "decided" is staying above 90% thereafter. Thresholds then mean the same thing in every family.
2. **Paired statistics vs a baseline variant.** Report the difference and its CI per metric, use Holm correction across variants, and run **automatic confirmation runs** (fresh seeds, more games) for anything flagged. Only confirmed flags count as findings.
3. **Adaptive sample sizes.** Keep playing until the key CI is narrower than a target, or a game cap is reached.
4. **Agent ladder + Elo (Bradley–Terry).** Play a round-robin of rungs (random → greedy → ab1 → ab2 → ab3 …). That gives **skill-chain depth** (how many rungs the rules can tell apart; Lantz et al. 2017) instead of one strong/weak pair. It also reports bot strength next to results, and checks the ladder is monotonic.
5. **Metrics as a function of skill.** Self-play the key metrics (seat share, draws, length, drama) at two or more rungs and show the trend. The review found draws doubling from depth 2 to 3, and a rule effect that vanished at depth 3. A finding that holds at one depth only is labelled as such.
6. **Design brief.** Target bands for metrics (e.g. first-player share 0.45–0.55, draws < 15%, median length 40–90). The same object drives red flags, search objectives (M4) and dashboard colours, replacing hard-coded thresholds.
7. **`npm run analyze`** (recompute metrics and flags from `records.jsonl`) and **`npm run bench`** (games/sec per family × agent, to catch performance regressions).

### M1c: Probe families (prove the core is general)

- `lines`: placement, k-in-a-row, pie/swap rule (perfect info, different move model). Add an exact solver for tiny boards as **ground truth** for seat bias.
- `race`: dice race with hitting. Chance nodes and luck analysis.
- `tricks`: trick-taking with deck parameters and teams. Hidden info, N players, **duplicate deals**.
- Agents: ISMCTS (Cowling, Powley & Whitehouse 2012); MCTS with chance nodes; default rollout depth chosen per game (`r0` when a good evaluator exists).
- N-player metrics: per-seat advantage, runaway leader (does an early lead predict the win?), decision density (share of turns with a meaningful choice), kingmaking.

*Done when* all four families run through the same `sweep`, ISMCTS plays `tricks` without seeing hidden cards, and `lines` bot-measured seat bias matches the exact solution on small boards.

### M2: Browser app (first usable UI)

- Vite + TS app sharing the engine; sweeps run in Web Workers.
- Generic renderers: grid/hex boards, card zones, tracks.
- Play a ruleset: hot-seat or vs any agent, with undo.
- Replay viewer: any recorded game, with the win-probability graph; jump to "decisive moment" and "biggest swing".
- Sweep dashboard: metric vs axis charts, heatmaps for two axes, baseline deltas, confirmed vs unconfirmed flags, run comparison.
- Ruleset editor generated from the family schema, with a live move preview for Betza pieces.
- **Human telemetry.** Human games are saved in the same record format, with a 10-second rating after each game (fun, tension, agency). Over time this shows which metrics actually track what *you* enjoy.
- Local storage (IndexedDB) with JSON export/import.

*Done when* you can edit a variant, play it against a bot, sweep it, and inspect a flagged game, all without touching code.

### M3: Card game / TCG family (`duel`)

- Cards as data: cost, type, stats, keywords, and effects from a small **composable effect vocabulary** (damage, draw, gain resource, summon, buff, conditionals). Data only, no arbitrary code.
- Zones (deck, hand, board, discard); resource ramp; combat; mulligan and first-player compensation as knobs.
- Deck lists and archetypes, plus a curve-aware deck generator.
- Meta tools:
  - matchup matrix across decks;
  - Nash equilibrium of the matrix, giving meta diversity;
  - card impact (win rate when drawn/played; restricted-play "ban this card" test);
  - evolutionary deck search;
  - "rebalance search" (smallest stat changes that bring matchups toward 50%, as in the Hearthstone meta-evolution work).

### M4: Exploration upgrades

- Random / Latin-hypercube sampling over schema ranges; sensitivity analysis (which knobs move which metrics).
- Target search against the design brief.
- MAP-Elites: keep the best variant per cell of a feature grid (e.g. length × lead changes) to find *diverse* good designs.
- **LLM-proposed variants** (GAVEL-style, Todd et al. 2024). An LLM proposes rule mutations as JSON patches. The schema validates them, conformance tests reject broken ones, sweeps score them, and MAP-Elites keeps a diverse archive. Cheap to prototype once M1a's schemas exist.
- Experiment history and run comparison; resumable sweeps (append records as they finish).

### M5: Board-game families

- `workers` (worker placement / engine building): resources, converters, action slots, end triggers, point scoring.
- `regions` (area control on a graph map): units, majority scoring, dice or deterministic combat.
- Persona agents (rusher, hoarder, builder) to test whether several strategies are viable. Kingmaking and catch-up metrics.

### M6: Mechanics library as a living knowledge base

A browsable catalogue of mechanics, each linked to the schema knobs that implement it and to **experiments that measured its effect** (confirmed findings only).

### Ongoing: chesslike depth

- **Evaluation:** add a mobility term. The current material + pawn-advance evaluation makes bots open with pawn storms. Measure the gain with the ladder.
- **Search:** captures-first ordering and quiescence via `moveHints` (fixes horizon blunders, speeds up depth 3+); iterative deepening + transposition table later.
- **Rules:** castling / en passant / repetition as options; insufficient-material draws (saves compute); drops; hex and irregular boards.
- **Betza:** lame leapers (`n`, e.g. a blockable knight), hoppers (`p`, cannon-style).
- **Values and metrics:** learned per-variant piece values (regression on `features`); opening-diversity metric; restricted-play balance.
- Optional Fairy-Stockfish reference agent (see licensing warning).

## Validation strategy (how we know the tool tells the truth)

1. **Rules correctness:** unit tests, chess perft, and per-family conformance tests (random playouts never crash, invariants hold, e.g. cards are conserved).
2. **Known answers:** exactly solved tiny games (Nim, small k-in-a-row) must agree with bot-measured results.
3. **Statistical regression:** after refactors, experiments must agree with `baselines/` within CIs.
4. **Agent sanity:** the ladder must be monotonic. Key findings must hold under a second, different agent.
5. **Confirmation runs** for every flag before it's called a finding.
6. **Humans:** compare bot metrics with human-game metrics and ratings (M2 telemetry).

## Decisions

| Decision | Status | Choice / recommendation |
|---|---|---|
| Language | made | TypeScript everywhere |
| Rule representation | made | Family engines + JSON configs + shared components |
| Randomness | made | Seeded streams per purpose (`deriveSeed`); no `Math.random` |
| Piece notation | made | Betza subset |
| Agent budgets | made | Iterations/depth, never wall-clock |
| Chance representation | made (M1a) | Explicit chance nodes (`actor === "chance"`, `chanceWeights`) |
| Config schema library | made (M1a) | Zod 4 (`z.toJSONSchema` → `schemas/`) |
| `evaluate` signature | made (M1a) | Per-player vector in 0..1 (expected result) |
| Experiment format | made (M1a) | JSON files in `experiments/`; ops = JSON merge patch or named family transform |
| UI framework | decide in M2 | Vite + TS; framework choice open |

## Warnings

1. **Bot quality caps every result.** Hidden information and huge action spaces (TCGs, euros) make generic bots much weaker. Cross-check with two agents, report agent strength (ladder/Elo), and keep humans in the loop.
2. **Bots can create or hide rule effects.** Fixed-depth search is not equally strong under different rules. Capture-the-king needs an extra ply to see a forced win: 41% vs 13% draws at depth 2, but 25% vs 27% at depth 3. Stalemate almost never occurs at depth 2. Compare rules at two or more strengths before attributing an effect.
3. **Multiple comparisons.** Sweeps test many variants; some will look significant by chance. Confirmation runs are mandatory (M1b).
4. **"Fun" isn't directly measurable.** Metrics are proxies. Human telemetry (M2) is how we learn which ones track enjoyment.
5. **Generality has a cost.** Generalize the core early (M1a, cheap now), then add families one at a time, driven by your design needs. Avoid building a framework that never explores anything.
6. **Some game types simulate poorly**: negotiation/trading, social deduction, real-time/dexterity, legacy. Proposed out of scope ([docs/game-types.md](docs/game-types.md)).
7. **Compute grows fast.** Grids multiply (5 axes × 4 values = 1,024 variants). Smarter search (M4) and adaptive sampling (M1b) matter more than raw speed.
8. **Licensing.** Fairy-Stockfish is GPL. Fine as a separate local process; bundling its WASM build into a distributed app carries GPL obligations. Probe games stay generic.
9. **LLM-proposed rules can be plausible but broken.** LLMs must only emit schema-validated data (never code), and every proposal passes conformance tests before it is simulated.
10. **N-player balance isn't just win rate.** Bots don't model alliances or table politics. Kingmaking metrics flag the *possibility* only.

## Open questions (answers change the order of work)

1. **Which family matters most after chess-likes?** TCG-style card games (M3) or euro/area-control board games (M5)? Currently M3 first.
2. **What is the target game's likely shape?** Still a modified chess-like, or open? If chess-like, the "chesslike depth" track and M2 move up.
3. **Who authors rulesets?** If a non-programmer designer, the schema-driven editor (M2) and a safe effect vocabulary are essential early.
4. **Final game's play mode** (hot-seat, online, solo vs AI)? It affects which metrics matter (e.g. bot difficulty curves for solo).
5. **Compute budget:** local only (24 cores), or are cloud CPU runs acceptable for large sweeps?
6. **Results sharing:** local files only, or shareable with collaborators/playtesters?
7. **LLM-in-the-loop (M4):** should the tool call an LLM API to propose variants (costs money per run), or keep LLM use to interactive sessions like this one?

## Sources (beyond docs/research.md and docs/game-types.md)

- [Lantz et al., Depth in Strategic Games (2017)](https://researchr.org/publication/LantzIJNT17); [Stephenson et al., Game Complexity vs Strategic Depth (2019)](https://www.um.edu.mt/library/oar/bitstream/123456789/82108/1/Game_Complexity_vs_Strategic_Depth_2019.pdf)
- [GAVEL: Generating Games via Evolution and Language Models (NeurIPS 2024)](https://arxiv.org/abs/2407.09388)
- [GNU Backgammon luck analysis](https://www.gnu.org/software/gnubg/manual/html_node/Luck-analysis.html)
- [Ludii metrics talk](https://ludii.games/TalksWorkshop/Metrics.pdf); [Evolutionary Tabletop Game Design: Risk case study (drama and lead-change definitions)](https://arxiv.org/pdf/2310.20008)
