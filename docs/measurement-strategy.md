# Measuring rules without trusting the bots

*Proposal, 2026-12-18. Adopted the same day. Phase A (§7) was done 2026-12-18 to 2026-12-19; status in §8.* Background: [research.md](research.md) (prior work, pitfalls), [plan.md](../plan.md) (roadmap).

## Summary

Every number the tool reports today comes from one instrument: self-play by heuristic bots. So every number is a property of *rules + bots*, and the bots' error is unknown and differs between variants. The statistics (CIs, Holm, fresh-seed confirmation) protect against noise, not against this bias: a confirmation run replays the same bots, so a bot artifact confirms perfectly.

The proposal inverts the pipeline:
1. compute what the rules alone determine;
2. solve exactly what is small enough;
3. measure the bots' error instead of assuming it is small;
4. use self-play to *confirm predictions*, not to discover everything.

```
ruleset ─► 1 Analyse      profiles, trace queries, theorems        milliseconds     no play
        ─► 2 Solve        miniatures, endgames, relaxations        seconds–minutes  exact
        ─► 3 Check bots   error against exact values, convergence  minutes          measures the instrument
        ─► 4 Simulate     test the predictions, targeted variants  minutes–hours    confirms
                          ▼
        findings with evidence grades: A exact · B predicted and confirmed · C converged simulation · D bot-limited
```

Two checks made while writing this (§6) show that layers 1 and 2 already answer questions this repo asked its bots:
- **Race without hitting, solved exactly at full size.** The first mover wins **62.1%** (split dice) or **62.0%** (summed dice). The sweep measured 63–66% over 3,600 games. The exact computation takes a few seconds, uses no bots and has no error bar.
- **Resource cards, exact draw odds.** The default first-player compensation doubles the second player's chance of being on curve at turn 4 (44% vs 21%). That predicts the direction and the ordering of the seat bias that `duel-compensation` measured with bots.

**Recommendation:** do phase A (§7) before M3b. M3b's matchup matrix and Nash meta would otherwise inherit the duel bot's biases, matchup by matchup.

## 1. What is wrong, precisely

The bots have distorted a result in every family so far:

| Where | What the bots did | What it looked like |
|---|---|---|
| chesslike, capture-the-king | ab2 needs one more ply to see a forced king capture | 41% vs 13% draws; at ab3, 25% vs 27% |
| chesslike, ab3 | shuffles won positions until the no-progress rule ends the game | "pawn double-step cuts draws from 32% to 7%" (likely a bot effect) |
| chesslike, stalemate rule | depth 2 almost never reaches stalemate | "the rule has no effect" |
| lines, drop 6x5, k = 4 | even and odd depths disagree | first-player share 29% (ab2), 98% (ab3), 39% (ab4) |
| lines, 2 stones per turn | ab2 searches only its own two stones | ab2 ranks below ab1; second player wins 87% |
| duel, during M3a | greedy's evaluator undervalued resources; every draw was valued alike | greedy lost 100% to random; recorded luck was 0 |
| duel, resource cards | ISMCTS rollouts end turns at random | skill gradient of only 54–60%: rules or bots? (still open) |

Three things follow:
1. **More games don't fix bias.** Confirmation, Holm correction and adaptive sampling shrink noise. A 10-point bias is reported with a tight CI.
2. **Two strengths reveal a bias but don't remove it.** "Holds only at ab2" says the result is unreliable. It doesn't say what the true value is.
3. **The evaluator is part of every measurement.** Search uses it, the luck metric (`chanceLuck`) scores chance outcomes with it, and the drama calibration is fitted on the bots' search values.

This is the field's standard practice, weakness included. GAVEL (2024) scores a game's depth as how often MCTS beats random play, and recent balancing tools use win-rate gaps from simulated play.

## 2. Three kinds of number

The dependence on bots is a defect for two kinds of number. For the third kind, it is the answer.

| Kind | Defined by | Examples | Right instrument | Needs a player model? |
|---|---|---|---|---|
| **Rule properties** | the rules alone | branching and length bounds, symmetry, piece mobility, whether a rule situation is reachable, resource-screw odds, winning lines, inert knobs, earliest possible win | compute: static analysis, exact probability, bounded search | no |
| **Game-theoretic values** | optimal play | seat advantage, forced win or draw, mating potential, dominated cards or options, value of a tempo, equilibrium meta | solve exactly (small instances, endgames, relaxations), prove (theorems); otherwise estimate with a *measured* bot error | no; bots only estimate them |
| **Player-relative** | play by fallible players | drama (lead changes, comebacks, mop-up), skill gradient, skill-chain depth, luck share, learnability | simulate at an explicit, measured skill level; report curves; anchor with playtests | yes, by definition |

Consequences:
- **Drama needs fallible players.** In a deterministic perfect-information game the game-theoretic value never changes along optimal play: every optimal move keeps it. So lead changes and comebacks exist only because players err. In games with chance, the dice also move the value, and that part can be computed exactly on small instances, along optimal play. Rules can also force lead changes in score: Catch-Up was designed so a lead can't be kept past one turn, and its outcomes were established by backward induction, not self-play (Isaksen et al. 2015).
- **Luck share depends on skill.** Goodman, Perez-Liebana and Lucas (2025) varied agent skill over two orders of magnitude in 15 tabletop games. Stronger agents exploited good luck and limited the damage of bad luck. Duersch et al. (2020) and Gilbert & Wells (2019) also define luck relative to a population of players. So luck is reported as a curve over skill, never as one number.

Every reported number should carry its kind and how it was obtained:
- **exact**: computed or solved;
- **bound**: a proved range;
- **model**: an analysis with stated assumptions;
- **simulation**: bots, with the strength.

## 3. Layer 1: analyse the rules (no play)

### P1. Rule profiles

Each family gets a pure function, `profile(rules)`. It runs on every edit in the ruleset editor, next to validation. Each entry has a value, its kind, its method, its assumptions and, optionally, a prediction for a metric.

- **duel**:
  - resource development per seat and compensation setting (exact, hypergeometric; §6);
  - castability of each card on its own turn, the deck-maths card players use for colour requirements;
  - mana curve;
  - a card cost model: fit cost on attack, health, keywords and effects across the pool, and list outliers as candidates for M3b's ban test;
  - lint for inert combinations (guard under blocks or lanes, defender with haste…);
  - the goldfish clock: turns to beat a passive opponent, per deck, as a distribution.
- **chesslike**:
  - what `npm run pieces` already computes (mobility, estimated value);
  - colour-binding, reachability, forward/backward asymmetry, army symmetry;
  - a check of the evaluator's piece values against these.
- **lines**: winning lines and their sizes, and which theorems apply (P3).
- **race**: without interaction, every race number is exact at full size (P4): expected length, length distribution, first-mover share.
- **tricks**: deal statistics (voids, trump length, high cards per seat).

Precedent: Ludii splits its ~500 game concepts into "compilation" concepts, computed from the game description alone, and "playout" concepts, which need game traces (Piette et al. 2021; Stephenson et al. 2023).

### P2. Trace queries: "can X happen, and how early?"

Bounded search over the `Game` interface answers *existence* questions. Chance is resolved in the searcher's favour (best case) or against it (worst case). Examples:
- **Earliest possible win** per seat and deck, e.g. "midrange can win on its turn 5 with perfect draws against a passive opponent". This flags degenerate combos before any self-play.
- **Loops and unbounded games**, e.g. the duel effect-loop guard firing.
- **Reachability of rule situations**: is stalemate reachable at all within N plies? Can a lane rule ever matter?

A trace that is found proves something can happen. "Not found within bounds" proves only that. BIPED and Ludocore answered this kind of design question with logic programming (Smith, Nelson & Mateas 2009, 2010). Here it is a plain search through `Game`, with `stateKey` to merge positions.

### P3. Theorems as automatic checks

The profile states which theorems hold for a ruleset. Any simulation result that contradicts one is flagged as a bot artifact automatically.
- **Strategy stealing** (a symmetric game in which an extra move never hurts): the first player at least draws. In `lines` it holds with no gravity, one stone per turn, overlines winning, no misère and no pie rule. It fails with gravity, where an extra stone can lose a zugzwang.
- **Pie rule**: at optimal play the first player's result is at most ½. They get the maximum over openings of min(v, 1 − v).
- **Erdős–Selfridge** (no gravity): if the sum over winning lines of 2^−k is below ½, the second player can block every line, so the first player cannot win. Beck's biased version covers several stones per turn.
- **Pairing strategy**: suppose every winning line can be given two cells of its own, disjoint from the cells given to other lines. Then the second player draws by always answering in the same pair. Finding such pairs is a small flow problem.
- **No decisions that matter**: if every legal move leads to the same outcome distribution (one token, summed dice, no interaction), the skill gradient is exactly 50%.
- **Identities**: mean seat results sum to a constant; seat-swapped duplicate pairs cancel the seat effect.

## 4. Layer 2: solve exactly what is small

### P4. Miniatures, endgames and relaxations

The exact solver (`src/agents/solver.ts`) already gives ground truth for small `lines` boards and tiny races. This proposition turns it from a test into a measurement layer.

**Miniatures.** Each family gets a `miniature` transform (smaller board, track, deck, hands or life) that the exact tools can solve.
- They give the seat value and draw rate at optimal play, and the effect of each knob at optimal play.
- Trends across sizes are hypotheses for the full size, not findings.
- Precedents: Gardner's 5x5 minichess is weakly solved as a draw (Mhalla & Prost 2013); the dice game Pig was solved by value iteration, and the first player wins 53% at optimal play (Neller & Presser).

**Endgames.** Retrograde tablebases for `chesslike` on the variant's own board: 3–4 pieces, pawnless first, as H.G. Muller's FairyGen does for fairy pieces. On 6x6, 3 pieces is at most ~47k placements per side to move, and 4 pieces ~1.7M. They give:
- each piece's exact mating potential: can king + X force mate against a lone king?
- the depth-to-mate distribution, i.e. how deep a bot must search. Under capture-the-king every win is one ply deeper, which is exactly the M0 artifact;
- exact K+X vs K+Y results, an independent check of the evaluator's piece values. Those come from a rule of thumb (0.4 × mobility), which gives the knight 2.1 on 8x8 where 3 is usual.

**Exact adjudication.** When a game in progress reaches a position the exact tools can solve, end it with its exact value and mark the record. Examples: tablebase material, few empty cells in `lines`, the end of a short race. This removes the most common bot artifact, failed conversions near the end, from every metric. Engine testing adjudicates with tablebases for the same reason. Limit: the ab3 shuffles in mini6 had queens and rooks on the board, far outside any tablebase, so P5 has to cover those.

**Relaxations.** Drop the part that makes the game hard, solve the rest exactly, and read the result as a bound or a model:
- **No interaction.** Each player becomes a single-player problem. This is exact at full size for races without hitting (§6), and gives the goldfish clock for duel.
- **Open information.** Solve the perfect-information version of a hidden-information game per deal, as bridge players do with Haglund's double-dummy solver (DDS).
  - For `tricks` this gives the share of deals that decide the outcome, and the seat advantage under open play.
  - The gap to real play is the value of hidden information.
  - With 3+ players, use the paranoid bound: one player against all the others.
- **Equilibrium on tiny hidden-information games.** CFR (Zinkevich et al. 2007) computes an equilibrium together with its exact exploitability. Later, and only for tiny `tricks` and `duel` instances.

**What this needs:**
- `stateKey` for chesslike, tricks and duel (lines and race have it);
- solver variants for cyclic games: retrograde analysis for chesslike, value iteration for chance games with hitting;
- team support in the solver, for two-team tricks.

## 5. Layer 3: measure the instrument, then simulate

### P5. Bot error and convergence

Stop assuming the bots are good enough: measure it, per variant and strength.
- **Convergence test.** For each metric and variant, test whether the two strongest strengths agree within a tolerance (an equivalence test, TOST). If they don't, the result is "bot-limited". For sweeps that already run two strengths, this is analysis only. Three adjacent rungs are better, including both depth parities for alpha-beta.
- **Error audit.** Sample positions from the sweep's own games that the exact tools can solve, and measure how often each bot's move loses value, and how much.
  - Where nothing can be solved, use a reference search at 4–8× the budget on the sampled positions. One deep search per position is far cheaper than playing whole games at that strength.
  - This is Regan & Haworth's "intrinsic rating" (move quality judged against a much stronger reference), with exact values where possible.
- **Compare rules at matched skill, not matched depth.** ab2 is not the same player under checkmate and under capture-the-king. Report metrics against the measured error rate (the *skill unit*) and compare variants at equal error.
- **Exploit search (later).** Run a best-response search against a fixed bot. The bot's policy becomes part of the environment, so this is single-agent planning. If a simple policy (rush, hoard) beats the bot, either the bot is exploitable or the game has a dominant strategy; both are worth knowing. Precedent: local best response gives cheap lower bounds on how exploitable poker bots are (Lisý & Bowling 2017).
- **When to trust ISMCTS at all.** For hidden-information families, Long et al. (2010) measured game-tree properties (leaf correlation, disambiguation) that predict when determinization-based search, like our ISMCTS, plays well. That gives a cheap per-variant diagnostic.

### P6. Luck and skill from the experimental design

The luck metric depends on the evaluator: duel's luck read 0 until the evaluator was fixed. Separate luck by how games are paired instead.
- **True duplicate chance.** Today one sequential stream feeds every chance node. Key the stream by (seat, draw number) and (roll number) instead, so a seed fixes each player's draws and dice whatever path the game takes. The share of outcome variance explained by the seed (the intraclass correlation) is then the luck share at that strength. Goodman et al. (2025) also sample random seeds to separate randomness from skill.
- **Luck-equalised twin.** Where seats are symmetric, a transform gives both players the same chance sequence (mirror deals, shared dice).
  - The skill gradient of the twin minus that of the game is what chance takes away.
  - It can be read as Duersch et al.'s "coin-flip equivalent": the game plays like its twin with a share f of games replaced by coin flips, where f = (s_twin − s) / (s_twin − ½) and s is the strong player's score against the weak one.
- Always reported as a curve over strength.

### P7. Rule activation: how often does a rule change anything?

A generic probe for any knob change A → B:
1. Play games under rules A, with any policy (random play included).
2. At every visited state, compare the legal moves and the successor states under rules B (by `stateKey`, or `view` where a family has none).
3. Report the share of states, and of games, where rule B makes any difference.

Reading the result:
- **Exactly 0**: the knob is inert in this configuration. Guard under blocks or lanes would have been found at once.
- **Small**: the rule matters only in rare situations. A large outcome effect from a rule that activates in 0.5% of games is a red flag. This is not a strict bound, because a searching bot reacts to rules it sees ahead.
- **With exact values or the evaluator**: the value at stake when the rule activates.

This is a state-level version of Jaffe et al.'s restricted play. It would have explained "the stalemate rule changed nothing" in one run: how often is stalemate even reachable?

### P8. Predict, then confirm

**Predictions.** Profiles and exact results attach predictions to metrics: a value or an interval, with its assumptions. The sweep tests them, and the report shows prediction against measurement.
- A confirmed prediction is the strongest kind of simulation result.
- A failed prediction is information too: the model misses something (interaction, skill), and the mismatch says where to look.

**Targeted simulation.** Simulate only the variants whose prediction is uncertain or close to a brief band edge, not the whole grid. This is active learning for playtesting (Zook, Fruchter & Riedl 2014), and it merges into M4.

**Evidence grades** in every report and brief check:
- **A**: exact or proved (solver, theorem, exact probability).
- **B**: an analysis predicted it, and simulation confirmed it at two or more strengths.
- **C**: simulation only, confirmed on fresh seeds *and* converged across strengths (or compared at matched skill).
- **D**: simulation only and not converged, or contradicted by a theorem. This is a hypothesis (a "watch"), never a finding.

### P9. Player-relative metrics as skill curves

Drama, depth and luck are reported against P5's skill unit, from weak to strong, never as one number. A rule effect that holds along the whole curve is robust. One that flips is skill-dependent, which is itself design information: a game that turns drawish with mastery, for example. Human playtests place real players on the same curve (M2 follow-up 1: ratings against metrics).

## 6. Two checks made while writing this

### Race without hitting

First a script, now the race family's profile (§8, phase A3): `npm run profile -- --family race --rules race24 --set '{"hitting":false}'`.

Without hitting or blockades the players never interact, so each player's number of turns T is a single-player problem:
1. Dynamic programming over token positions gives the policy that minimises expected turns.
2. P(first mover wins) = Σ P(T = t) · P(T ≥ t), because the first mover wins ties.

| race24, no hitting | exact | sweep, greedy (300 games / 600 confirmation) | sweep, ab2 (300 / 600) |
|---|---|---|---|
| split dice | **62.1%** | 62.7% / 66.2% [62.3–69.8] | 62.7% / 63.8% [59.9–67.6] |
| summed dice | **62.0%** | 64.0% / 64.5% [60.6–68.2] | 63.0% / 65.0% [61.1–68.7] |

- Sweep numbers are from `baselines/m1d/race-rules.json`; brackets are the confirmation runs' 95% CIs.
- The 8 estimates are not 8 independent checks. Every condition of a sweep uses the same seeds, and without interaction the dice decide most games. So they are effectively two samples: about 63% over 300 games and 65% over 600, both within 1.5 standard errors of the exact 62%. (Shared seeds are right for comparing conditions, but they make conditions poor replicates of each other.)
- The sweep spent 3,600 games; the computation takes a few seconds.
- Expected game length: 11.2 turns (split) and 11.4 (summed).

### Resource cards

Script: `npx tsx scripts/measurement/resource-curve.ts blockade 4`.

The decks are the midrange list plus 14 resource cards, 38 cards in all: the same decks as `blockade` and as the "cards" column of `duel-compensation`. The odds are exact over all draw orders, assuming no mulligan and a resource played whenever one is in hand. Position at each player's own turn 4:

| compensation | on curve P1 / P2 | missed 2+ drops P1 / P2 | resources in play P1 / P2 | measured first-player share (ismcts100 / 400) |
|---|---|---|---|---|
| none | 32% / 32% | 36% / 36% | 2.83 / 2.83 | 66% / 73% |
| first player skips draw | 21% / 32% | 48% / 36% | 2.52 / 2.83 | 41% / 42% |
| second player +1 card | 32% / 44% | 36% / 26% | 2.83 / 3.09 | 40% / 47% |
| both (preset) | 21% / 44% | 48% / 26% | 2.52 / 3.09 | 28–32% |

What it predicts:
- **The ordering the sweep found**, and why: none > skip draw ≈ +1 card > both. With resource cards, compensation works through resource development, and either single card is worth about 0.3 resources by turn 4.
- **Not the size.** That needs a tempo model (P4's goldfish race model) or a sweep.
- **Something no sweep reported: these decks are resource-light.** Even with no compensation, a player has missed two or more resource drops by turn 4 in 36% of games. That fits the luck effect measured with resource cards: the luckier player wins 63–69% of games (confirmed at ismcts100 only). It is a deck-design question, not a bot question.

### How the open duel questions would be answered

- **"Is the low skill gradient with resource cards luck or weak bots?"**
  - Layer 1 already shows a large luck lever in the rules (above).
  - P6 measures the luck share at ismcts100, 400 and 1600 on true duplicate draws.
  - P5 tests whether the gradient converges with budget, and audits ISMCTS on open-hand miniatures.
  - If the luck share stays high at every strength while the gradient has converged, it is the rules. If the gradient keeps rising with budget, it is the bots.
- **"Which compensation is fair for each resource system and combat model?"**
  - P1 and P4 predict the first-player share per setting.
  - The sweep then runs only the settings predicted to be in band, at two strengths, instead of the full compensation × resources × combat grid.
- **M3b's matchup matrix.**
  - A matchup measured by a weak bot is a matchup between two *bot-played* decks. Each cell needs a convergence check, and cells that fail it are marked bot-limited.
  - M3b's Nash meta is an empirical game in Wellman's sense, so it is only as good as the strategies explored (EGTA survey, 2025). The exploit search of P5 is that exploration.
  - Nash averaging (Balduzzi et al. 2018) gives deck ratings that redundant or weak entries can't skew.

## 7. Order of work

Sizes are relative: S = small, M = medium, L = large.

**Phase A (before M3b):**
1. Number kinds and evidence grades in the report, plus the convergence test (P5, P8). Analysis code only; it runs on existing records. **S–M**
2. Duel profile (P1): resource development, castability, cost-model outliers, inert-knob lint, goldfish clock and its seat-share prediction. Shown in the ruleset editor. **M**
3. Race profile (P1, P4): move `race-exact.ts` into the family; exact numbers for races without interaction. **S**
4. Lines theorems and certificates (P3): strategy stealing, the pie bound, Erdős–Selfridge, pairing. **S–M**
5. Rule-activation probe (P7): a CLI and a panel on the Rulesets page. **M**
6. True duplicate chance streams and a luck-share metric (P6). RNG consumption changes, so compare against baselines within CIs. **M**

**Phase B (the exact layer):**
1. Exact adjudication in the runner (P4): `lines` and `race` first. **M**
2. Chesslike retrograde tablebases (P4): mating potential, depth to mate, piece-value checks, adjudication. **L**
3. Error audits on solvable positions and matched-skill comparisons (P5). **M**
4. Open-hand solving: double-dummy for `tricks`, `duel` miniatures. Needs `stateKey` for both. **M–L**
5. Trace queries (P2): earliest win, loops, reachability. **M**

**Phase C (the pipeline; merges with M4):**
1. Predictions in experiments, and prediction-vs-measurement in the report (P8). **M**
2. Targeted simulation around band edges and uncertain predictions (P8). **M**
3. Player-relative metrics as skill curves, anchored by playtests (P9). **M**

**Not now:**
- Per-variant AlphaZero-style training: the most thorough self-play, at very large compute per variant (Tomašev et al. 2020).
- CFR on full-size duel: the game tree is far too large.
- External model checkers such as PRISM-games: they need a separate modelling language, and the `Game` interface plus exact search covers the small cases.
- LLM-played games: noisier and more expensive than our bots, so the opposite of what is needed.

## 8. Status

### Phase A1: number kinds, evidence grades, convergence (done 2026-12-18)

Where it lives:
- `src/analysis/evidence.ts`: number kinds, methods, grades, the convergence test and the grading rules.
- Every metric in `src/analysis/metrics.ts` has a `kind`: `value` (first-player share, seat results, draw rate) or `player` (everything else). The brief may set a `tolerance` per metric.
- `analyzeSweep` adds `convergence` to each variant (the two strongest self-play strengths, metric by metric) and `grade` / `gradeReason` to each finding. It runs on old records: `npm run analyze -- --run <file>`.
- CLI: a "Do A and B agree?" table and a grade line under each finding. App (Runs page): grade chips on findings, a "Findings" tile that counts grade C only, and a strength-agreement table for the selected variant.

Decisions:
- **Tolerance:** 5 points for shares, 10% of the value for counts. The brief can override it per metric (`tolerance` in a band).
- **Converged** = equivalence test (TOST) at the sweep's α, per test. It is not Holm-corrected: it only upgrades a result that already survived two Holm-corrected tests, and per test it keeps the chance of a wrong upgrade at α. **Diverged** = the strengths differ, Holm-corrected across every convergence test of the sweep, like every other discovery claim. Otherwise **unresolved**, with an estimate of the games per strength that would settle it.
- Self-play strengths share seeds, so their samples are positively correlated. The tests treat them as independent, which is conservative.
- **Grades from a sweep:**
  - C: confirmed, and stable across strengths. A game value needs the two strongest strengths to agree (for a difference from the baseline: at the variant and at the baseline). A player-relative metric needs the result confirmed at every strength.
  - D: everything else. One strength, confirmed only at some strengths, strengths that disagree, or not enough games to tell. Skill-test findings stay D: one pair of players can't show whether the gradient changes with stronger players.
  - A and B are not produced by sweeps. They come with exact results (profiles, solvers) and predictions (phase C).
- Median metrics (`lengthMedian`) are not tested; `lengthMean` covers length.

First results on existing runs:
- `duel-compensation` (200 games per strength): 60 of 140 confirmed results reach grade C, all of them player-relative (branching, choice, length, drama). Every seat-bias finding is grade D. ismcts100 and ismcts400 are never shown to agree within 5 points: with 200 games that is impossible even when the estimates match. The "skip draw" variants would need about 850–1,100 games per strength. Without compensation the strengths are 5–8 points apart, so those seat values are still moving with skill.
- `lines-balance`: the first-player share differs between ab2 and ab4 in three of four variants (pie rule with one stone: 80% vs 57%). That is the depth artifact of §1, now reported by the analysis instead of found by reading tables.

### Phase A2: duel profile (done 2026-12-18)

Where it lives:
- `src/core/profile.ts`: the profile format (sections with a kind, a method, assumptions, a table, items and predictions) and `raceOutcome`, the race formula of §6.
- An optional `Family.profile(rules)`. The duel one is `src/games/duel/profile.ts`, about 100–150 ms per preset.
- Shown on the Rulesets page ("Rule profile", 0.9 s after edits settle). In a terminal: `npm run profile -- --family duel --rules blockade [--samples 2000]`.

Sections:
1. **Resource development** (exact). A DP over the cards seen and the resources played per colour, for each seat with its own draws and compensation. It models a mulligan of hands with no resource or nothing but resources. It supersedes `scripts/measurement/resource-curve.ts`, which reproduces §6 without the mulligan.
2. **Castability** (exact): each card on its curve turn and two turns later, playing the card's colours first.
3. **Mana curve** (exact).
4. **Cost model**: a ridge regression over the pool with each card left out. Cards a full cost point away from it are listed; cards with a feature no other card has are not priced. On the sample pool the error is ±1.1 cost, so it is a candidate list only.
5. **Lint** (exact). It found that Sentry's end-of-turn damage to the unit across does nothing outside lanes: four of the five presets carry a control deck with an inert card. It also reports guard under blocks or lanes (M3a follow-up 3), haste without summoning sickness, uncastable colours or costs, and dead resource cards.
6. **Goldfish clock** (model): the real engine with a scripted kill-fast policy against a passive opponent, 300 deals per seat. The two clocks make a race whose first-player share is a prediction for the sweep.

**Check against the sweep.** `scripts/measurement/profile-vs-sweep.ts <run> 600` sets the prediction against `duel-compensation`'s measured first-player share (600 deals per seat; brackets are 95% intervals):

| variant | goldfish | ismcts100 | ismcts400 |
|---|---|---|---|
| both, any card | 43% [39–46] | 35% [28–41] | 31% [25–37] |
| both, resource cards | 33% [30–36] | 32% [26–39] | 28% [22–34] |
| both, steady | 66% [62–69] | 61% [54–67] | 71% [64–76] |
| +1 card, any card | 71% [68–75] | 62% [55–68] | 69% [62–75] |
| +1 card, resource cards | 54% [50–58] | 40% [33–46] | 47% [40–54] |
| +1 card, steady | 71% [68–74] | 79% [72–84] | 74% [67–79] |
| skip draw, any card | 55% [52–59] | 50% [43–57] | 49% [42–56] |
| skip draw, resource cards | 46% [42–50] | 41% [34–48] | 42% [35–49] |
| skip draw, steady | 73% [70–76] | 75% [68–80] | 77% [70–82] |
| none, any card | 81% [78–84] | 76% [70–81] | 81% [75–86] |
| none, resource cards | 65% [62–68] | 66% [59–72] | 73% [66–79] |
| none, steady | 78% [75–81] | 84% [78–88] | 92% [87–95] |

- A model with no bot games and no interaction lands within the ismcts400 interval in 8 of 12 variants. The mean error is about 6 points at both strengths. It reproduces the ordering of the settings within each resource system.
- **The misses say where interaction matters:**
  - Where the second player has extra cards in the hand (+1 card, or both), the model overrates the first player: a card is worth more once players interact.
  - With the steady gain and no compensation, it underrates the first player (78% vs 92%): tempo compounds through the board.
- So for seat balance, the goldfish race is a good first estimate. Sweeps are needed for the interaction part, and they should be pointed at the variants where the model and the band disagree.

### Phase A3: race profile (done 2026-12-18)

Where it lives:
- `src/games/race/profile.ts`. It replaces `scripts/measurement/race-exact.ts`.
- `npm run profile -- --family race --rules race24 [--set '{"hitting":false}'] [--budget N]`. `--set` applies a JSON merge patch, so a variant can be profiled without writing a file.
- `scripts/measurement/profile-vs-sweep.ts <run> [samples]` compares any family's predictions with a saved run, metric by metric. It replaces the duel-only goldfish script and stands in for phase C's prediction-vs-measurement in the report.

Sections:
1. **Interaction and inert rules** (exact):
   - whether the players can affect each other at all: hitting on a cell that isn't safe, or blockades with 2+ tokens;
   - knobs that can never act: hitting with every cell safe, safe cells without hitting, blockades with one token;
   - exact finish with summed dice: the smallest move is the number of dice, so a token on the last cells can never finish.
2. **Dice and track** (exact): bonus-turn and entry odds per roll.
3. **The race** (exact without interaction; a model, hits and blockades ignored, with it):
   - one player's race solved over every multiset of token positions, using the engine's movement rules: entry roll, exact finish, split or summed dice, forced moves, pass rolls, bonus turns;
   - two policies: the one that minimises expected own turns, and uniform random moves (the `random` agent);
   - from these: the first-mover share, the game length in plies, draws at the turn limit (an upper bound with bonus turns, where the limit counts rolls), fewest rolls to finish, how often a roll leaves a real choice, and best play against random moves;
   - predictions for `firstPlayerShare`, `lengthMean`, `drawRate` and, without interaction, `skill`.
- Size: token multisets × distinct rolls, up to 250,000 in the editor. race24 is 69,000 and takes about 150 ms. long40 is 3.1 million and takes about 2 minutes in a terminal.

**Validation** (test/profile.test.ts):
- It reproduces §6: 62.1% / 62.0% first-mover share, 11.2 / 11.4 turns.
- **Against the exact solver.** The solver plays the real engine with fully adaptive optimal play. On 11 small boards (all combinations of the movement rules) its value is within 0.06 points of the profile. So the profile's movement rules match the engine's, and minimising expected turns gives up almost nothing to the gambling a player who is behind could do.
- **Against simulation.** The engine's random-vs-random games give 64 / 45 plies and a 62% seat share, the same as the random-moves model.
- **One exception**, exact finish with summed dice: a token can get stuck, every policy has infinite expected turns, and the profile says so instead of solving.

**Check against `race-rules`** (`baselines/m1d`, main games; brackets are 95% intervals):

| variant | profile | greedy | ab2 |
|---|---|---|---|
| no hitting, split: first-player share | 62.1% (exact) | 62.7% [57–68] | 62.7% [57–68] |
| no hitting, summed: first-player share | 62.0% (exact) | 64.0% [58–69] | 63.0% [57–68] |
| no hitting, split: length (plies) | 61.2 best · 64 random | 62.5 [62.0–63.1] | 62.0 [61.4–62.6] |
| no hitting, summed: length (plies) | 41.9 best · 45 random | 44.4 [44.0–44.8] | 44.4 [43.9–44.8] |
| no hitting, split: skill vs random | 60.5% (ideal racer) | – | ab2 52.0% [45–59] |
| no hitting, summed: skill vs random | 66.3% (ideal racer) | – | ab2 47.5% [41–54] |
| hitting, split: first-player share | 62.1% (model) | 54.3% [49–60] | 52.3% [47–58] |
| hitting, summed: first-player share | 62.0% (model) | 50.3% [45–56] | 55.0% [49–61] |

What it shows:
- **The seat share is a property of the rules, and the exact number is inside every CI.** The sweep spent 2,400 self-play games on it; the profile takes 150 ms.
- **The bots are not good racers, and the profile can tell.** Without interaction:
  - The bots' games are as long as random play (62–63 plies and 44 plies), not as short as best play (61 and 42).
  - ab2 beats random in 52% and 47.5% of games; an ideal racer would win 60.5% and 66%.
  - So the sweep's race "skill" measures ab2, not the rules. It was in the report as a D-grade player-relative number, but before the profile nothing showed that it was 10–20 points below the rules' ceiling.
  - The likely cause is the evaluator. It scores pip counts, so it can't see dice that will be wasted later. When moves tie on pips, ordering decides, and the move hints rank finishing a token first, which is usually wrong.
- **Hitting is the interaction that matters for seats.** It moves the first-player share from 62% to 52–55%, which the relaxation can't predict. That's a measured hypothesis (grade D), not a profile result.

### Phase A4: lines theorems and certificates (done 2026-12-18)

Where it lives:
- `src/games/lines/profile.ts`; `npm run profile -- --family lines --rules five9 [--set …] [--budget N]`.
- `scripts/measurement/lines-theorem-check.ts`: the check against the solver below (about 90 s).
- The solver's `maxPositions` now counts the search's bound entries as well as exact values. Before, five9 ran out of memory under a 2-million limit.

Sections:
1. **Winning lines** (exact): lines per direction, the most lines through one cell, and degenerate or inert settings. Examples: an opening turn with k or more stones, k or more stones per turn, an overline rule on a board where no overline fits.
2. **What theory says about perfect play** (exact or bound). Each theorem is listed with the conditions it needs, and the ones that apply narrow the first player's perfect-play result [lo, hi]:
   - **Opening win**: first-turn stones ≥ k, no misère.
   - **Reply win**: stones per turn ≥ k, no gravity, no misère, no pie, and more non-overlapping lines than opening stones. The second player fills an untouched line at once.
   - **Strategy stealing**: no gravity, no misère, overlines win, no pie, equal first and later turns, and a full board that's a draw. The first player at least draws.
   - **Pie rule**: a full board that's a draw, and an opening that can't win before the swap. The first player at best draws.
   - **Pairing strategy**: one stone per turn, no gravity, no misère, and two private cells for every line. The certificate is found as a bipartite b-matching. Either player can stop every line, so the result is the full-board rule's.
   - **Erdős–Selfridge**, and Beck's biased version for b stones per turn. With the first player as Maker, the second player blocks every line if Σ (1+b)^(−k/b) < 1/(1+b). With the second player as Maker, the first blocks if the sum is below 1 (opening ≥ later turns, no pie) or below 1/(1+b) (smaller opening).
3. **Exact solution**: the `perfect` agent's solver, up to 25 cells and 300,000 stored positions in the editor (drop54 takes 0.6 s). Up to 16 cells it also counts the winning, drawing and losing opening cells; on bigger boards it does that with `--budget`.
- Predictions are game values: `firstSeatResult` (a value, or a bound marked ≥ / ≤), `drawRate`, and `firstPlayerShare` when the game is decisive. `Prediction.bound` is new for one-sided predictions; `profile-vs-sweep.ts` counts a bound as contradicted only when the whole CI lies on the wrong side.

**Validation.**
- `lines-theorem-check.ts` solves 4,260 small rulesets: every knob combination on boards up to 16 cells, with misère and exact-k on boards up to 12 cells.
- Its first run found a real bug. The pie bound failed when the opening turn could already win, because the game ends before the swap. After the fix there are **0 contradictions**.
- 795 rulesets are settled exactly by theorems alone, and 664 more are bounded.
- Two rulesets the solver could not finish within 400,000 positions are not checked.
- Tests: test/profile-lines.test.ts.

**Check against the sweeps** (`profile-vs-sweep.ts`):
- `lines-solved`: ab2 and `perfect` match the exact values in all 4 variants. ab4 doesn't: it draws 11.5% of plain 4x3 games, which the first player always wins with perfect play, and gives the first player 15.5% instead of 0 with the pie rule. This was already in plan.md; now it is checked automatically.
- `lines-balance` (drop65, gravity): with the pie rule the first player can at best draw. ab2 measured 68% [63–73] with one stone a turn, and ab4 measured 72% [66–78] with two. Both seat-bias results contradict a theorem, so they are **bot artifacts**. The convergence test only showed that the depths disagree; the theorem shows which numbers are wrong.
- A board as large as five9 can't be searched, but strategy stealing still bounds it (the first player at least draws). 6x6 with k = 6 is a proved draw with no search: pairing, Erdős–Selfridge both ways, and strategy stealing.

### Phase A5: rule-activation probe (done 2026-12-18)

Where it lives:
- `src/analysis/activation.ts`; `npm run activation -- --family F --rules A (--b B | --set '{…}') [--agent random] [--games 200]`.
- On the Rulesets page, the "Does the change matter?" card compares the unsaved edits with the saved version. It runs in the page, 10 games at a time.

Design: **lockstep**, not position by position.
- Each game is played under A and B together. The agent chooses under one rule set, and the same move (by its text) is made under the other.
- The games differ at the first ply where who acts, the result, the legal moves or the chance probabilities differ.
- It runs both ways: moves chosen under A, then under B.
- The first version asked B about A's positions and compared successor positions directly. That flagged data a position merely stores: under block combat, a guard unit carries "guard" in its keyword list even though guard never acts there. Lockstep compares only what happens.
- It is also 10× faster, and rule sets with different boards or decks simply differ at ply 0.

Results (random moves unless noted):

| change | games that differ | first difference | reading |
|---|---|---|---|
| race24: no safe cells | 85.5% | ply 16 | active |
| line43: overlines don't win | 3.3% [1.9–5.5] | ply 9 | rare: a large effect from it would be suspect |
| colours, targets combat: no guard keyword | 73.5% | ply 68 | active |
| colours, block combat: no guard keyword | **0%** in 200 games, 31,406 identical plies | – | inert, as the profile's lint says |
| mini6: stalemate counts as a loss | 9.5% | ply 127 | active under random play |
| same, greedy players | 0% (moves chosen under the default rules), 34% (chosen under "loss") | ply 43 | greedy never stalemates unless stalemate wins |
| same, ab2 (40 games) | 0% / 15% | ply 88 | — |

The last two rows explain §1's "the stalemate rule changed nothing" at depth 2 in one run. Under the default rules, ab2 never reaches a stalemate, so the rule can't change those games. When stalemate wins, ab2 steers into it in 15% of games. The same rule is inert for one rule set's play and active for the other's, which is why the probe runs both ways.

### Phase A6: true duplicate chance and luck share (done 2026-12-19)

Where it lives:
- `Game.chanceKey(s)` names the stream a chance node draws from; `keyedStreams` (`src/core/rng.ts`) keeps one stream per key under the game's chance seed. Race keys rolls by player (`roll:0`, `roll:1`); duel keys draws, random discards and random effect targets by player (`draw:0`, `discard:1`, `effect:0`). Tricks keeps one stream: every hand deals the same number of cards in the same order, so it was already path-independent. Families without chance are untouched.
- Replicates: `playGame(…, { replicate })`, `Job.rep`, `GameRecord.rep`. A replicate keeps the seed's chance streams and gives every agent a fresh stream (seat i uses stream i+1+64·rep; replicate 0 is the plain game, bit for bit).
- An optional `luck` stage in experiments (`{ seeds, replicates }`, records of kind `luck`, confirmed on fresh seeds as `confirm-luck`), and two metrics:
  - `luckShare` (luck stage, reported with the self-play condition of each strength): the intraclass correlation of the results over chance seeds;
  - `duplicateLuck` (skill games, which already play every seating on one seed and are now true duplicates): the same statistic over the duplicate seatings.
- `iccJackknife` (`src/analysis/stats.ts`): the one-way ANOVA estimator for unbalanced groups of result vectors, returned as Tukey jackknife pseudo-values, one per seed.

Decisions:
- **Streams per player, not per event type.** A seed fixes each player's n-th draw and n-th roll, whatever the other player does or how often anyone rolls (bonus turns). Outcomes are still sampled by inverse CDF over `legalMoves` in canonical order, so a player's n-th draw depends only on the cards left in their deck; only a mulligan, which puts cards back, changes it.
- **Pseudo-values instead of a new statistic.** The report's CIs, band tests, baseline z-tests, confirmations and convergence tests all work on per-game values. Jackknife pseudo-values are per-seed values whose mean is the (bias-corrected) estimate and whose variance gives its standard error, so every one of those tests applies unchanged. `n` then counts seeds, not games.
- **Two luck numbers, because one is not enough.** `luckShare` measures the seed's share against the players' own variability. A player who barely varies (ab2's leaf noise is ±0.01) leaves nothing but the seed to vary, so the share tends to 1 for reasons that are about the bot. `duplicateLuck` sets the seed against the swap of a stronger and a weaker player, so it stays meaningful for deterministic players: −1 (with two seatings) = the stronger player wins whatever the chance, near 0 = neither dominates (luck and the skill gap balance, or noise), 1 = the chance decides whoever gets it. Next to a low skill score it tells luck from noisy play, which is the open duel question (§6).
- **Not done: the luck-equalised twin** (same chance for both players). It is a runner option on top of keyed streams (map `roll:1` to `roll:0`) plus a skill stage under it. Left for later; `duplicateLuck` answers the immediate question.

Validation:
- Tests (test/luck.test.ts): a player's dice (race) and draws (duel, no mulligan) are identical whatever the opponent plays; replicates share the chance and differ in play; the estimator matches a hand computation, recovers a known share (0.36) and is independent of record order; the sweep plays and confirms the luck stage on its own seeds.
- Against the baselines (RNG consumption changed for race and duel only):
  - `race-rules` vs `baselines/m1d/race-rules.json`: 0 of 12 proportion tests differ at greedy and at ab2 (first-player share, draws, skill). Over all 76 metric tests, 3 differ: two mop-up fractions (greedy higher, ab2 lower) and one median length (63 vs 62 plies). The same code on a different seed reproduces both kinds ("differences" at p = 10⁻¹¹ for mop-up), so they are artefacts of those metrics' CIs, not of the streams: see the follow-ups.
  - `tricks-rules`: self-play reproduces the baseline exactly (96 of 104 estimates identical; the other 8 are `luckyWinRate`, whose definition changed in M3a after the baseline was saved). 0 of 76 tests differ.
  - `duel-compensation` vs its 2026-12-14 run (no committed baseline; the run of §8 A2): 1 of 312 metric tests differs, a mop-up fraction again (no compensation with the steady gain, at ismcts400: 35% vs 53%). The 24 first-player shares agree within noise in the main and in the confirmation games.

**Results: race** (`experiments/race-luck.json`: 200 self-play games and 100 seeds × 4 replicates per variant and strength; skill = ab2 vs random, 100 duplicate pairs). Brackets are 95% intervals; "conf." is the confirmation run on fresh seeds.

| variant | luck share: random | greedy | ab2 | duplicate luck | skill | lucky-win (greedy) |
|---|---|---|---|---|---|---|
| no hitting, split | 67% [56–78] | 74% [64–84] | 78% [68–88] | +74% [61–87], conf. +63% | 56% | 91% |
| no hitting, summed | 59% [48–71] | 62% [52–73] | 56% [45–68] | +66% [51–81], conf. +62% | 54% | 86% |
| hitting, split | 12% [2–22] | 2% [−5–10] | 9% [−1–18] | −74% [−87–−60], conf. −67% | 94% | 63% |
| hitting, summed | 28% [17–39] | 9% [0–18] | **78%** [69–87] | −2% [−22–18], conf. −6% | 72% | 69% |

- **Without interaction all three luck numbers agree: the dice decide.** The luck share is 56–78% and flat from random play to ab2; duplicate luck is +62% to +74%. So the low skill score there (54–56%) is luck in the rules, not noisy bots, which is what the race profile's ideal racer (60–66% against random) implies too.
- **With hitting the self-play luck share collapses (2–28%)** for players with randomness of their own, although the evaluator-based lucky-win rate is still 63–69%. One different move changes what the same dice do, so the seed alone no longer predicts the result. That is what the luck share measures (predictability from chance alone), not how much luck matters.
- **The determinism artefact shows up once, and the convergence test catches it:** ab2 with summed dice reads 78% against greedy's 9% ("diverged"). With summed dice ab2 has few choices and almost no randomness, so its replicates replay nearly the same game.
- Duplicate luck reads hitting with split dice as decided by skill (−74%, ab2 wins 94%), and summed dice as a balance of luck and skill (≈0, ab2 wins 72%).
- Grades: the luck-share differences between hitting and no hitting are confirmed at every strength (grade C, player-relative). Duplicate-luck differences are grade D (one pair of players).

**Results: duel** (`experiments/duel-luck.json`: skirmish midrange mirror with the preset's compensation; 100 self-play games and 50 seeds × 4 replicates per strength; skill = ismcts400 vs ismcts100, 100 duplicate pairs).

| resources | luck share ismcts100 / ismcts400 | duplicate luck | skill ismcts400 vs ismcts100 |
|---|---|---|---|
| any card | 20% / 17% (conf. 12%) | −11% [−30–8], conf. +4% | 72%, conf. 66% |
| resource cards | 48% / 73% (conf. 53% [40–67]) | **+49% [27–70], conf. +42% [28–56]** | **56%, conf. 58%** |
| steady | 18% / 5% | −2% [−22–18] | 72% |

- **This answers §6's open duel question for this pair of budgets: the low skill gradient with resource cards is luck in the rules, not noisy bots.** Only with resource cards do the draws decide a large share of results whoever gets them (duplicate luck +42% to +49%, about 0 for the other two systems), and only there is the gradient low. It fits the profile: these decks miss two or more resource drops by turn 4 in 36% of games (§6).
- Still open: whether a stronger bot widens the gradient (ismcts1600, M3a follow-up 2). The luck numbers say a stronger bot can't remove the draws' share; they don't say how much skill there is beyond ismcts400.
- Grades: the resource-card luck-share difference is confirmed at ismcts400 only and the duplicate-luck difference is one pair of players, so both are grade D (hypotheses with strong support), not findings.

### Follow-ups

Race (A3), not done: an "effective pip count" evaluator (Trice's term from backgammon: the pip count plus wastage, i.e. expected rolls to finish × the mean roll). Each player's expected turns would come from the solo solve instead of raw pips. It would make the race bots play the no-interaction race perfectly and probably improve them with hits too. It changes bot behaviour, so it needs a baseline re-run.

## Sources

- Smith, Nelson & Mateas, [Computational Support for Play Testing Game Sketches (BIPED), AIIDE 2009](https://ojs.aaai.org/index.php/AIIDE/article/view/12368); [Ludocore, CIG 2010](https://www.kmjn.org/publications/Ludocore_CIG10-abstract.html)
- Piette, Stephenson, Soemers & Browne, [General Board Game Concepts, CoG 2021](https://arxiv.org/abs/2107.01078); Stephenson et al., [Measuring Board Game Distance](https://ar5iv.labs.arxiv.org/html/2301.03913) (compilation vs playout concepts)
- Goodman, Perez-Liebana & Lucas, [Seeding for Success: Skill and Stochasticity in Tabletop Games, IEEE ToG 2025](https://arxiv.org/abs/2503.02686)
- Duersch, Lambrecht & Oechssler, [Measuring skill and chance in games, EER 2020](https://ideas.repec.org/a/eee/eecrev/v127y2020ics0014292120301045.html); Gilbert & Wells, [Ludometrics: Luck, and How to Measure It, JQAS 2019](https://arxiv.org/abs/1811.00673)
- [Maker-Breaker games and the Erdős–Selfridge criterion](https://en.wikipedia.org/wiki/Maker-Breaker_game); [Positional Games (survey)](https://arxiv.org/pdf/1404.2731); [Strategy-stealing argument](https://en.wikipedia.org/wiki/Strategy-stealing_argument)
- H.G. Muller, [FairyGen (endgame tables with fairy pieces)](https://chessvariants.org/page/fairygen), [EGTB notes](https://home.hccnet.nl/h.g.muller/EGTB.html)
- Mhalla & Prost, [Gardner's Minichess Variant is Solved, 2013](https://arxiv.org/pdf/1307.7118v1.pdf); Neller & Presser on Pig, [summary](https://www.sciencenews.org/article/playing-pig-optimally)
- Isaksen, Ismail, Brams & Nealen, [Catch-Up: A Game in Which the Lead Alternates, 2015](https://ideas.repec.org/p/pra/mprapa/108784.html)
- [DDS double-dummy solver](https://github.com/dds-bridge/dds); Zinkevich et al., [Regret Minimization in Games with Incomplete Information (CFR), NeurIPS 2007](https://proceedings.nips.cc/paper_files/paper/2007/file/08d98638c6fcd194a4b1e6992063e944-Paper.pdf)
- Long, Sturtevant, Buro & Furtak, [Understanding the Success of Perfect Information Monte Carlo Sampling, AAAI 2010](https://ojs.aaai.org/index.php/AAAI/article/view/7562)
- Regan & Haworth, [Intrinsic Chess Ratings, AAAI 2011](https://ojs.aaai.org/index.php/AAAI/article/view/7951); Lisý & Bowling, [Equilibrium Approximation Quality of Current No-Limit Poker Bots (local best response)](https://arxiv.org/abs/1612.07547)
- Wellman, Tuyls & Greenwald, [Empirical Game-Theoretic Analysis: A Survey, JAIR 2025](https://arxiv.org/abs/2403.04018); Balduzzi et al., [Re-evaluating Evaluation (Nash averaging), NeurIPS 2018](https://arxiv.org/abs/1806.02643)
- Zook, Fruchter & Riedl, [Automatic Playtesting for Game Parameter Tuning via Active Learning, FDG 2014](https://arxiv.org/abs/1908.01417)
- Trice, [Effective Pip Count (2000)](https://bkgm.com/articles/EffectivePipCount/): expected rolls to finish × mean roll, i.e. the pip count plus wastage; the [gnubg manual's definition](https://www.gnu.org/software/gnubg/manual/html_node/What-does-epc-mean_003f.html) (race profile follow-up)
- Hypergeometric deck maths in practice: [MTGGoldfish, Hypergeometric distribution in deck building](https://www.mtggoldfish.com/articles/brewer-s-minute-hypergeometric-distribution-in-deck-building)
- Agent-dependent metrics in recent work: [GAVEL, NeurIPS 2024](https://arxiv.org/pdf/2407.09388); [RuleSmith, 2026](https://arxiv.org/html/2602.06232v1)
- Considered, not adopted: [PRISM-games](https://www.cs.ox.ac.uk/david.parker/papers/sttt-pg2.pdf)
