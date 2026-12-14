# Research notes: exploring board-game design space with simulation

Working notes behind the tool. They cover what prior work exists, which metrics we measure and why, and the pitfalls we've already hit.

## 1. Prior work worth knowing

| Work | What it did | What we take from it |
|---|---|---|
| **Browne, *Automatic Generation and Evaluation of Recombination Games* (PhD, 2008); Browne & Maire, "Evolutionary Game Design" (IEEE TCIAIG, 2010)** | The *Ludi* system evolved rulesets from a game-description language, self-played them, and scored them with ~57 "aesthetic" criteria fitted to human rankings. It produced *Yavalath*, a commercially published game. | The core loop of this project: rules as data → self-play → metrics → human judgement. Useful criteria: drawishness, length, uncertainty, lead change, killer moves, decisiveness, depth (skill gradient). |
| **Ludii general game system (Piette, Soemers, Stephenson, Browne et al., 2019–)** | Describes 1,000+ games from reusable "ludemes" and plays them with generic AI. | Our Game interface is a lightweight version of the same idea. Later, a ludeme-like library of mechanics could feed rule generation. |
| **Tomašev, Paquet, Hassabis, Kramnik, "Assessing Game Balance with AlphaZero: Exploring Alternative Rule Sets in Chess" (2020)** | Trained AlphaZero on 9 chess variants (no-castling, torpedo pawns, stalemate=win, self-capture, pawn-back…) and compared draw rates, decisiveness, opening diversity and piece values. | The closest precedent for our first ruleset. Validates *rule-variant sweeps with strong self-play* as a method. It also shows that small rule changes can shift draw rate and piece values a lot. |
| **Jaffe et al., "Evaluating Competitive Game Balance with Restricted Play" (AIIDE 2012)** | Measures balance by restricting an agent (e.g. "never uses card X") and seeing how much win rate drops. | A cheap extension to add: "how much does banning piece/move X hurt?" shows dominant or useless options. |
| **Isaksen, Gopstein & Nealen, "Exploring Game Space Using Survival Analysis" (FDG 2015)** | Sampled thousands of parameter variants of a simple game with simulated players to map difficulty across the space. | Treat the ruleset as a parameter space and map it. Don't hand-pick a few variants. |
| **Nelson, "Game Metrics Without Players" (2011)** | A taxonomy of what can be learned from a game's rules and simulations alone. | Framing: simulation answers "what does the game *do*", not "is it fun". |
| **Thompson, "Defining the Abstract" (2000)** | Argues good abstract games have **depth, clarity, drama, decisiveness**. | A compact checklist our metrics map onto (see §2). |
| **Elias, Garfield & Gutschera, *Characteristics of Games* (MIT Press, 2012)** | Vocabulary for skill vs luck, game length, catch-up, kingmaking, etc. | The design vocabulary for the mechanics library. |
| **Mouret & Clune, "Illuminating search spaces by mapping elites" (MAP-Elites, 2015)** | Quality-diversity search that keeps the best solution in each cell of a feature grid. | The natural next step after grid sweeps: search rule space for *diverse* good variants (e.g. short + decisive, long + dramatic). |
| **Fairy-Stockfish** (open-source engine) | A strong engine supporting many chess variants via config files. | Possible strong external agent for chess-like rulesets, if our own search proves too weak. |
| **Betza notation (Ralph Betza, 1990s; "funny notation")** | Compact standard for describing fairy-chess piece movement. | The way pieces are defined in this tool. |
| **Lantz, Isaksen, Jaffe, Nealen & Togelius, "Depth in Strategic Games" (2017)** | Treats strategic depth as measurable: the *strategy ladder* / *skill chain*, i.e. how many distinguishable skill levels the game supports (Elo range as one measure). | A better depth metric than a single strong-vs-weak pair: run an agent ladder and measure how many rungs the rules can tell apart. |
| **Todd et al., "GAVEL: Generating Games via Evolution and Language Models" (NeurIPS 2024)** | A code LLM trained on Ludii game descriptions acts as the *mutation operator* inside MAP-Elites; automatic metrics give fitness and Ludii concepts measure novelty. | Our JSON rulesets make the same loop possible: an LLM proposes rule mutations, simulation scores them, and quality-diversity search keeps a varied archive. |
| **GNU Backgammon luck analysis** | Scores each dice roll by the evaluation after the roll minus the average over all possible rolls, giving per-game "luck" for each player. | With explicit chance events, the same calculation gives a generic luck-vs-skill measure for any dice or card game. |

## 2. What we measure, and why

Mapped onto Thompson's four qualities:

| Quality | Metric(s) in the tool | Reading it |
|---|---|---|
| **Balance** (seats) | P1 / P2 win %, *first-player share* of decisive games with Wilson CI | Outside the brief's band (default 45–55%) with a significant one-sided test → `SEAT-BIAS`. |
| **Decisiveness** | Draw rate, ending reasons | Above the brief's band (default 40%) → `DRAWISH`. Reason breakdown shows *how* games end (mate vs move-limit vs no-progress). |
| **Depth** | *Skill gradient*: deeper search (ab3) vs shallower (ab2), scored with draws = ½. *Agent ladder*: round robin of rungs (random → … → ab3), Bradley–Terry Elo, **skill-chain depth** = 1 + number of adjacent rungs the rules can tell apart (Lantz et al. 2017) | Near 50% means skill barely matters. Near 100% means the rules reward calculation. Chain depth below the number of rungs means some skill levels look the same under these rules. |
| **Drama** | Lead changes, comeback rate, *mop-up fraction*, all on **calibrated win probability** (below) | Lead change = P(first player wins) crosses 50% (hysteresis: must reach 60% / 40%). Comeback = winner's probability was below 25%. Mop-up = share of the game after the winner's probability stayed above 90%; high → `LONG-MOP-UP`. |
| **Pace / feel** | Length distribution (p10/median/p90), mean branching factor | Very short → `SHORT`. Low branching → `CRAMPED` (few real choices). |

**Win-probability calibration (M1b).** Raw evaluations sit on family-specific scales (the chesslike evaluator moves about ±0.07 per pawn), so drama thresholds on raw values mean nothing across families. Per variant and strength, we fit P(first player wins) = sigmoid(a + b·logit(v)) by logistic regression over every ply of the self-play games. v is the deciding agent's own search value (else the static evaluation). The fit's Brier score is reported against a constant guess: on mini6 at ab2 it is 0.118 vs 0.170. Drama thresholds then mean the same thing in every family.

**From flag to finding (M1b).** Every metric is defined by per-game values, so each gets a CI. Two kinds of test, each Holm-corrected across the whole sweep:
- **brief checks**: one-sided test that the metric is beyond its band edge. The result is `flag` if significant, `watch` if only the point estimate is outside;
- **baseline differences**: two-sided test against the same strength on the baseline variant.

Every flag and difference is then **re-tested automatically on fresh seeds** (Holm again). Only results that pass are reported as findings. With several self-play strengths, each finding states its scope ("all strengths", "only ab3").

These metrics are **proxies**. They point to where a designer should look, and they don't say whether a game is fun. The final judgement is human play. That's why a playable browser prototype is on the roadmap.

## 3. Pitfalls (some learned the hard way)

1. **Flags need a confirmation run (multiple comparisons).** Testing 8 variants at 95% confidence gives about a 1-in-3 chance of at least one false flag, and that is what happened. Each flag below came from a 200-game sweep. The re-checks are 1,000 fresh-seed games (`scripts/review-2026-12/confirm-flags.mts`):

   | Variant | 200-game sweep(s) | 1,000-game check | Verdict |
   |---|---|---|---|
   | Nightrider | 59% (flagged), later 56% | 53.3% [50.1–56.6] | Small first-player edge, much smaller than flagged |
   | Pawn double-step | 43%, then 58% (flagged) | 46.3% [43.0–49.6] | False flag; if anything a slight second-player edge |
   | WD instead of knight | 48%, then 42% (flagged) | 51.2% [47.8–54.7] | False flag; no seat bias |

   We first blamed the nightrider flag on mis-valuation (auto value 2.5 vs knight 3). A 600-game check showed 54.2% with the old value vs 51.7% with consistent values: a difference within noise. Rules:
   - treat any flag from a single sweep as a *hypothesis*; re-run the flagged variant on fresh seeds with more games before believing it;
   - compare variants to the baseline with paired statistics, and adjust for the number of variants tested.

   Since M1b, sweeps do both automatically (Holm-corrected brief checks and baseline tests, then fresh-seed confirmation; §2).

   Effects that *did* replicate are the large ones on draw rate and length. Nightrider: shorter games (median 55 vs 65 plies) and fewer draws (9% vs 13%). WD: more draws (19%) and longer games (75). Pawn double-step: shorter games (56 vs 65).

   **M1b re-run of `mini6-knight-swap`** (ab2 only; adaptive, 800 games per variant; every flag and difference re-tested on 1,000 fresh-seed games per variant, Holm-corrected). 19 of 20 candidate results were confirmed. Mean length and draws vs the knight baseline (77.3 plies, 14% draws):

   | Knight replaced by | Confirmed differences |
   |---|---|
   | Nightrider (NN) | shorter (62.1); more mop-up (17% vs 11%) |
   | Camel (C) | shorter (67.5); fewer draws (8%) |
   | Mann (K) | longer (88.9); more draws (22%); less mop-up |
   | Wazir+dabbaba (WD) | longer (83.7); less mop-up |
   | Ferz+dabbaba (FD) | longer (84.5); less mop-up |
   | Ferz+alfil (FA) | less mop-up |
   | Knight+wazir (NW) | (branching only) |

   Every swap raises branching slightly (13.6–15.1 vs 13.3). That follows from the move counts, so it is a sanity check, not a finding. No seat-bias flag: every first-player share is within 45–55%. The nightrider is highest at 54.7% [51–58], consistent with the 1,000-game check above. Two M0 claims did not survive: the nightrider's fewer draws (10% vs 14%, not significant) and WD's extra draws (16%, not significant). The one result that was not confirmed was the camel's higher mop-up. The pattern is that short-range pieces (mann, WD, FD) lengthen games, and long-range or fast pieces (nightrider, camel) shorten them. All of this is at a single strength: per pitfall 3, it is a hypothesis about the rule until it is re-run at ab3.
2. **The AI's evaluation is part of the experiment.** Any metric measures *rules + agents*. Mis-valued pieces make bots trade badly, and the pawn-advancement term makes the bots open with pawn storms. Mitigations:
   - keep piece values on a consistent scale (the tool now scales swapped pieces relative to the piece they replace);
   - re-check surprising findings with a different agent or a stronger one;
   - eventually, learn piece values per variant from self-play (regress outcomes on material, as Tomašev et al. did).
3. **Search depth confounds rule comparisons.** At depth 2, capture-the-king looked far more drawish than checkmate (41% vs 13% draws). Under checkmate, a depth-2 bot sees a mate as soon as the opponent has no legal reply. Under capture-the-king, it needs one more ply to see the forced king capture, so it plays as a weaker bot that can't convert. At depth 3 the draw rates match (25% vs 27%; `scripts/review-2026-12/capture-depth.mts`). A related and useful finding: under checkmate, draws *doubled* from depth 2 to depth 3. How a metric moves as skill rises is itself design information (a game that becomes drawish with mastery is a classic problem). Rules:
   - measure rule comparisons at two or more agent strengths before attributing an effect to the rule;
   - report key metrics as a function of skill (the agent ladder, plan.md M1b).
4. **Weak agents hide rules.** Our stalemate rule made *zero* difference because depth-2 search almost never reaches stalemate. "No effect" can mean "the bots don't get there". Report it that way.
5. **Sample size.** 200 games gives about ±7 percentage points on a win rate; 600 games about ±4. Use the CI, not the point estimate.
6. **Skill-gradient calibration.** ab2 vs ab1 scored ~100% everywhere, which told us nothing. Choose agent pairs close enough that the score lands mid-range. A full agent ladder is better than one pair (see plan.md: skill chain).
7. **Self-play diversity.** Deterministic agents replay the same game every time, which would make "200 games" really one game. Agents add small evaluation noise and random tie-breaks. Checked: 200 ab2 self-play games on mini6 were all distinct by ply 10 (125 distinct 4-ply openings).
8. **Agent family matters per game type.** On mini6, MCTS (even 1,000 iterations, leaf evaluation) scores only ~15% against depth-2 alpha-beta. Tactical games punish MCTS's selective search. MCTS with 20-ply random rollouts is ~18× slower and weaker than MCTS that scores leaves with the evaluator (`mctsNr0`). Use alpha-beta for chess-likes. MCTS/ISMCTS is for chance and hidden-info games, where alpha-beta doesn't apply.
9. **Rule effects can reverse with skill (M1b, confirmed).** `mini6-rules` was run at ab2 and ab3, 200 games per variant and strength. Every flag and difference was re-tested on 400 fresh-seed games, Holm-corrected; numbers below are sweep / confirmation.

   | Rule vs baseline (checkmate, single-step pawn) | ab2 | ab3 |
   |---|---|---|
   | Capture-the-king: draws | 46% vs 18% / 42% vs 11% (higher) | 32% vs 32% (no difference) |
   | Capture-the-king: mean length | 130 vs 75 / 121 vs 79 (longer) | 66 vs 81 / 70 vs 85 (*shorter*) |
   | Pawn double-step: draws | 20% vs 18% (no difference) | 7% vs 32% / 7% vs 26% (lower) |
   | Pawn double-step: mean length | 70 vs 75 (no difference) | 63 vs 81 / 70 vs 85 (shorter) |

   The ab2 capture-the-king effect is the horizon artifact of pitfall 3. A single-strength sweep would have reported the opposite conclusion for length, and missed the draw effect entirely. Rule: run sweeps at two or more strengths (`selfPlay.agents`) and quote each finding with its scope. The stalemate rule again changed nothing (pitfall 4).

   **Caveat on the double-step result (found with the dashboard's length histogram).** 39 of 200 baseline ab3 games (20%) end at exactly ply 60 by the no-progress rule. The limit is 60 plies, so in those games the bots never capture or move a pawn from the first move. Most of ab3's baseline draws are this shuffling, not locked middlegames. So "double-step cuts draws at ab3" may mostly mean the extra pawn move gives the depth-3 bot something it is willing to play. That is a statement about this bot (its evaluation rates pawn moves and piece shuffles as equal at depth 3), not yet about the rule for human play. Before using it as design evidence:
   - re-test with an evaluation that has a mobility term (plan.md "chesslike depth");
   - report no-progress draws separately from other draws.

   ab3 openings are also less varied: 110 distinct 10-ply openings in 200 games, vs 198 at ab2. Games are still distinct (199 of 200).

## 4. Mechanics library (seed list)

The goal is a browsable catalogue of design levers, each tagged with what it tends to do. Seed entries relevant to chess-likes:

| Lever | Examples | Typical effect to test |
|---|---|---|
| Win condition | checkmate, capture royal, elimination, reach goal rank, territory/control | Capture-royal removes check subtleties. In our 6x6 test it *looked* much more drawish at depth 2, but matched checkmate at depth 3 (a search artifact, §3). Goal-rank adds racing tension. |
| Stalemate / no-move result | draw, loss, win | Matters only in endgames that bots/players reach. Affects drawishness at high skill. |
| Piece movement | leapers (N, C, Z), riders (R, B, NN), limited sliders (W2), divergent (move ≠ capture, e.g. pawn) | Long-range riders shorten games. Short-range pieces lengthen games and raise draw rates. |
| Pawn rules | single/double step, promotion zone depth & targets, backward moves | Double-step speeds openings. In 6x6 it shortened games (median 56 vs 65 plies, 1,000 games) with at most a slight second-player edge. With depth-3 bots it also cut draws from about 30% to 7%, but most of those draws were bots shuffling without progress, so this may be a bot effect (§3, pitfall 9). |
| Board geometry | size, shape, holes, wrap-around, hex | Size changes piece values (mobility depends on board). |
| Setup | mirrored vs rotated, randomized back rank, drafting/placement phase | Randomization reduces opening memorization. Placement adds a strategic pre-game. |
| Tempo / turn structure | 1 move per turn, multiple actions, first-player handicap (e.g. first turn only 1 action) | Main lever for fixing seat bias. |
| Captured pieces | removed, returned to capturer's hand (drops), returned to owner | Drops dramatically raise lead changes and lower draws. |
| End-game clocks | move limit, no-progress limit, sudden-death scoring at limit | Trades draws for decisiveness. |

## 5. Roadmap ideas from the research

- **Restricted-play balance** (Jaffe): auto-ban each piece/move type and measure win-rate drop.
- **Per-variant piece values** learned from self-play outcomes.
- **Opening diversity** metric: entropy of the first N moves across self-play.
- **Quality-diversity search** (MAP-Elites) over rule parameters, with axes such as length × drama.
- **Second ruleset family** (e.g. a placement/territory game) to keep the engine honestly game-agnostic.
