# Plan: Ruleset Explorer

## Goal

A tool for **exploring the design space of game rulesets**: chess-likes, card games (including TCGs), modern board games and similar. Express a ruleset as data, vary it, let AI agents play it at scale, and show where it is balanced, decisive, deep and dramatic. The output is *design insight* that feeds a human-designed browser board game.

**Who designs** (the user, 2026-12-22). End users design *their own* game in the tool, through settings and files a person can edit, without needing an AI to write code for them.

**Non-goals.** Building the final game itself. Recreating existing commercial games: test rulesets use generic mechanics, except real cards kept as local reference data to check the tool (the user's decision, 2026-12-22; see M3r). Replacing human playtesting: the tool narrows the search, and people judge fun.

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

**M1b (done 2026-12-13).** Measurement quality. New browser-safe `src/analysis/` and a sweep driver:
- **Win-probability calibration** (`calibration.ts`): logistic fit of outcome on the agent's own search value, per variant and strength. Lead changes, comebacks and mop-up are now measured on calibrated probability (crossing 50% with a 60/40 hysteresis band; winner below 25%; winner above 90% for the rest of the game).
- **Metric registry** (`metrics.ts`): every metric is a list of per-game values, so each gets a CI, a brief check, a baseline test and confirmation from the same generic code.
- **Design brief** (`brief.ts`, `briefs/`): target bands per metric replace the hard-coded red flags. The built-in `default` reproduces the M0 thresholds plus a 45–55% seat band; `briefs/example.json` is a designer-style brief. A band violation is a `flag` only if a one-sided test against the band edge survives Holm correction across the sweep; otherwise it is `watch`.
- **Baseline comparisons**: every variant against the baseline variant at the same strength, with two-sample tests, Holm-corrected.
- **Automatic confirmation runs** (`src/experiments/driver.ts`): every flag and significant difference is re-played on fresh seeds (baseline too) and re-tested, Holm again. Only confirmed results are findings.
- **Adaptive sample sizes**: `selfPlay.adaptive` adds batches until the chosen metric's CI half-width is small enough or `maxGames` is reached.
- **Several strengths per sweep** (`selfPlay.agents`): all metrics are reported per strength. Each finding says where it holds ("all strengths", "only ab3").
- **Agent ladder** (`ladder.ts`, `npm run ladder`, experiment `ladder`): round robin, Bradley–Terry Elo with bootstrap CIs, monotonicity check, skill-chain depth.
- **`npm run analyze`** recomputes the whole report from `records.jsonl` (new metrics, another brief or alpha) without playing. **`npm run bench`** gives games/s per family × agent.
- Port check: `compare` against `baselines/m0` at ab2 gives 0 of 24 proportion tests differing. New reference results are in `baselines/m1b/`.

**Live dashboard (2026-12-13, an early slice of M2's sweep dashboard).** `npm run dashboard` serves http://localhost:5178:
- **How it works.** Sweeps append each game to `records.jsonl` as it finishes and keep the run's `.json` header current (status, stages). The server tails both, re-runs `analyzeSweep` (made ~30× faster for this: 0.3 s for 10k games) and streams snapshots over Server-Sent Events.
- **What the page shows.** Progress and games/s; variants × strengths with CIs and flags; a forest plot of any metric with the brief band and baseline; for one selected variant, CI convergence, calibration reliability, length distribution and ladder; findings with confirmation status; a live game feed.
- **Implementation.** Plain JS and SVG, no dependencies; M2 replaces the page, not the server protocol. Its first catch was the ab3 no-progress shuffling below.

**What M1b's first runs showed** (details in [docs/research.md](docs/research.md) §3, pitfall 9):
1. **Rule effects reverse with search depth, and confirmation makes this visible.**
   - Capture-the-king: at ab2, draws rise from 18% to 46% and games are much longer (130 vs 75 plies). At ab3, draws are unchanged (32% vs 32%) and games are *shorter* (66 vs 81).
   - Pawn double-step: no effect at ab2. At ab3 it cuts draws from 32% to 6–7%. Confirmed on 400 fresh games: 7% vs 26%.
     Caveat: 20% of baseline ab3 games are no-progress draws at exactly ply 60 (no capture or pawn move all game). The dashboard showed this. So this may be a bot effect more than a rule effect; re-test with a mobility term in the evaluation before using it.
2. **Ladders don't separate these variants.** Every mini6 variant has skill-chain depth 4/4 (random < ab1 < ab2 < ab3), with ab3 scoring 88–95% against ab2. Rungs that never lose get only lower-bound ratings.
3. **The old drama thresholds were miscalibrated.** On raw evaluation, mop-up was about 25%. On calibrated probability it is about 10%: the old "decided" threshold fired too early.
4. **Knight swaps (ab2 only, 800 games each, 1,000-game confirmation): 19 of 20 results confirmed.**
   - Piece range drives game length. Short-range replacements lengthen games: mann 89 plies with 22% draws, WD 84, FD 85, vs knight 77. Long-range or fast ones shorten them: nightrider 62, camel 68 with 8% draws.
   - No variant shows a seat bias (nightrider 54.7% [51–58] is the highest).
   - Two M0 draw claims (nightrider fewer, WD more) did not survive.
   - Next step: re-run at ab3 before treating any of this as a rule effect.

**M1c: Watch games (done 2026-12-13).** The dashboard shows the games, not just their statistics:
- **Replay core** (`src/sim/replay.ts`). Saved games are rebuilt by matching recorded move texts. All 24,800 games of the two M1b reference runs replay exactly to their recorded endings (about 2,000 games/s).
- **Board view data.** `Game.view()` returns a JSON `GridView`; chesslike implements it.
- **Server endpoints** `/api/games`, `/api/game` and `/api/live`. The per-game calibration and drama events come from `src/analysis/games.ts` and `dramaEvents`, shared with the metrics.
- **Page.** A board with controls and a move list, plus a win-probability strip with lead changes, the low point and the decided ply marked. Auto-play steps through the newest games, and filters and orderings choose which. "Now playing" shows one board per worker, and clicking one follows it.
- **Off switches.** `--watch 0` on the sweep and on the dashboard, and the page's "Show games" toggle.
- **Cost.** `bench --watch 1` throughput is within run-to-run noise of `--watch 0` (mini6: random 658 vs 667 games/s, ab2 16.1 vs 16.5).

**What watching games showed in its first hour** (hypotheses, not findings: single games):
1. **ab3's no-progress draws look like failed conversions.** Filtering to ab3 self-play, no-progress draws, game #457 (capture/loses/double): the second player is at about 95% by ply 22, then shuffles Qd6-d4 / Re6-e5 until the 60-ply no-progress rule ends the game. This supports the pawn double-step caveat (a bot effect more than a rule effect). Follow-up 4 below would measure it.
2. **Search values alternate by side.** In ab3 self-play, each side's own search value favours itself. Consecutive plies differ by up to ~0.45 in calibrated probability; for example, the first player's moves read about 78% and the second player's about 51–67% for itself. In the games inspected, this stayed inside the 40–60% hysteresis band, so it did not create lead changes there. The calibration has no side-to-move term (M1b note), and it is a likely source of noise in the drama metrics. See follow-up 5.

**M1d: Probe families (done 2026-12-14).** Three new families run through the same sweep, analysis and dashboard as `chesslike`:
- **`lines`** (`src/games/lines/`): k-in-a-row placement. Its knobs are board size, k, gravity, first-turn and later stones per turn, the pie rule, overlines, misère and the full-board result. Presets: `line3`, `line43`, `line4`, `drop54`, `drop65`, `five9`.
- **Exact solver** (`src/agents/solver.ts`): alpha-beta with bounds memoised by `Game.stateKey`, expectimax at chance nodes, and a position limit. It also plays as the `perfect` agent. Known answers check out: 3x3 is a draw, 4x3 with k = 3 is a first-player win, and the pie rule turns it into a second-player win. It agrees with plain minimax under every knob.
- **`race`** (`src/games/race/`): a dice race on a shared track. Its knobs are tokens, dice and faces, split or summed dice, hitting, safe cells, blockades, exact finish, an entry roll and bonus turns. Rolls are chance nodes with multinomial weights.
- **Luck analysis**. The runner records `luck` per chance ply: the evaluated value after the outcome minus the expectation over all outcomes, as in GNU Backgammon. Metric `luckyWinRate` is the share of decisive games won by the luckiest player.
- **`tricks`** (`src/games/tricks/`): trick-taking for 2–6 players. Its knobs are partnerships, deck shape (suits × ranks), hand size (undealt cards stay hidden), trump (none, fixed, or drawn per hand), follow-suit, scoring (tricks, avoid, card points) and hands per game. Deals are one chance ply per card. `observe` hides other hands; `determinize` respects suits a player has shown out of.
- **Agents.** New `ismctsN`: single-observer ISMCTS with availability counts, keyed by move text. Alpha-beta now plays two-team games. It also stops expanding after two consecutive chance plies on a search path; without that cap, a search reaching the next hand's deal hung on 32 nested deal plies.
- **N players.** Records carry `teams`. Calibration and drama use two sides (two players or two teams). `firstPlayerShare` is two-sided only. New metrics: `firstSeatResult` and `lastSeatResult` (0.5 = fair for any N), `decisionDensity`, `earlyLeaderWins` (runaway leader) and `luckyWinRate`. The ladder scores two rungs by the mean result of their seats.
- **Seating.** Self-play fills every seat. Skill games rotate the strong agent (or team) through every seat on one seed, so in games with chance every seating gets the same dice and deals (**duplicate deals**). This also changed chesslike skill seeds: pairs now share a seed.
- **Views.** New `track` and `zones` kinds, drawn by `src/dashboard/games.js` (since M2: `src/app/ui/BoardView.tsx`). The page names seats P1…Pn for 3+ players and picks its columns from the metrics that have data. The CLI report table does the same.
- **Briefs and experiments.** Brief `briefs/card-game.json` (seat results, choice, luck, runaway leader). Experiments: `lines-solved`, `lines-balance`, `race-rules`, `tricks-rules`.
- 88 tests. Typecheck is clean.
- **Port check.** `mini6-rules` self-play reproduces `baselines/m1b/` exactly at ab2 and ab3: 0 of 24 proportion tests differ at each. Reference runs are in `baselines/m1d/`.

**What M1d's first runs showed** (confirmed on fresh seeds unless marked; details in the saved reports):
1. **Ground truth holds** (`lines-solved`). On 4x3 with k = 3, ab2, ab4 and `perfect` all measure a first-player share of 100%, and 0% with the pie rule; 3x3 is 100% draws. These are the solver's values. But ab4 draws 12% of plain 4x3 games (31% with the pie rule), where perfect play never draws. The forced win from ply 2 is deeper than ab4 can see. ab2 "wins" there only because the ab2 defender also errs. So a stronger bot can measure a game as *more* drawish.
2. **Depth parity flips seat bias** (`lines-balance`, drop 6x5 k4). First-player share is 29% at ab2 and 39% at ab4 (watch), but 98% at ab3 in a 40-game `sim`. Even and odd depths disagree about who is favoured. Report lines results at two or more depths of both parities.
3. **Multi-stone turns break depth-limited search.** With 2 stones per turn, ab2 searches only its own two placements and never sees a reply: it ranks *below* ab1 in the ladder and gives the second player 87%. Depth counts plies, not turns (warning 12).
4. **Race: hitting is what makes skill matter** (`race-rules`). Without hitting, ab2 scores 48–52% against random, the luckier player wins 87–91% of games, and the first mover wins 63%. With hitting, ab2 beats random 91% (split dice) or 74% (summed), luck picks the winner only 59–73% of the time, and seats are balanced.
5. **Tricks** (`tricks-rules`, three players, 24 cards). Dropping follow-suit raises decision density from 62% to 83% and ISMCTS's score against random from 70% to 81%. With ISMCTS (not greedy), the first seat scores 61% with no trump and follow-suit. Even with 120 games per pair, the ladder doesn't separate neighbouring rungs: skill-chain depth is 1–2 of 5. The ordering is right end to end (omni:ismcts200 is 91–236 Elo above random), but 6-card hands leave little room for skill. Use bigger hands before reading depth from this family.

**M2: Browser app (done 2026-12-14).** `npm run app` (alias `npm run dashboard`) serves a React app and a JSON API on http://localhost:5178, one Node process with Vite in middleware mode. The user can edit a variant, play it against a bot, sweep it and inspect a flagged game without touching code (the M2 "done when"). Pages:
- **Runs.** The M1b–M1c dashboard, ported, plus:
  - a two-axis **heatmap** of any metric (colour = position relative to the brief band, outline = flag);
  - **"games" links** from every variant row and finding to the matching games in the viewer;
  - **jump buttons** in the viewer for where the game was decided, the winner's low point and the biggest swing (new `biggestSwing` in `dramaEvents`);
  - **Compare runs**: any two runs or baselines, metric by metric, condition by condition, Holm-corrected (`src/analysis/compare.ts`).
- **Rulesets.** A library of presets plus `rulesets/<family>/<name>.json`. The editor is a form generated from the family's Zod schema (`z.toJSONSchema` → `SchemaForm`: descriptions, ranges, defaults, "reset to default"), with a JSON tab and validation with paths as you type. Previews: the start position, random playouts (do games end? are move texts unique?), and for chesslike each piece's reach beside its Betza string. **Quick check**: a one-click sweep with the family's `quickCheck` defaults (two self-play strengths, skill test, brief, confirmation).
- **Play.** Any seat is a person or any agent spec. Bots run in a Web Worker. Click-to-move works through the new optional `Game.moveAnchors`, with the move list as a fallback. Chance comes from one seeded stream per ply, so undo never rerolls. Hidden cards are hidden per viewer (`view(s, last, viewer)`), with a hand-over screen for hot-seat and no chance texts in the log. After a game, a rating (fun / tension / agency 1–5 + note) is saved with the record to `playtests/<family>.jsonl`. The server replays it before accepting it.
- **Experiments.** A builder:
  - axes from schema knobs: pick a knob, list values, get `set` patches; transforms get a form for their arguments;
  - the measurement fields as a generated form; brief and baseline pickers;
  - live validation with `ExperimentSchema` + `expandVariants`, a table of what each variant changes, and the planned game count (`plannedGames`);
  - Save; **Run** forks the `sweep` CLI (one sweep at a time) and opens the run. Stop keeps the games played so far and marks the run `stopped`.
- **Playtests.** Per-ruleset summaries (`src/analysis/playtests.ts`): ratings with CIs, people's score vs the bots, endings. Every game is listed and replayable, with "Play these rules" to play them again.

Server: `src/node/server/` (`app-server.ts` routes, `library.ts` files with validation, `runs-live.ts` the run tailing from the old `src/cli/dashboard.ts`, `sweeps.ts` child sweeps). The old plain-JS page `src/dashboard/` and `src/cli/dashboard.ts` are removed. 105 tests (new: `test/app.test.ts` play logic, click-to-move and no-leak conformance for every preset, knobs, plans, summaries, comparison; `test/server.test.ts` the API on a temp folder, including a real sweep run and stop). Typecheck is clean, and `npm run build:app` bundles.

Deviations from the original M2 bullets (decided with the user, see the M2 section): files on disk through a local server instead of IndexedDB; sweeps run as the Node CLI, not in browser Web Workers; hex boards deferred until a family needs them. `npm run compare` keeps its own three proportion tests: it also reads M0/M1a files and is the documented refactor check. The app's comparison uses `compare.ts`.

**M3a: `duel` engine and play (done 2026-12-14).** A fifth family, `src/games/duel/`, for two-player TCG-style duels. The design and the user's decisions are in the M3 section.
- **Files.** `rules.ts` holds the Zod schema: knobs, cards, flat effects and validation with paths. `cards.ts` holds the generic sample pool (38 cards), 24-card decks (aggro, midrange, control) and the presets. `duel.ts` is the engine. `family.ts` holds the transforms (`resourceSystem`, `mirror`, `swapSeats`) and `quickCheck` (ismcts100 / ismcts400, skill ismcts400 vs greedy).
- **Presets.**
  - `skirmish`: targets combat, any card as a resource;
  - `blockade`: blocks combat, 14 resource cards per deck;
  - `lanes`: 4 lanes, any card as a resource;
  - `colours`: red/blue resource cards, aggro vs control;
  - `steady`: +1 resource per turn, the zero-variance baseline.
- **Engine.**
  - One step queue (draws, mulligans, turn start/end, triggers, strikes, combat). Its head decides the actor.
  - Each draw is one chance ply weighted by copies left. Random targets and random discards are chance plies too.
  - Observations merge the opponent's hand into their deck (open decklists).
  - Branching cut: identical units and hand cards are offered once. Blocks are declared in board order.
  - Safety ends: `maxTurns` gives a draw, and an effect loop past 5,000 steps ends the game as a draw ("effect-loop").
- **App.**
  - `CardFace` cards and `slots` zones in `ZonesView`.
  - `MoveAnchors.targets`, resolved by prefix in `clickOnCard`: a click completes a move, extends the picked path, or starts a new one.
  - Play keeps the picked cards highlighted. The conformance test clicks every anchored move of every preset.
  - Per-viewer move texts were not needed: every duel player move is public. The mulligan is "keep"/"mulligan" for the whole hand.
- **Bots.**
  - Ladder on `skirmish`, 60 games per pair: random < greedy (100%) < ismcts100 (68%) < ismcts400 (70%). Monotonic, skill-chain depth 4/4.
  - Throughput, single thread: random 330–1,100 games/s; ismcts100 about 5 games/s.
  - Two evaluator fixes along the way. Resources are now worth more than a card in hand early on: before that, greedy never played a resource and lost 100% to random. Hand cards are now valued per card (cost, castable soon, resource need), so draws carry luck; before that, every draw was worth the same and recorded luck was 0.
- **Metric fix.** `luckyWinRate` now skips games where no player was strictly luckiest. It used to count them as "luck didn't decide", which showed 0% for duel.
- **Other files.** Brief `briefs/duel.json`. Experiments `duel-rules` (combat × resources) and `duel-compensation` (compensation × resources). 130 tests; typecheck clean. The seat check is `scripts/m3a/seat-check.ts`.

**What M3a's first runs showed** (confirmed on fresh seeds, both strengths, unless marked):
1. **`duel-rules`** (9 variants, 300 games per strength). Numbers are from the re-run with the current evaluator (`results/duel-rules-2026-12-15T00-10-48.*`, 100 of 101 results confirmed). The first run, with the old evaluator, agreed on everything below except luck, which it could not measure.
   - **The combat model sets game length.** Blocks make games about 55% longer (mean 149–154 vs 93–97 plies with any card as a resource) and lower branching (3.2 vs 4.7–4.8).
   - **Resource cards make games decided earlier.** Compared with any card as a resource, in every combat model: lower branching (2.5–3.3), fewer lead changes (0.8–1.4 vs 1.8–2.3) and lower decision density. With targets combat, more mop-up too (28–32% vs 19–20%). The early leader wins 61–68% vs 46% at ismcts100 (not significant at ismcts400).
   - **The skill gradient varies a lot.** ismcts400 beats greedy 96–97% with blocks (any card, steady), 84% in the baseline and 81% in lanes (any card, steady). It drops to 54–60% with resource cards in targets or lanes, and with targets + steady (confirmed lower than the baseline; LOW-SKILL-GRADIENT itself is still a watch). First run: 98 / 84 / 53–55%. Not yet separated: is it luck (resource screw), or are the bots too weak to use the extra decisions (follow-up 2)?
   - **Lanes give the most choice:** decision density 82–83% vs 79% with any card or steady (confirmed). With resource cards, lanes drop to 77%.
   - **Luck (hypothesis):** with resource cards, the luckier player wins 63–66% vs 52–54% with any card. The direction is the same in all 6 conditions (raw p 0.0006–0.02), but none survives Holm correction across this sweep (smallest adjusted p 0.07). `duel-compensation` confirmed it at ismcts100 only (3 below).
2. **Seat bias depends on the resource system, and on the combat model.**
   - The second player is strongly favoured whenever cards are the resources: first-player share 15–35% with any-card or resource-card systems, in every combat model (first run 18–36%).
   - With any card as a resource, blocks and lanes favour the second player even more than targets does (17% and 15% vs 33% at ismcts400, confirmed; lanes also at ismcts100).
   - With the steady gain the sign depends on combat: targets favours the first player (64% / 72%), while blocks and lanes favour the second at ismcts400 (38% and 37%; at ismcts100 40% is a watch and 45% is in the band). Each flag is confirmed against the band.
   - The default compensation is a +2-card swing (the first player skips their first draw, the second draws one extra).
   - Sanity check (ismcts100, 80 games, current evaluator): without compensation the first player wins 78–81% in both systems, so the engine has no seat asymmetry. With compensation: 36% (any card), 55% (steady).
   - **Hypothesis:** an extra card is worth much more when cards double as resources. `duel-compensation` measures it (3 below).
3. **`duel-compensation`** (12 variants, 200 games per strength, current evaluator; 140 of 141 results confirmed). Fair seats need a different compensation for each resource system: none of the four settings is fair in all three. First-player share at ismcts100 / ismcts400:

   | compensation | any card | resource cards | steady +1 |
   |---|---|---|---|
   | none | 76% / 81% | 66% / 73% | 84% / 92% |
   | first player skips first draw | **50% / 49%** | 41% / 42% (watch) | 75% / 77% |
   | second player +1 card | 62% / 69% | **40% / 47%** | 79% / 74% |
   | both (preset default) | 31–35% | 28–32% | 61% / 71% |

   - **Any card as a resource:** skipping the first draw alone is fair at both strengths. The default "both" overshoots to the second player (confirmed). Skipping the draw is worth more than the extra card here (−26 vs −7 to −12 points), probably because the first player is shortest of resources on turn 1.
   - **Resource cards:** one card of compensation (either kind) is about right: 40–47%, within the band at ismcts400.
   - **Steady gain:** cards barely compensate tempo. Even "both" leaves 61–71% for the first player, so the second player needs tempo instead (try `secondPlayerFirstTurnResource`). Without compensation, 92% at ismcts400, with mop-up 53%: the game is decided early.
   - **Luck:** resource cards raise the luckier player's win rate (69% vs 49% for any card, confirmed at ismcts100; 68% vs 52% at ismcts400, not significant). This fits resource screw and flood.
   - **Consequence for the presets:** `skirmish` and `lanes` (any card) and `blockade`/`colours` (resource cards) use the default "both", so their seats are unfair by design. That is kept on purpose as a measurable example until M3b; switch the defaults when the matchup tools need fair seats.

**M3b: decks and the meta (built 2026-12-19, not committed yet).** Matchups between the decks of a ruleset, measured like every other number (CIs, brief bands, Holm, confirmation on fresh seeds, evidence grades):
- **Meta stage** (experiment `meta`: `entries` (default: every deck of the ruleset), `games` per pair and strength, `mirrors`). Every pair plays both seatings of each seed at every self-play strength, so the seat advantage cancels within a seed and the draws are true duplicates (per-player chance streams, phase A6). Jobs are scheduled seed-major (round g plays every pair once), so a stopped run still covers every pair. `selfPlay.games: 0` skips self-play of the ruleset's own seats (a meta-only run). Records have kinds `meta` / `confirm-meta` and a `lineup` (each seat's deck). Families opt in with `Family.meta` (`entries`, `lineup`, `seat`); `duel` has it.
- **Analysis** (`src/analysis/meta.ts`, pure, inside `analyzeSweep`), per variant and strength:
  - the matchup matrix: a's mean score against b (per seed the mean of both seatings), a CI over seeds, and the seat split;
  - each deck's field score: its mean score against the others, every opponent weighing the same (per seed);
  - the meta: the maximum-entropy Nash equilibrium of the matrix (`src/analysis/nash.ts`), each deck's weight and its score against the Nash mix ("vs the meta"), and diversity = exp(entropy), the effective number of decks. A bootstrap over seeds (200 resamples, all pairs together because they share seeds) gives intervals and how often each deck is in the equilibrium;
  - checks: matchups against `brief.meta.matchup` (default 30–70%: LOPSIDED-MATCHUP), field scores against `brief.meta.deck` (default 40–60%: OVERPOWERED-/UNDERPOWERED-DECK), and dominance (a deck that beats every other one: DOMINANT-DECK, an intersection-union test). Holm across all meta checks of the run;
  - ban tests: every deck's field score against the same deck in the baseline variant, paired by seed (`deckVsBaseline`), Holm across all;
  - convergence of the two strongest strengths, per matchup and per field score.

  Flags and differences get confirmation runs (`confirm.metaGames`, default 2 × `meta.games`) in the run's single confirmation Holm, then scope and grade (matchups are game values: grade C needs the strengths to agree).
- **Card impact** (`src/analysis/cards.ts`). `Family.content` parses each game's cards from its move texts (duel: `draw X>Pn`, `play X…`, `resource X`). Per deck and strength: how often each card is seen and played, the deck's results then (associations: long games see more cards, the side that is ahead plays more), and the **opening-deal effect**: the result with the card in the opening deal minus without, stratified by opponent and seat. The shuffle alone decides the deal, so this one estimates what the card does. Holm across every card of the run. It is a hypothesis generator, not a finding.
- **Ban test.** The duel transform `banCard {card, deck?, replaceWith}` takes a card out of one deck (or all). Default replacement `vanilla`: a plain unit of the same cost and colours, with the pool's average stats for that cost (least squares over the plain units). Also `none` or a named card. A ban experiment is the meta with an axis `none` / `<card>`; the deck's field score against the baseline is the test, and only a confirmed difference is a finding.
- **Content.** Three more original decks in the shared pool (swarm, burn, ramp; 24 cards each), six in all.
- **App.** Runs page: a Meta panel (matchup heatmap, blue = row deck wins, red = loses, grey = even; Nash weights with intervals; a deck table with field score, score vs the meta, seat split, baseline differences and flags; strength agreement) and a Card impact panel (opening-deal effect with CI per card; "ban test…" drafts the ban experiment in the editor, which opens it for review: nothing runs until the user saves and starts it). The game viewer filters by deck, a matchup cell opens that matchup's games, and replays, the feed and live boards show each seat's deck. Runs without self-play hide the self-play tables, and one with several variants (a ban test) opens on its first non-baseline variant, where the differences show. The experiment editor has the luck and meta stages, and its plan counts meta games.
- **CLI.** `sweep` and `analyze` print the meta (matrix with flags, field scores, weights, ratings, seat split, every deck's difference from the baseline with its CI, convergence) and the top cards per deck.
- **Tests.** `test/meta.test.ts` (15): Nash cases, synthetic metas with known answers, confirmation and grades, order independence, the driver's schedule, validation, the content parser against the engine on every preset, `banCard`, card impact. A server test runs a meta sweep through the app (snapshot, matchup filter, replay of a seated game), and two app tests check the ban-test drafts (the variant is kept, the ban axis and baseline are added, the card is gone from the deck).

**M3b design** (my choices, made without asking in an auto-mode session; change them if they don't fit):
- **Seat-swapped duplicates on one seed.** The matchup value is the mean of the two seatings per seed. A seed counts for a pair once both seatings are in, so partial data (live analysis, stopped runs) is never seat-biased.
- **Maximum-entropy Nash** rather than "a" Nash equilibrium. It is unique, so the meta and its diversity don't depend on the solver (a symmetric zero-sum matrix can have a whole set of equilibria). Computed as the limit of the logit equilibrium as the temperature goes to 0 (Newton with continuation; about 0.3 ms for six decks).
- **Field score weights every opponent the same**; the Nash-weighted number is shown as "vs the meta". Both are reported, because the meta can change with one matchup.
- **Dominance is always checked** (it needs no band). Mirrors are off by default (the matrix doesn't need them).
- **Three Holm families in the sweep** (meta checks, baseline differences, convergence), then the run's one joint Holm over every confirmation, as for other findings.
- **Card impact is never a finding.** It has its own Holm across every card of the run and suggests ban tests.
- **Content is parsed from move texts, not stored.** Records are unchanged; the app server keeps the parsed content in memory and drops the moves.
- **Default meta bands:** matchups 30–70%, decks 40–60% (built-in brief and `briefs/duel.json`).

**What M3b's first runs showed** (`experiments/duel-meta.json`: the six skirmish decks with fair seats (the first player only skips their first draw), 200 games per pair at ismcts100 and ismcts400, every flag re-tested on 400 fresh games per pair; `results/duel-meta-2026-12-20T01-42-48.*`, 18,000 games, 11 of 11 flags confirmed):
1. **midrange is overpowered (grade C).** Its field score is 76% at ismcts100 and 78% at ismcts400, against a 40–60% band. Both are confirmed and the strengths agree within 5 points. It wins every matchup at both strengths (59–90%). DOMINANT-DECK is confirmed at ismcts400 (worst matchup 64%, ramp); at ismcts100 it is a watch (59%). So the meta is midrange alone: diversity 1.0 [1.0–1.0], and no other deck is in any bootstrap equilibrium.
2. **swarm is underpowered (grade C):** 29% at both strengths. burn is 34–36% (grade D: confirmed at ismcts100 only).
3. **Lopsided matchups (grade D).** midrange over swarm (87–90%) and over burn (88–89%) are confirmed at both strengths, but their agreement isn't settled (about 160–460 more games per strength would settle it). control over swarm (80%) is confirmed at ismcts100 only.
4. **Card impact doesn't single out a card.** Of 128 opening-deal tests, one survives Holm: Shield Knight for midrange at ismcts400 (+6 points [+3, +9]). The rest are within about ±6 points. midrange looks strong across its curve (three Ogres, Drake, Leech), not through one card. The ban test below checks Shield Knight against a vanilla card of its cost.
5. **Seats:** over all meta games the first seat scores 45–46% [43–47%] with this compensation, a little below fair (`duel-compensation` measured 49–50% for the midrange mirror). The meta has no seat check yet (follow-up 1).
6. **Bot caveat.** midrange is the easiest deck to pilot (plain units with good stats); swarm and burn need sequencing, which random-rollout ISMCTS does badly (M3a follow-up 2). The two strengths agree, which argues against a large bot effect between ismcts100 and ismcts400 but says nothing beyond them.
7. **Ban test: Shield Knight isn't why midrange is strong** (`experiments/duel-ban.json`, ismcts100 only, so not a finding either way; `results/duel-ban-2026-12-20T02-30-53.*`, 12,000 games). With a plain 3/4 of the same cost in its place, midrange's field score moves −1.5 points [−5.0, +2.0] (p = 0.39) and stays overpowered (75%). No deck's score changes significantly (the largest is swarm, −1.2 [−2.2, −0.2], Holm-adjusted p = 0.10). The vanilla 3/4 shows the same opening-deal effect (+6 [+2, +10]) that singled out Shield Knight (+4 to +6). So that effect measured having a 3-drop in the opening hand, not the card (M3b follow-up 3). Both variants repeat duel-meta's six ismcts100 flags, all confirmed again.
- **Cost:** duel-meta took about 45 minutes on 23 workers (ismcts400 duel games run at about 0.1 per second per worker), the ban test 13 minutes (12,000 games at ismcts100). `analyzeSweep` on the 18,000 games takes about 0.27 s once its caches are warm (the Nash bootstrap is memoised on its exact inputs; card impact keeps per-game card flags).

**Strategic review (2026-12-22, accepted by the user).** Verdict: keep the engine and the measurement approach, but stop building ahead of use. No ruleset had been saved from the app, no game played by a person had been recorded, and every card was a made-up sample, so nothing showed whether the tool's numbers match reality. The user chose to answer that with real games (M3r) rather than with a design of their own. What the review measured (throwaway scripts, kept in `results/review-2026-12/`, gitignored: one-off checks, not findings):
1. **M3b's main result is not an artifact of our bot.** A different kind of bot (beam search over whole turns) replayed the six-deck meta (1,440 games, 48 seeds per pair):

   | field score | midrange | ramp | control | aggro | burn | swarm |
   |---|---|---|---|---|---|---|
   | ismcts100 | 76% | 61% | 54% | 46% | 34% | 29% |
   | ismcts400 | 78% | 57% | 52% | 47% | 36% | 29% |
   | whole-turn bot (±4–5) | 83% | 57% | 52% | 36% | 34% | 38% |

   midrange stays far ahead. aggro and swarm move about 10 points, although the two ISMCTS strengths agreed on both within 5. So which deck is weakest depends on the bot, and deck scores are only good to about ±10 points. The whole-turn bot is the weaker player (30% [24–35] against ismcts400 over the six mirrors), so this shows how uncertain the scores are, not which number is right.
2. **No cheap route to a stronger duel bot.** Scores against ismcts400: leaf evaluation instead of rollouts 32% [25–38]; 5-ply rollouts 39% [32–45]; the whole-turn bot 30% [24–35]; a small evaluator trained on 2,400 saved games 50% [42–58]; rollouts that don't end turns early 53.5% [47–60] (a small gain at 100 iterations: 56.5% [51–61] against ismcts100). So no milestone on bot strength for now.
3. **Phase A holds up.** The race odds, the goldfish prediction and the inert guard all reproduce. The goldfish race fell inside the ismcts400 interval in 6 of 12 variants on the 2026-12-19 run, against 8 of 12 on the earlier one. Its mean error, about 6 points both times, is the steadier number.
4. **Eight workers are as fast as 23** on this PC (ismcts100 duel games: 10–14 per second at 8, 10–12 at 23).

Fixes from the review (none started):
- **Grade C is too easy for game values.** It accepts two budgets of one bot as agreement (`gradeFinding`, `src/analysis/evidence.ts`). It should need a second kind of bot, as validation rule 4 already says.
- **Drama numbers** need phase A follow-up 1 (below) before anyone relies on them.
- **research.md** rests on chess-like evidence only and predates phase A. Add the card-game lessons; that Ludi fitted its measures to human rankings, while ours were never compared with anyone's opinion; and the 2026 papers listed under Sources.
- **Small:** default to about 8 workers (`src/node/pool.ts`); start Quick check from the family's own brief (`src/app/ui/QuickCheck.tsx` always starts at `default`); larger cards in Play (done 2026-12-23, with optional card pictures); split this file into a short status and a history.

Parked until a design needs them: M5, M6, the mechanics vocabulary, and phase B except the search for each deck's earliest possible win.

**M3r, part 1a: `battle` and the example game (built 2026-12-22, accepted by the user the same day).** A sixth family, `src/games/battle/`: one engine for two-player card battles, driven by a folder of settings files. It has the format with its checker, scenarios and English sentences, `npm run check`, `npm run blocks`, a form and text editor, clickable play and one example game, Ember Arena (15 cards, 2 decks). For the person who designs: [docs/designing-a-card-battle.md](docs/designing-a-card-battle.md), and every word of the format in [docs/battle-blocks.md](docs/battle-blocks.md). Against the design's list for "stage 1 is done":

| Ember Arena | Measured 2026-12-22 | |
|---|---|---|
| 1,000 random games finish and replay to the same result | 1,000 of 1,000 (888 end by life, 112 by an empty deck; 150 steps a game); all 16 scenarios pass | holds |
| Playable by clicking | a whole game against ismcts100: 38 clicks on the board, 15 on the list of moves (Task 13); a changed copy with a new card too (Task 14) | holds |
| At least 1 game a second, one thread, ismcts100 | 3.99, 3.95 and 3.91 (103 plies a game) | holds |
| greedy beats random | 100% [97–100] over 200 games | holds |
| ismcts100 beats greedy | 58% [51–65] over 200; before that 57% [51–64] over 200 | holds, by a small margin |
| ismcts400 beats ismcts100 | four samples of the same engine on different seeds, in order: 57% [50–64] over 200, 56% [52–60] over 600, **50% [43–56] over 200**, 57% [53–61] over 600 | holds in both large samples, but 200 games are too few to show it reliably |
| The user changes a rule and writes a card with only the guide | | **open** |

- **The example experiment** (`experiments/ember-runner.json`: Spark Runner's power 1, 2 or 3; 600 self-play, 180 skill and 1,200 confirmation games in 9.3 minutes). A median game takes 13–14 turns, and no game was a draw. No difference between the three powers was confirmed. The one confirmed finding (grade C) is that players have few choices, 4.8–5.4 legal moves on average where the default brief wants 6 or more. That the first player wins 79–91% is a hypothesis, not a finding: it was confirmed on fresh seeds, but the two strengths aren't shown to agree (grade D). Nor would it say whether going first helps: the first player always has Quick Sparks and the second always Slow Burn, so it mixes the seat with the deck.
- **Open: the bots' steps are real but small** (ismcts100 over greedy about 57%, ismcts400 over ismcts100 about 56%), and their search settings (`Game.search`: `{ rollout: 2, explore: 0.18 }`) were tuned on Ember Arena's one pair of decks. Nothing was tuned again after the sample at 50%. Check both on the real pairs, in Tasks 19 and 24–25.
- Outputs, all gitignored: `results/task14-{check-1000,ladder-200,ladder-600,bench,sweep}.txt`, `results/task11-ladder-{200,600}-hint.txt`, `results/ember-runner-2026-12-22T21-10-41.json`.

**M3r, part 1b: two real decks (built and reviewed 2026-12-23, waiting for the user to play the pair).** The engine now plays cards that move between zones and are chosen (Task 15), offers, answers, copies and extra costs (16), lands that pay by themselves and phases in which players can answer (17), and attacks together with blockers (18, with a second built-in game, `lands-and-creatures`). Two real decks run on it as local test data that git ignores (19): 27 cards and 3 tokens, all as printed, none marked `simplified`. `test/battle-local.test.ts` checks every `rulesets/battle/local-*` folder and is skipped where there is none. The local game has a beginning of combat, in which the opponent can answer before attackers are chosen; the built-in one, a simpler game, doesn't.

| Measured 2026-12-23, on the final state | The real pair | Ember Arena | Lands and Creatures |
|---|---|---|---|
| Scenarios | 192 of 192 | 16 of 16 | 24 of 24 |
| 1,000 random games | all finish and replay the same (life 978, empty deck 17, turn limit 5; 283 steps a game) | all (888, 112, 0; 150 steps) | all (991, 3, 6; 226 steps) |
| Games a second, one thread, ismcts100 | 0.88 (at least 0.25 needed) | 3.42, 3.69 and 3.58 (at least 1 needed; 3.91–3.99 before Task 15) | 1.50 |

| Bots on the real pair | Score | |
|---|---|---|
| greedy against random | 96% [92–98] over 200 games | shown |
| ismcts100 against greedy | 65% [58–71] over 200 | shown |
| ismcts400 against ismcts100 | 56% [49–63] over 200 | **misses the plan's criterion** (200 games, lower end above 50%) |
| the same, 600 fresh games, size and seed fixed beforehand | 55.0% [51.0–58.9] | shown there, but small: Task 11's rule for an interval that reaches below 50% |

- **The top rung missed its criterion twice.** On the rules before the last review it was 54% [47–60] over 200 games and 56% [52–60] over 600 fresh ones. These samples aren't pooled. Whatever ismcts400 adds on this pair is small.
- **One deck wins most games:** 84% of the 600, whoever played it. The ladder swaps only the bots, so that deck also went first in every game: the number mixes deck and seat, as in Ember Arena. So 200 more games were played with the decks' seats swapped: the same deck then won 90% going second. It is the deck that wins, not the seat. In those 200 games ismcts400 scored 50.5% [44–57] against ismcts100, so no difference shows there. These are numbers about bots, not yet about the decks: the losing deck wins by answering at the right moment, which bots may do badly.

**Pick up here (handoff, 2026-12-23).**
- **Status: part 1b (tasks 15–19) is built and reviewed, and waits for the user to play the pair in the app. Part 1c (tasks 20–25, two Silver Age decks) hasn't started.** What the user finds is fixed first.
- **Added on the user's request (2026-12-23): a third local deck**, and the words that it needed: `search` (a pick), abilities `from: "discard"`, `look` with `"any to the discard"`, `respond: false` on an ability, `who` beside `when` (other cards set it off), the event `played`, and `copy` with `forEachPlayed`. Tests: `test/battle-search.test.ts` and the examples of the blocks. The bots play this combo deck badly (0 of 16 games against the fast deck, ismcts100 and 400), so its results say nothing about the deck.
- **The cards of all three local decks are exact (asked by the user, 2026-12-24)**; sideboards are left out on purpose. The words that it needed: `chooseOne` (options by name), `atNext` (put off until a phase starts), the pick `random`, abilities `enters: "tapped"` and `leavesTo` (a replacement), `discard: "this"` as a cost, and `count: "it"`. Tests: `test/battle-later.test.ts` and the examples of the blocks. What still differs from the real game: "Where the battle engine differs from the real rules" below.
- **Deck picker in Play (asked by the user, 2026-12-24).** Each seat's deck is picked beside its player, for `battle` and `duel` (`Family.seating`, `src/app/play/lineup.ts`). It is dealt at once, or with the next game if a person has already moved. `battle` still has no `meta`, so no matchup experiments.
- **Then part 1c.** First read "Before part 1c" in [the plan](docs/superpowers/plans/2026-12-22-battle-engine-stage-1.md) (right before Task 20): what must change first, and where. The plan's first lines hold the way of working that the user chose (subagents, this folder and branch, one local commit per task, nothing pushed). `git log` (messages `battle: …`) and the ledger in `.superpowers/sdd/` show what was done.
- **Of "Before part 1b"**, items 1–6 are settled (5, copies on the stack, in Task 16). 7, 9 and 11 are open, 8 is partly done (changes until the end of your next turn, and to cards in exile), and of 12 a dead link in place of a `cards/` folder is left. 10 and 13 are standing rules for every new word.
- **Added after part 1a (asked by the user, 2026-12-22):** a box above the board (Play and replays) names the phase of the turn and says what can be done there in general. Made from the rules (`src/games/battle/phases.ts`, `ZonesView.phase`); it goes by turn and phase only, so it tells nothing about hands. A new setting for the turn or combat must be said there, too.
- **What M3r is:** real games as a check on the tool (see the roadmap section), on one engine for card battles driven by settings files (approach D). Design, approved 2026-12-22: [docs/superpowers/specs/2026-12-22-one-battle-engine-design.md](docs/superpowers/specs/2026-12-22-one-battle-engine-design.md). Stage 1 has 25 tasks: 1a an invented example game (tasks 1–14, built), 1b two Pauper decks (tasks 15–19, built), 1c two Silver Age decks, then a decision to go on or stop. Three invented games in the planned format lie next to the plan as drafts. The real-world results are saved in `results/reference/` (gitignored, no player names).
- **Repo state.** Branch `m1a-core-v2` (not merged into `master`). M1b–M1d are committed (`7130222`), then M2 (`bf90cc9`), M3a (`6d393ff`), the measurement proposal (`7d93c25`), phase A items 1–5 (`ccd34e8`), phase A item 6 (`2aaed36`), the mechanics-vocabulary proposal (`df91004`), M3b (`94dc7c8`; the user hasn't reviewed its design choices, open question 11) and the M3r design with its stage 1 plan. After those come the commits `battle: …` of part 1a. All of this is pushed to `origin/m1a-core-v2` (up to `fc05d78`, 2026-12-22); **part 1b is only committed here, not pushed**. Typecheck is clean and all 1,190 tests pass (one more is skipped until the second local game is there). Run vitest from an upper-case drive (warning 11). Three timing tests (two profile speed checks and the race solver agreement) fail while a sweep keeps every core busy; they pass on an idle machine.
- **Running it.** `npm run app`, then open http://localhost:5178. The server doesn't hot-reload server code (`src/node`, and engine code the server uses for analysis): restart it after changing those. Page code (`src/app`) reloads live. See warning 14 about stopping it on Windows.
- **Phase A of the measurement strategy is done** ([docs/measurement-strategy.md](docs/measurement-strategy.md) §7; adopted by the user on 2026-12-18, before M3b). Every number used to come from bot self-play, and confirmation runs fix noise, not bot bias. Phase A, in order (status in the doc's §8):
  1. **Done:** number kinds, evidence grades and the convergence test (`src/analysis/evidence.ts`).
  2. **Done:** duel profile (`src/games/duel/profile.ts`, `npm run profile`, Rulesets page). Its goldfish race predicts `duel-compensation`'s first-player share within the ismcts400 CI in 8 of 12 variants, with no bot games (doc §8); on the 2026-12-19 run it was 6 of 12, with the same mean error of about 6 points.
  3. **Done:** race profile (`src/games/race/profile.ts`). Exact without interaction (within 0.06 points of the exact solver on 11 small boards), a relaxation with it. It showed that ab2 races about as well as random moves (doc §8, A3). Follow-up: an effective-pip-count evaluator from the solo solve.
  4. **Done:** lines theorems and certificates (`src/games/lines/profile.ts`). No contradiction with the exact solver over 4,260 small rulesets. It proves that `lines-balance`'s pie-rule seat bias (68–72% for the first player) is a bot artifact: with the pie rule the first player can at best draw (doc §8, A4).
  5. **Done:** rule-activation probe (`src/analysis/activation.ts`, `npm run activation`, "Does the change matter?" on the Rulesets page). Lockstep play under both rule sets. It confirms guard is inert under block combat, and that ab2 never reaches stalemate under the default rules (doc §8, A5).
  6. **Done:** true duplicate chance and two luck numbers (`Game.chanceKey`, replicates, the experiment `luck` stage, `luckShare` and `duplicateLuck`; doc §8, A6). Race and tricks agree with their baselines, `duel-compensation` agrees with its earlier run (1 of 312 tests differs, a mop-up fraction: follow-up 1 below). First results: in a race without hitting the dice decide (luck share 56–78% at every strength); with resource cards in `duel` the draws decide a large share of games whoever gets them (duplicate luck +42% to +49%, about 0 with the other resource systems), so that system's low skill gradient is mostly luck in the rules, not noisy bots. `luckShare` reads low wherever play interacts with chance and high for bots with little randomness (both seen in race); `duplicateLuck` is the better luck-vs-skill number.
- **Phase A follow-ups** (found while doing A6):
  1. **Drama CIs ignore the calibration fit.** Each condition refits its win-probability calibration, and the per-game CIs of `mopUpFraction` (and probably the other drama metrics) treat it as fixed. The same code on two seeds gave race mop-up 7.5% vs 3.6% at ab2, "significant" at p = 10⁻¹¹. So drama findings graded C may be overconfident. Fix: bootstrap over games with the refit inside (or fit one calibration per variant across conditions), then re-grade.
  2. **Medians in `compare.ts`.** Median CIs collapse on integer lengths with many ties, so 63 vs 62 plies "differs" (also between two seeds of the same code). Compare means only, or use a test that handles ties.
  3. The luck-equalised twin (doc P6): a runner option that maps every player's stream to player 0's (shared dice, mirrored draws for identical decks) plus a skill stage under it; gives Duersch et al.'s coin-flip equivalent.
- **Proposal, parked 2026-12-22: a shared mechanics vocabulary** ([docs/mechanics-vocabulary.md](docs/mechanics-vocabulary.md), 2026-12-19). Mechanics exist today only as family-specific settings (`pie`, `secondPlayerExtraCards`, `misere`, `scoring: "avoid"`…), so findings can't be pooled across families, and M6 and M4's novelty measure have nothing to key on. The proposal is a registry of mechanic ids, plus a `Family.mechanics(rules)` that derives them from the ruleset (never hand-tagged). Each mechanic gets an exact status (can act / inert / degenerate, from the profiles' checks) and an off-switch, which enables activation and ablation per mechanic. Findings are tagged with their mechanic diff and context. It is labels only and applies to old runs. The first list names every setting of the five families (54 rule mechanics, 35 content mechanics). Decisions for the user are in its §8 (open question 9).
- **After M3r: M3c (search over decks and cards)**, reshaped by the review: aim for the brief's 40–60% band, not exactly 50% (deck scores are only good to about ±10 points), and confirm winners with a full meta and a second kind of bot. For scale, RuleSmith tuned 12 rule settings with 16–64 games per candidate, about 3,500 in all; duel-meta used 18,000 on one ruleset. See the M3 section: a curve-aware deck generator, evolutionary deck search, and rebalance search (the smallest stat changes that bring matchups toward 50%). The skirmish pool is a ready test case: midrange is overpowered and swarm underpowered, both grade C ("What M3b's first runs showed"). M3c may share M4's search machinery, so first decide whether that search core is built here or in M4. A meta costs a lot of games (15 pairs × 200 games per strength), so a search over decks needs a cheaper inner loop: fewer games with adaptive stopping, ismcts100 only, and a full meta only to confirm the winners.
- **Where the battle engine differs from the real rules** (noted for later on the user's request, 2026-12-24; not started). The cards of the first real game are exact, so these are general rules in `src/games/battle/`:
  1. **Order of abilities set off together.** Fixed: the active player's first, each side by order of arrival (`lineUp` in `engine.ts`). In the real game each player orders their own. To do: ask that player, but only if they have two or more that aren't alike.
  2. **Damage among several blockers.** Automatic: as much to each as destroys it, in order, and what is left to the last (`shared` in `combat.ts`). In the real game the attacking player divides it. To do: a choice before damage is dealt, with today's split as the suggestion.
  3. **Which cards are tapped to pay.** The game picks them: first those that give only what no cost asks for by name, the smallest first, then by arrival (`turnToPay` and `payersOf` in `pay.ts`). In the real game the player picks, which matters when a colour should be kept for later. To do: let a person choose or change the cards, and keep the automatic way for bots, because every such choice makes their search bigger.
  4. **Resources made in the middle of paying.** Only abilities marked `whilePaying` count while a cost is paid. Those that cost something themselves (pay 1 for any colour, sacrifice a creature for two) must be used before the card is played, so a card that they could pay for isn't offered as playable until then. Also, if an effect asks a player to pay, they must have made the resources before they are asked. To do together with 3.
  5. **The second phase for playing cards is skipped** if nothing has happened since the first (`staysInPhase` in `engine.ts`). A shortcut to save clicks, but a player who waited on purpose can't play there.
  6. **No sideboards and no best of three.** Each game stands alone with fixed decks, while real results come from matches with sideboards. This matters when our matchup numbers are compared with real ones. Left out for now by the user's decision.
  - For 1–4: each new choice needs a step in the queue, moves with texts of their own, clicking in Play, the no-leak test and a scenario. Measure games per second and bot strength before and after.
- **M3b follow-ups:**
  1. **A seat check in the meta.** The meta reports the first seat's share over all its games but doesn't test it (duel-meta: 45–46%, while `duel-compensation` measured 49–50% in the midrange mirror, so seat bias depends on the pairing). Add it as a meta check with a band and confirmation, per strength.
  2. **Bot strength limits the meta numbers** (M3a follow-up 2). Matchups and field scores are game values. Grade C needs ismcts100 and ismcts400 to agree, but both use the same random rollout, so a shared bias passes. A rollout policy or a third strength would show whether midrange is strong or only easy to pilot. *Mostly answered 2026-12-22:* it is strong under a different kind of bot too, while aggro and swarm depend on the bot (strategic review, item 1).
  3. **The opening-deal effect mixes the card with its cost.** A cheap card in the opening hand helps partly because it is an early play. The vanilla ban separates the two (same cost, plain stats), and the Shield Knight ban showed it matters: its vanilla replacement had the same opening-deal effect ("What M3b's first runs showed", item 7). Card impact could report each card's effect against the other cards of its cost, so it stops suggesting ban tests for cards that are only on the curve.
  4. **First analysis of a big meta run.** The Nash bootstrap (200 resamples per condition) dominates the first `analyzeSweep`, and it is memoised only on unchanged data. While a ban sweep over many cards runs live, every snapshot recomputes every condition's bootstrap (seed-major scheduling feeds them all). If snapshots get slow, bootstrap lazily or with fewer resamples while the run is live.
  5. **Ban-test drafts live in the browser tab** (sessionStorage) until the user saves them. Closing the tab loses the draft (the editor says so).
- **M3a follow-ups:**
  1. Look at Play with every duel preset in a browser. It wasn't checked visually here: there was no browser in the session. The click logic is conformance-tested.
  2. Bot strength for duel. ISMCTS rollouts are random, so they end turns at random. Try a rollout policy (play affordable cards, attack, then end), `r0` or short rollouts, and ladders on `blockade` and `lanes`. ismcts1600 vs ismcts400 was only 62% [49–73%]. Phase A6 answered most of "is the low skill gradient with resource cards (finding 1) the rules or the bots?": duplicate luck says the draws decide a large share of those games whoever gets them (+42% to +49%, about 0 for the other resource systems), so it is mostly the rules. Still open: how much skill there is beyond ismcts400. *The cheap options were tried 2026-12-22* and none clearly beats ismcts400 (strategic review, item 2).
  3. Knobs not done yet: banked (carry-over) resources, several blockers per attacker, guard in blocks/lanes (it has no effect there now; the profile's lint reports it), Sentry's acrossUnit damage outside lanes (inert in four presets, also reported), activated abilities, auras/static effects, choices inside triggered effects, "discover", remembering cards bounced to a hand (now merged back into the unknown pool).
  4. First-player compensation (M3a findings 2 and 3). `duel-compensation` covered targets combat only; seat bias also depends on the combat model, so add a combat axis. Try `secondPlayerFirstTurnResource` 1–2 for the steady system, and decide whether presets should default to fair seats.
- **M2 follow-ups (small):**
  1. Correlate playtest ratings with metrics once there are enough rated games (the point of human telemetry; needs data first).
  2. Play: a per-move "what would the bot do" hint, resign, and saving abandoned games (rating null).
  3. Hex boards when a family needs them.
  4. Switch `npm run compare` to `compare.ts` for format-2 files (keep the old path for M0/M1a files).
- **Small follow-ups from M1d:**
  1. Kingmaking metric (N players). Not done: it needs re-search at decision points, not just records.
  2. ~~Choose the default MCTS rollout depth per game.~~ Done with `battle`: a game can suggest it (`Game.search`), and a depth in the agent spec still wins. The other families have no hint yet, so they stay at 20 plies.
  3. Agent depth in *turns* (a variant of `abN` that counts a whole multi-ply turn as one level) for `lines` with stones per turn > 1 and split-dice `race`.
  4. Re-run `lines-balance` at ab3 and ab5 (depth parity), and `tricks-rules` with bigger hands, before using those results.
  5. Win probability for free-for-all games: a per-player calibration, so drama metrics work for 3+ sides.
- **Older open follow-ups (from M1b/M1c), still open:**
  1. Re-run `mini6-knight-swap` at ab2 and ab3 (`selfPlay.agents`).
  2. Add a mobility term to the chesslike evaluation (Ongoing: chesslike depth), then re-test the pawn double-step result at ab3.
  3. Report no-progress draws as their own metric, separate from other draws (a new `METRICS` entry: it gets CIs, brief checks and confirmation automatically).
  4. "Unconverted wins": the share of draws in which one side's calibrated win probability was above 90% at some point (a `METRICS` entry using `winProbTrace`). Tests the M1c observation that ab3 fails to convert won positions.
  5. Side-to-move bias in the drama signal: add a side-to-move term to the calibration (or average consecutive plies), then check that drama metrics agree with `baselines/m1b/` within CIs.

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

Implemented as sketched below, with these differences: `Game` keeps a `name` for display; `outcome()` returns raw `scores` and `results()` normalises them (rank-based, team-aware); experiment axis values may write a single op inline (`set` or `transform`/`args`) or a list (`ops`). Not done yet: transposition tables / tree reuse (the API allows them), ISMCTS (M1d).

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

### M1b: Measurement quality (make results trustworthy) (done)

Implemented as sketched below, with these differences:
- **"Paired" statistics are two-sample tests.** Variants share self-play seeds (common random numbers), but games diverge after a few plies, so we test them as independent samples, which is conservative.
- **Confirmation size.** Confirmation runs default to the larger of 2 × `selfPlay.games` and `adaptive.maxGames`, so a confirmation never has less power than the sweep.
- **Calibration signal.** The calibration uses the agent's own search value when available (better than the static evaluation), with two parameters (intercept, slope). No side-to-move term yet.
- **Ladder rating prior.** Ladder Elo uses a one-virtual-draw prior per pair, so a rung that never drops a point gets a lower-bound rating, shown as `>=`.

Not done: sequential-testing corrections for adaptive stopping (the CI rule is a stopping rule on precision, not on significance, so the bias is small); the brief as M4 search objective and M2 dashboard colours (the data is in place).

1. **Win-probability calibration.** Fit outcome ~ evaluation (logistic) per variant from its own self-play. Then express drama metrics in probability space: a lead change is a crossing of 50%, a comeback is the winner dropping below 25%, and "decided" is staying above 90% thereafter. Thresholds then mean the same thing in every family.
2. **Paired statistics vs a baseline variant.** Report the difference and its CI per metric, use Holm correction across variants, and run **automatic confirmation runs** (fresh seeds, more games) for anything flagged. Only confirmed flags count as findings.
3. **Adaptive sample sizes.** Keep playing until the key CI is narrower than a target, or a game cap is reached.
4. **Agent ladder + Elo (Bradley–Terry).** Play a round-robin of rungs (random → greedy → ab1 → ab2 → ab3 …). That gives **skill-chain depth** (how many rungs the rules can tell apart; Lantz et al. 2017) instead of one strong/weak pair. It also reports bot strength next to results, and checks the ladder is monotonic.
5. **Metrics as a function of skill.** Self-play the key metrics (seat share, draws, length, drama) at two or more rungs and show the trend. The review found draws doubling from depth 2 to 3, and a rule effect that vanished at depth 3. A finding that holds at one depth only is labelled as such.
6. **Design brief.** Target bands for metrics (e.g. first-player share 0.45–0.55, draws < 15%, median length 40–90). The same object drives red flags, search objectives (M4) and dashboard colours, replacing hard-coded thresholds.
7. **`npm run analyze`** (recompute metrics and flags from `records.jsonl`) and **`npm run bench`** (games/sec per family × agent, to catch performance regressions).

### M1c: Watch games (the dashboard shows the games, not just their statistics) (done)

Implemented as sketched below, with these differences:
- **Throttle.** It is shared by all of a worker's games (at most one post per 100 ms), not per game. Per-game throttling posted every fast game's start position and cost the random agent ~22% throughput.
- **Live updates.** The page polls `/api/live` twice a second; this is not part of the SSE stream.
- **Tests.** The `/api/game` test covers the `gameDetail` function on a saved temp run, not HTTP.
- **Not done.** The optional `npm run replay` text CLI.
- **Interim toggle.** The page's "Show games" toggle is kept in localStorage.

**Why now.** The dashboard shows numbers about games but never a game. The ab3 no-progress shuffling (pawn double-step caveat above) was caught from a length histogram, but nobody could watch one of those games to see what the bots were doing. Seeing games is the quickest check of whether an effect comes from the rules or from the bots (warning 2). It also gets more important in M1d, where `lines`, `race` and `tricks` are new and their engines need a visual sanity check. This phase is a slice of M2 (generic renderers, replay viewer) pulled forward, as the live dashboard was. M2 ports the page and keeps the data formats.

**Starting point.**
- Sweeps already record every move as a `moveToString` string (`recordMoves: true` in `src/node/worker.ts`).
- The dashboard server drops `moves` when it loads records, to save memory.
- `Game` only has a text `render()`.
- The sweep and the dashboard are separate processes that communicate through files in `results/`.

**Sub-tasks** (in order; each one is usable on its own):

1. **Replay core** (`src/sim/replay.ts`, browser-safe).
   - `replayRecord(game, record)` rebuilds the state after every ply: start at `initialState()`, then at each ply find the legal move (or chance outcome) whose `moveToString` equals the recorded string.
   - A string that matches no legal move, or several, is a clear error naming the ply. This happens with records from older code or a different ruleset.
   - Tests:
     - a conformance check, reusable by every family: in random playouts, `moveToString` is unique among the legal moves of each state;
     - replaying recorded sweep games reproduces their `plies`, `reason` and `scores`.
   - Optional: `npm run replay -- --run <file> --game <i>` prints the game with `render()`. This is a cheap way to check the core before building the UI.
2. **Board view data** (`Game.view?(s): GameView`, JSON only).
   - A generic description that the page draws without family code, starting with one kind: `{ kind: "grid", width, height, cells: [{ glyph, owner } | null], marks? }`. Marks cover things like the last move's from/to squares and goal squares.
   - Later families add kinds (`track` for `race`, `zones` for `tricks`), and M2's renderers consume the same data.
   - `chesslike` implements it. Pieces are drawn as their letter in an owner-coloured disc, not chess artwork: fairy pieces have no standard art, and see the content rule.
   - A family without `view` falls back to the text `render()`.
3. **Game endpoint on the server** (`src/cli/dashboard.ts`).
   - While tailing `records.jsonl`, keep each record's byte offset (the moves are still dropped from memory).
   - `GET /api/game?run=&i=` reads that line and replays it: one `view` per ply plus the move strings, actors, branching and search values, along with the variant, agents, seed and ending.
   - It also returns the per-ply **calibrated win probability**. This comes from the variant × strength calibration in `src/analysis/`, applied there and not in the page.
   - It also returns the plies where the drama metrics fire: lead changes, the comeback low point, and the ply where the game was decided. Add a per-game "events" helper to `src/analysis/` that the drama metrics also use, so the page and the metrics can't disagree.
4. **Replay viewer panel** (page).
   - The board (SVG), plus controls: first / previous / play / next / last, speed, and arrow keys.
   - A move list; clicking a move jumps to it.
   - Under the board, a win-probability strip with a cursor at the current ply and the step-3 events marked on it.
   - Click any row in "Latest games" to open that game.
5. **Watch mode for finished games.**
   - Self-play games often finish faster than a person can follow, so "watching the sweep" means playing the newest finished games back at a watchable speed. When one ends, the panel moves to the newest game at that moment. Pause keeps the current game on screen.
   - Filters choose what to watch: variant, strength, stage, and ending reason. For example, "no-progress draws at ab3" is exactly the follow-up to the pawn double-step caveat.
   - Picks of notable games (longest game, biggest comeback, latest decisive point), chosen on the server from the per-game metric values.
6. **Games in progress** (the truly live part).
   - Workers report each ply of the game they are playing (pool `onPly`). The sweep writes the **current state of each worker's game** to `results/<run>.live.json`, at most a few times a second, so the dashboard can follow over the same file protocol.
   - The panel shows them as small boards ("now playing", one per worker). Clicking one follows it move by move.
   - This is observation only: no agent or seed changes, so results stay reproducible. Check `npm run bench` before and after to confirm the reporting costs no throughput.
   - Most useful for slow agents (ab3+, large MCTS budgets). If step 5 already feels live enough at ab2, this step can wait.
7. **Switch it off** (for when visualization slows the simulation).
   - Sweep: `--watch 0` turns off per-ply reporting from workers and the `.live.json` file. Workers then run exactly as before M1c. Results are identical either way; only the side file differs.
   - Dashboard: `--watch 0` hides the viewer and serves no replays or live boards; the statistics stay. The page also has an on/off toggle that stops replay fetching, for when the dashboard shares cores with a sweep.
   - Measure the cost with `npm run bench` (`--watch 1` vs `0`) and say in CLAUDE.md when to switch it off.
8. **Housekeeping.**
   - Architecture tests cover `replay.ts` and the view code.
   - Add a server test for `/api/game` on a small saved run.
   - Document the endpoints and the `.live.json` file in CLAUDE.md. Update the "Pick up here" section and the Decisions table.

*Done when* you can do all of the following during `npm run sweep -- --exp mini6-rules`:
- watch the current games move by move on a board;
- click any game in the feed and replay it with its win-probability strip;
- filter to ab3 no-progress draws and watch one.

Perft and all tests still pass, and `bench` throughput is unchanged.

### M1d: Probe families (prove the core is general) (done)

Implemented as sketched below, with these differences:
- **The exact solver doubles as an agent** (`perfect`), so ground truth can sit in a sweep's `selfPlay.agents` and its ladder.
- **Deals are one chance ply per card.** Every chance node then has at most `suits × ranks` outcomes, so expectimax, luck scoring and ISMCTS need no special cases. Alpha-beta stops after two consecutive chance plies.
- **Duplicate deals come from the seeding**, not from a special mode. The chance stream depends only on the seed, and skill games rotate seats on one seed.
- **Luck is recorded at play time** (`GameRecord.luck`), because scoring it needs the game's evaluator over every outcome. It is still per-game data, so analysis stays record-only.
- **N-player metrics.** Done: per-seat results, runaway leader (`earlyLeaderWins`) and decision density. Not done: kingmaking and drama for 3+ sides. (A rollout depth per game came later, with `Game.search`.)


- `lines`: placement, k-in-a-row, pie/swap rule (perfect info, different move model). Add an exact solver for tiny boards as **ground truth** for seat bias.
- `race`: dice race with hitting. Chance nodes and luck analysis.
- `tricks`: trick-taking with deck parameters and teams. Hidden info, N players, **duplicate deals**.
- Agents: ISMCTS (Cowling, Powley & Whitehouse 2012); MCTS with chance nodes; default rollout depth chosen per game (`r0` when a good evaluator exists).
- N-player metrics: per-seat advantage, runaway leader (does an early lead predict the win?), decision density (share of turns with a meaningful choice), kingmaking.

*Done when* all four families run through the same `sweep`, ISMCTS plays `tricks` without seeing hidden cards, and `lines` bot-measured seat bias matches the exact solution on small boards.

### M2: Browser app (first usable UI) (done 2026-12-14; what was built: "Where we are")

- Vite + TS app sharing the engine; sweeps run in Web Workers.
- Generic renderers: grid/hex boards, card zones, tracks. (Grid boards and the `GameView` data come from M1c; add hex, zones and tracks.)
- Play a ruleset: hot-seat or vs any agent, with undo.
- Replay viewer: any recorded game, with the win-probability graph; jump to "decisive moment" and "biggest swing". (M1c builds it in the interim dashboard; port it.)
- Sweep dashboard: metric vs axis charts, heatmaps for two axes, baseline deltas, confirmed vs unconfirmed flags, run comparison. (A live dashboard exists since M1b: `npm run dashboard`, plain JS. Port it, and add two-axis heatmaps, run comparison and replay links.)
- Ruleset editor generated from the family schema, with a live move preview for Betza pieces.
- **Human telemetry.** Human games are saved in the same record format, with a 10-second rating after each game (fun, tension, agency). Over time this shows which metrics actually track what *you* enjoy.
- Local storage (IndexedDB) with JSON export/import.

*Done when* you can edit a variant, play it against a bot, sweep it, and inspect a flagged game, all without touching code.

**Decisions taken at the start of M2 (2026-12-13, with the user).**
- **Who it is for.** The user, a programmer and game designer, authors rulesets and experiments *without needing Claude*. The tool must be usable on its own: editors with validation, clear errors, and fast "is this balanced?" checks that flag problems before human playtesting.
- **Local server + files, not IndexedDB/Web Workers for sweeps.** `npm run app` starts one local server (port 5178) that serves the app and an API. Sweeps started in the app run as the same `sweep` CLI in a child process (Node worker pool, all cores), so the CLI and the app work on the same `results/` runs. Rulesets, experiments, briefs and playtests are plain JSON files in the repo (`rulesets/`, `experiments/`, `briefs/`, `playtests/`), so they can be diffed and versioned. Only bot moves during play run in the browser (a Web Worker). Consequence: the app cannot be hosted as a static site for now.
- **React** (+ Vite, TypeScript). Vite runs inside the Node server in middleware mode: one process, one port, hot reload, no build step.

**Sub-tasks** (in order; each one is usable on its own):
1. **App shell + server.** `src/app/` (React, browser-only) and `src/node/server/` (API, Vite middleware). `npm run app` (`npm run dashboard` is an alias). Pages: Runs, Rulesets, Play, Experiments, Playtests. The old `src/dashboard/` page is removed once ported.
2. **Runs page.** Port every dashboard panel and the game viewer (live boards, replays, filters). Add: a two-axis heatmap of any metric; "show games" links from findings and table rows; run comparison (a pure `src/analysis/compare.ts` that `npm run compare` also uses).
3. **Ruleset library + editor.** `rulesets/<family>/<name>.json`. A form generated from the family's JSON Schema (`z.toJSONSchema`), a JSON tab, validation with paths on every change, a start-position preview, and a piece-move preview for chesslike Betza pieces.
4. **Play.** Hot-seat or any agent per seat, undo, click-to-move through a new optional `Game.moveAnchors` (cells or cards a move touches) with a legal-move list as the fallback, hidden information through `view(s, last, viewer)`, chance from a seeded stream. After a game, a 10-second rating (fun, tension, agency, 1–5) saved with the game record to `playtests/<family>.jsonl`.
5. **Experiments.** A builder (form + JSON) with axes made from schema knobs, the variant and game count, validation through `ExperimentSchema` + `expandVariants`; save to `experiments/`; **Run** starts the sweep on the server, with progress, log and stop. **Quick check** in the ruleset editor sweeps one ruleset against the brief.
6. **Housekeeping.** Tests for the server's file API, sweep control, move anchors and viewer hiding; CLAUDE.md, README and this plan.

Hex boards are left until a family needs them.

### M3: Card game / TCG family (`duel`) (M3a and M3b done, see "Where we are"; M3r in progress, then M3c)

- Cards as data: cost, type, stats, keywords, and effects from a small **composable effect vocabulary** (damage, draw, gain resource, summon, buff, conditionals). Data only, no arbitrary code.
- Zones (deck, hand, board, discard); resource ramp; combat; mulligan and first-player compensation as knobs.
- Deck lists and archetypes, plus a curve-aware deck generator.
- Meta tools:
  - matchup matrix across decks;
  - Nash equilibrium of the matrix, giving meta diversity;
  - card impact (win rate when drawn/played; restricted-play "ban this card" test);
  - evolutionary deck search;
  - "rebalance search" (smallest stat changes that bring matchups toward 50%, as in the Hearthstone meta-evolution work).

**Decisions taken at the start of M3 (2026-12-14, with the user).**
- **Generic rules, not one game.** `duel` must capture a *space* of TCG rules, not one ruleset. Each mechanic is a knob, and knobs combine wherever they can.
- **Combat: all three models**, as values of `combat.model`:
  - `targets`: the attacker picks an enemy unit or the opponent; `guard` forces targets;
  - `blocks`: the attacker declares attackers, then the defender assigns blockers (decisions interleave mid-turn);
  - `lanes`: units sit in lanes and fight the unit across; placement matters.
- **Resources: resource cards in the deck, any card as a resource, and coloured resources** (the user's picks). These are independent knobs, not one enum. An automatic gain per turn (default 0) is kept as a numeric knob, because it is the zero-variance baseline the other systems are compared against.
- **First card pool:** a generic sample pool of original cards in three archetypes (aggro, midrange, control), replaceable in the ruleset editor.
- **Split.** M3a is the engine and play (below). M3b is decks and the meta: seat-swapped matchups, matchup matrix, Nash meta, card impact and the ban test. M3c is search over decks and cards: a curve-aware deck generator, evolutionary deck search and rebalance search. M3c may share M4's search machinery.

**M3a design** (my choices; change them in the ruleset schema, not in code):
- **The ruleset is self-contained JSON.** It holds the knobs, `cards` (a record keyed by unique card name), `decks` (a record of deck name → {card: count}) and `seats` (the deck each seat plays). A matchup is then a `set` patch on `seats`, and card stats are knobs the experiment builder lists automatically (`cards.Brute.attack`).
- **Card effects are flat objects**, `{ on, do, amount, target, … , if }`, not nested unions. The generated form edits them without new UI code, and an LLM (M4) can emit them as data. `do` is one of damage, heal, draw, discard, gainResource, summon, buff, destroy, bounce and grant. `target` is a selector: self, opponent, this, chosen…, random…, all…, or lane-relative. `on` is one of play, death, turnStart, turnEnd and attack. An optional `if` holds a count condition, and an optional `per` scales the amount by a count. At most one *chosen* selector per card, on play only: the target is part of the play move. Random selectors are chance nodes.
- **Keywords:** guard, haste, evasive, ranged, lifesteal, lethal, shield, overflow, defender. Each is defined per combat model in the schema descriptions.
- **Chance and hidden information.** Each draw is one chance ply over the deck's remaining cards, weighted by count (a deck is a multiset, so there is no order to hide). Bots assume **open decklists**: an observation merges the opponent's hand and deck into one multiset, which is public information. `determinize` deals the hand back out of that multiset.
- **One step queue drives everything:** opening draws, mulligan decisions, turn start, triggers, random targets. The head step decides the actor: chance, a player's pending decision, or else the active player's main phase. So every random choice is a chance node, and no randomness happens inside `applyMove`.
- **Move texts name units by board slot** (`attack Brute#2 > P2`). Identical units and identical hand cards are offered once each. This is a pure branching cut: the game is unchanged.
- **App:** `ZonesView` cards may be a `CardFace` (name, cost, stats, text, state), and zones may be `slots` (lanes, where `null` = empty). `MoveAnchors` gets `targets`: the cards clicked, in order, after `card`. Play resolves clicks by prefix, and the conformance test reaches every anchored move by clicking.
- **Bots:** ISMCTS is the main agent (quickCheck). Alpha-beta counts plies, and turns are many plies (warning 12).

*M3a done when:* every preset runs through `sim`/`sweep` and plays in the app by clicking. ISMCTS beats greedy beats random on the ladder. Each combat model and resource system has a preset and a first measured comparison (`experiments/duel-rules.json`).

### M3r: Real games as a check on the tool (in progress: parts 1a and 1b built, see "Where we are"; next the user plays the pair of part 1b, then part 1c)

The user's idea (2026-12-22): run the cards of the top 20 decks of two real formats, Pauper (Magic: The Gathering) and Silver Age (Flesh and Blood), and see whether the tool's insights match what happens when people play them.

**What is known about the real games** (collected 2026-12-22; snapshots and the scripts that made them are in `results/reference/`):

| | Pauper | Silver Age |
|---|---|---|
| Real results | 14,763 tournament matches between named decks, 1 Jan to 13 Jul 2026 (71,195 matches since March 2024; collection has stopped) | 18,113 online games, 22 Nov to 21 Dec 2026 (a rolling 30 days) |
| Format | best of three, with sideboards | single games |
| Top-20 matchups with data | 190 of 190, median 32 matches | 190 of 190, median 34 games |
| Clearly not 50–50 (95% each, so about 10 by chance) | 46 | 65 |
| Overall win rates of the top 20 | 46–54% | 37–65% |
| Spread of the true matchup win rates in single games (SD) | 6.7 points (9.7 per best-of-three match) | 12.5 points |
| Best correlation any prediction can reach (the real data is noisy) | 0.83 | 0.84 |
| Decklists found | 18 of 20, from events of 1–9 July 2026, so lists and results match (not yet Cawgates and Gruul Eldrazi Stompy) | 20 of 20, the first-listed online list per hero (6–44 games each that week) |
| Distinct cards | 216 in main decks, 256 with sideboards | 362 names, 430 counting each pitch colour; 355 of the 430 belong to one hero, and 30 are too new for the open card dataset |
| Cheapest eight decks | 84 cards, 28 matchups, 2,019 real matches | 142 card names, 28 matchups, 1,201 real games |

- **Pauper tests matchups, not "which deck is strongest"**: its decks are all close to 50% overall. Silver Age tests both: Zane wins 65% of all games, far outside the brief's 40–60% band, so one plain question is whether the tool would have flagged that hero.
- **Compare single games with single games.** Our bots play single games, and best-of-three matches exaggerate an advantage: Mono Blue Terror wins 69% of 280 matches against Mono Red Madness, but 61% of the single games. The Pauper data has both counts.
- **The bar is high.** Our two kinds of bot differ by up to 11 points on a deck's score. That is more than Pauper's real matchups typically differ from 50% and close to Silver Age's, so Silver Age is the clearer test. The tool may fail, and that is worth knowing.
- **The tool should flag two of the first eight Silver Age decks** (Bravo, Kayo, Hala, Olympia, Zane, Florian, Blaze, Kano). Against the other seven, equally weighted, Zane wins 63% (±4) and Bravo 33% (±5), both outside the brief's 40–60% band. The other six score 40–58%.
- **Bans are a test too.** Pauper's data spans real bans (31 March 2025, 10 November 2025, 29 June 2026), so ban tests can be compared with what actually happened.
- **Rules needed** (approximate, from patterns in the card texts). Pauper: triggers and lands in all 18 decks, alternative costs in 17, activated abilities and the graveyard in 16, instant-speed play in 15, ongoing effects in 11. `duel` has triggers and coloured resource cards but none of the other five. Silver Age is a different kind of game (cards double as payment and defence, attacks come in chains, equipment); 43 of its 55 keywords belong to one or two heroes. `duel` can't be stretched to either game by settings: its keywords, triggers and combat models are code.
- **Existing engines.** Forge (Magic; GPL-3.0, Java 17+) runs bot games from the command line and lacks only 46 of 32,479 cards. Its own wiki calls its AI best with aggro and midrange, poor to OK with control and pretty bad with most combo decks. Talishar (Flesh and Blood; GPL-3.0, PHP) has bot code, but no documented way to run games without a browser. This PC has Java 8 only, and drive C: has 10 GB free (D: 168 GB).
- **Data rules.** No player names. Card data, decklists and real results stay out of git and out of the app unless the user decides otherwise. mtgdecks.net and fabtcg.com refuse automated access and MTGGoldfish excludes AI crawlers, so none of them is used.
- **Fix the pass marks before simulating.** The design proposes them (stage 3): predictions fit the real matchups better than 95% of random shufflings of the decks, at least 9 of the 11 clearly lopsided matchups called the right way, and both kinds of bot pass. A goldfish race is reported next to them as the simple baseline.

**Approaches.** The user chose (D) on 2026-12-22. (A) our own engine for both games, card by card; (B) existing engines only; (C) Forge first for Pauper, as a quick check of the idea with every card already working; then our own engine in batches of about eight decks, Silver Age first (single games, larger real differences, results that refresh every day), then Pauper; (D, the user's idea, **chosen**) one engine for both games, driven by settings files. The design, with its stages, pass marks and simplifications: [docs/superpowers/specs/2026-12-22-one-battle-engine-design.md](docs/superpowers/specs/2026-12-22-one-battle-engine-design.md).

**Why one engine looks feasible** (counted 2026-12-22 with the scripts in `results/reference/building-blocks/`; approximate, and nothing has been built or run):

- **Shared skeleton.** Both rulebooks are built from zones, a stack that players can respond to, costs, counters, triggered, activated, ongoing and replacement effects, and combat in steps. A comparison of ten card games, these two included, also finds "sufficient common structure" (Vieira, Tavares and Chaimowicz 2024).
- **Magic.** By the type names in Forge's card files, the 18 Pauper main decks use about 60 building blocks (plus 36 keywords). Of 353 random other Pauper-legal cards, 77% [72–81] need no further block; with about 100 blocks it is about 90%. Today's `duel` could express about 20% of those cards and 8% of the deck cards.
- **Flesh and Blood.** 60 random Silver Age cards, coded by hand from their texts: 30 need only blocks the Magic decks already use. The other 30 add 14 blocks, 11 of them in the first 30 cards and 3 in the next 30. Most common: "your next attack this turn", "when this defends", attacks as abilities, transforming.
- **Paper test of the format** (`format-test.mjs`, `rules-test.mjs`). 128 cards from eight real decks, both games' rules, all 38 `duel` cards and its five presets can be written with one list of 94 blocks. The first four decks need 71 and the next four add 5, 7, 5 and 1. The script checks that every word is on the list, not that an engine plays it correctly.
- **Shape of (D).** A game is a folder: a rules file plus card and deck files, edited in forms or by hand. No card-specific code: a card that doesn't fit gets a general block that users can use too. Today's `duel` becomes a third set of settings and must reproduce its current results.
- **Limits.** A truly new kind of mechanic still needs a programmer to add a block. Response windows add decisions, so speed must be measured early. Bots can't rely on game-specific tricks.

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
| Flags vs findings | made (M1b) | Brief bands + Holm-corrected tests flag; automatic fresh-seed confirmation (Holm) makes a finding |
| Drama signal | made (M1b) | Calibrated win probability from the agent's search value (logistic per variant × strength) |
| Rating model | made (M1b) | Bradley–Terry (MM), draws = ½, one-draw prior per pair, bootstrap CIs |
| Replay format | made (M1c) | Replay records by matching `moveToString` against legal moves (requires unique move strings per state; conformance-tested), not by stored move indices |
| Board display | made (M1c) | `Game.view()` returns JSON view data (`grid` first); the page draws it with no family code; text `render()` is the fallback |
| Exact ground truth | made (M1d) | Generic solver over `Game` + `stateKey` (alpha-beta with memoised bounds, expectimax); also the `perfect` agent |
| Hidden-information agent | made (M1d) | Single-observer ISMCTS keyed by move text; `observe` must not leak (tested) |
| Deals | made (M1d) | One chance ply per card; duplicate deals via shared seeds across seat rotations |
| Luck | made (M1d) | Recorded per chance ply at play time: evaluated value minus expectation over outcomes |
| N-player seat balance | made (M1d) | Mean normalised result per seat (0.5 = fair for any N); first-player share only for two sides |
| UI framework | made (M2) | React + TypeScript; Vite in middleware mode inside the Node server (one port, no build step) |
| App storage | made (M2) | Plain JSON files in the repo through a local API server (rulesets/, experiments/, briefs/, playtests/); no IndexedDB |
| Sweeps from the app | made (M2) | The `sweep` CLI as a child process with an IPC "stop"; one at a time; same `results/` files as the CLI |
| Click-to-move | made (M2) | Optional `Game.moveAnchors(s, m)` (from/to cells or a card), conformance-tested over every preset; move list as fallback |
| Hidden info in Play | made (M2) | `view(s, last, viewer)` hides what the viewer can't see (tested across determinizations); chance texts hidden from the log |
| Card game scope | made (M3, with the user) | `duel` captures a space of TCG rules: three combat models and independent resource knobs, not one game |
| Card data | made (M3a) | Self-contained ruleset: `cards` record + `decks` + `seats`; flat effect objects `{on, do, amount, target, …, if, per}`; no card-specific code |
| Card engine flow | made (M3a) | One step queue in the state; its head decides the actor (chance / pending decision / main phase); triggers resolve depth-first |
| Card hidden info | made (M3a) | Deck = multiset (draw = chance ply weighted by copies); bots assume open decklists (opponent hand + deck merged in observations) |
| Multi-click moves | made (M3a) | `MoveAnchors.targets` after `card`; Play resolves clicks by prefix (`clickOnCard`) |
| Measuring without trusting the bots | made (2026-12-18, with the user) | Adopt docs/measurement-strategy.md: analyse, solve, measure the bots, then simulate to confirm. Phase A before M3b |
| Chance streams | made (phase A6) | One stream per `chanceKey` (a player's draws, a player's dice), so a seed fixes each player's luck whatever path the game takes; replicates keep the chance and refresh the players' randomness |
| Luck measures | made (phase A6) | `luckShare` = intraclass correlation over chance seeds in self-play replicates (per strength); `duplicateLuck` = the same over duplicate skill seatings (luck vs the skill gap; meaningful for deterministic players). Jackknife pseudo-values per seed, so the generic mean tests apply |
| Meta measurement | made (M3b) | Every pair of decks on shared seeds, both seatings per seed, at every self-play strength; matchup = per-seed mean of the two seatings |
| Meta equilibrium | made (M3b) | Maximum-entropy Nash (limit of the logit equilibrium); diversity = exp(entropy); intervals from a bootstrap over seeds |
| Card impact | made (M3b) | Opening-deal effect (causal: stratified by opponent and seat) kept apart from seen/played associations; a hypothesis generator only |
| Ban test | made (M3b) | A family transform (`banCard`, vanilla replacement by default) as an experiment axis; the deck's field score vs the baseline, paired by seed, is the test |
| Evidence grades | made (phase A1) | A exact · B predicted and confirmed · C confirmed and stable across strengths · D hypothesis. Game values need the two strongest strengths to agree (TOST, ±5 points / ±10%); player-relative metrics need to hold at every strength |
| Checking the tool against reality | made (2026-12-22, with the user) | Run real cards from two formats, Pauper and Silver Age, and compare with real results (M3r), before M3c and before a game of the user's own |
| Card battle engine | made (2026-12-22, with the user) | One engine for two-player card battles (new family `battle`), driven by settings files people can edit; Magic, Flesh and Blood and today's `duel` become settings. Design and stage 1 plan approved 2026-12-22; tasks 1–14 are built, next the user's trial |
| Search settings per game | made (2026-12-22, Task 11) | A game may suggest its own rollout depth and exploration (`Game.search`); numbers in the agent spec win. Chosen for `battle` because 20 random moves before each estimate drowned the differences between moves: ismcts100 lost to greedy (41% [37–45] over 600 games) and beat it with the hint (57% [51–64] over 200). Tuned on one pair of decks, so check it on the real pairs (Tasks 19 and 24–25) |
| What to park | made (2026-12-22, with the user) | M5, M6, the mechanics vocabulary and phase B (except the earliest possible win) wait until a design needs them |

## Warnings

1. **Bot quality caps every result.** Hidden information and huge action spaces (TCGs, euros) make generic bots much weaker. Cross-check with two agents, report agent strength (ladder/Elo), and keep humans in the loop.
2. **Bots can create or hide rule effects.** Fixed-depth search is not equally strong under different rules. Capture-the-king needs an extra ply to see a forced win: 41% vs 13% draws at depth 2, but 25% vs 27% at depth 3. Stalemate almost never occurs at depth 2. Compare rules at two or more strengths before attributing an effect.
3. **Multiple comparisons.** Sweeps test many variants; some will look significant by chance. Sweeps now confirm automatically (M1b). Don't report results from `--no-confirm` runs or "watch" statuses as findings.
4. **"Fun" isn't directly measurable.** Metrics are proxies. Human telemetry (M2) is how we learn which ones track enjoyment.
5. **Generality has a cost.** Generalize the core early (M1a, cheap now), then add families one at a time, driven by your design needs. Avoid building a framework that never explores anything.
6. **Some game types simulate poorly**: negotiation/trading, social deduction, real-time/dexterity, legacy. Proposed out of scope ([docs/game-types.md](docs/game-types.md)).
7. **Compute grows fast.** Grids multiply (5 axes × 4 values = 1,024 variants). Smarter search (M4) and adaptive sampling (M1b) matter more than raw speed.
8. **Licensing.** Fairy-Stockfish is GPL. Fine as a separate local process; bundling its WASM build into a distributed app carries GPL obligations. Probe games stay generic.
9. **LLM-proposed rules can be plausible but broken.** LLMs must only emit schema-validated data (never code), and every proposal passes conformance tests before it is simulated.
10. **N-player balance isn't just win rate.** Bots don't model alliances or table politics. Kingmaking metrics flag the *possibility* only.
11. **Flaky test runner (seen 2026-12-13).** vitest 5.1.2 sometimes fails every suite, a one-line test included, with "Cannot read properties of undefined (reading 'config')" at the first `describe`. That is a runner problem, not a code bug. Clearing `node_modules/.vitest-cache` did not fix it at once. A run with an explicit pool (`npx vitest run --pool=forks`) passed, and default runs passed afterwards. **Reproduced (M1c):** runs that select files (`npx vitest run watch`) fail every time when Node's working directory has a lower-case drive letter (`c:\…`, as VS Code's terminal gives) and pass every time from `C:\…`. The full `npm test` passes from either. Workaround: `cd C:/Users/...` (upper case) before single-file runs. **Seen again 2026-12-19:** from Git Bash (`cd /c/...` gives `c:\…`) the full `npm test` failed every suite too; from PowerShell after `Set-Location C:\Users\…` it passed. Run vitest from an upper-case drive.

12. **Search depth counts plies, not turns (seen 2026-12-14).** With multi-stone turns (`lines` stonesPerTurn 2) or split dice (`race`), abN's N levels can all be one player's own sub-moves. ab2 then never sees a reply and plays worse than ab1. Use odd and even depths, compare with ISMCTS, or add turn-based depth (M1d follow-up 3).
13. **Depth parity.** In `lines`, even- and odd-depth alpha-beta disagree about which seat is favoured (drop 6x5: 29% at ab2, 98% at ab3). Measure seat bias at two adjacent depths, and against the solver where a board is small enough.
14. **Stopping the app server on Windows (seen 2026-12-14).** Killing the `npm run app` wrapper (e.g. a background task) can leave its child, `node … src/cli/app.ts`, running and holding port 5178. A new server then fails with EADDRINUSE. Find the process with `netstat -ano | findstr :5178` and stop that PID. Stopping with Ctrl+C in the terminal closes it cleanly.
15. **vitest needs `vitest.config.ts`.** Without it vitest uses `vite.config.ts`, whose root is `src/app`, and finds no tests.

## Open questions (answers change the order of work)

1. **Which family matters most after chess-likes?** *Answered (2026-12-13): TCG-style card games.* M3 (`duel`) comes right after M2.
2. **What is the target game's likely shape?** *Answered (2026-12-13): a card game / TCG-style duel.* The user still chose M2 (the app) first.
3. **Who authors rulesets?** *Answered (2026-12-13): the user, a programmer and game designer, ideally without needing Claude.* The goal is a robust system that tests rule systems quickly and flags balance problems early, so human playtesting is spent on what matters. So: editors with validation, readable errors, and a data-only card-effect vocabulary in M3.
4. **Final game's play mode** (hot-seat, online, solo vs AI)? It affects which metrics matter (e.g. bot difficulty curves for solo).
5. **Compute budget:** local only (24 cores), or are cloud CPU runs acceptable for large sweeps?
6. **Results sharing:** local files only, or shareable with collaborators/playtesters?
7. **LLM-in-the-loop (M4):** should the tool call an LLM API to propose variants (costs money per run), or keep LLM use to interactive sessions like this one?
8. ~~**Measurement strategy:** adopt docs/measurement-strategy.md and do its phase A before M3b?~~ **Decided 2026-12-18: yes** (see "Pick up here").
9. **Mechanics vocabulary** (parked 2026-12-22, see the strategic review): adopt [docs/mechanics-vocabulary.md](docs/mechanics-vocabulary.md)? Include content mechanics (duel keywords and effects, chess piece movement)? Our own 14 categories, or a published taxonomy's? When (it is labels only, so it doesn't have to come before M3b)? Its §8 has a recommendation for each.
10. **The skirmish pool is unbalanced** (M3b: midrange overpowered, swarm underpowered, both grade C). Rebalance it by hand now, or keep it as the before/after test case for M3c's rebalance search? *Recommendation: keep it for M3c.* A known, confirmed imbalance is the best check that rebalance search works.
11. **M3b design review.** M3b was built in an auto-mode session without the user's input. Its choices (seat-swapped duplicates, maximum-entropy Nash, equally weighted field score, default bands 30–70% and 40–60%, vanilla ban replacement) are listed under "M3b design" in "Where we are".
12. ~~**M3r approach and content rule?**~~ **Decided 2026-12-22:** approach D (one engine, settings files), its design, and an exception to CLAUDE.md's content rule for real cards as local test data (git-ignored, never committed or shipped).

## Sources (beyond docs/research.md, docs/game-types.md and docs/measurement-strategy.md)

- Strategic review: [RuleSmith (2026)](https://arxiv.org/html/2602.06232v1), a cheap rule search with LLM players, whose authors warn that its balance may not carry over to people; [People use fast and flat simulation to reason about new games](https://arxiv.org/html/2510.11503v2), over 1,000 people and 121 board games: a shallow simulated player matched people's expectations better than an expert one; [Mortar (2026)](https://arxiv.org/html/2601.00105), mechanics written by an LLM and scored by whether stronger agents win more
- M3r, real results: [Pauper match data](https://fnpavel.github.io/pauperdata) (MTGO data gathered by Kirblinxy); [Silver Age matchups](https://www.fabtcgmeta.com/en/matchups/sage/) (Talishar games recorded by FAB Insights)
- M3r, decks and cards: [official MTGO decklists](https://www.mtgo.com/decklists); [Scryfall API](https://scryfall.com/docs/api); [open Flesh and Blood card dataset](https://github.com/the-fab-cube/flesh-and-blood-cards); [Flesh and Blood tournament rules, Silver Age in §7.4](https://rules.fabtcg.com/txt/latest/en-fab-trp.txt)
- M3r, engines: [Forge](https://github.com/Card-Forge/forge) and its [AI wiki page](https://github.com/Card-Forge/forge/wiki/ai); [Talishar](https://github.com/Talishar/Talishar)
- M3r, one engine for both games: [A Taxonomy of Collectible Card Games from a Game-Playing AI Perspective (2024)](https://arxiv.org/html/2410.06299v1); [Flesh and Blood comprehensive rules](https://rules.fabtcg.com/txt/latest/en-fab-cr.txt)
- [Lantz et al., Depth in Strategic Games (2017)](https://researchr.org/publication/LantzIJNT17); [Stephenson et al., Game Complexity vs Strategic Depth (2019)](https://www.um.edu.mt/library/oar/bitstream/123456789/82108/1/Game_Complexity_vs_Strategic_Depth_2019.pdf)
- [GAVEL: Generating Games via Evolution and Language Models (NeurIPS 2024)](https://arxiv.org/abs/2407.09388)
- [GNU Backgammon luck analysis](https://www.gnu.org/software/gnubg/manual/html_node/Luck-analysis.html)
- [Ludii metrics talk](https://ludii.games/TalksWorkshop/Metrics.pdf); [Evolutionary Tabletop Game Design: Risk case study (drama and lead-change definitions)](https://arxiv.org/pdf/2310.20008)
