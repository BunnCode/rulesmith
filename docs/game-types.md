# Game types a general ruleset explorer should cover

The goal is one tool that can explore rule variations across chess-likes, card games (including trading card games), modern board games and similar. This doc lists the representative game types and the **engine capabilities** each one forces us to support. Its purpose is to set the engine requirements; it is not a catalogue of games.

Existing general-game research platforms were used as a cross-check:

- **Ludii** supports chance, hidden information, cooperative and adversarial play, and 1–16 players. It tags its 1,000+ games with ~500 "concepts" such as *Stochastic* and *Hidden Information*.
- **OpenSpiel** classifies games by n-player / zero-sum / cooperative / general-sum, sequential vs simultaneous moves, and perfect vs imperfect information.
- **TAG (Tabletop Games Framework)** targets modern tabletop games specifically. It singles out hidden information (face-down decks, hands, secret objectives) as the key extra challenge, and gives AI players a reduced *observation* of the state rather than the true state.

## 1. Capability axes

Every game type below is a combination of these axes. The engine needs to handle each axis once, generically, rather than once per game.

| Axis | Values | What the engine needs |
|---|---|---|
| **Players** | 1 (solo/puzzle), 2, N, teams, cooperative vs the game | Outcomes as per-player scores/ranks (not just "winner"); team results; a "game system" opponent for co-ops |
| **Chance** | none, dice, shuffled decks, random setup, random events | Seeded randomness inside rules; chance-aware search |
| **Information** | perfect, hidden hands/decks, secret objectives, hidden placement, simultaneous secret choice | `observe(state, player)` and `determinize(observation, rng)` so agents act on what they could actually know |
| **Move timing** | alternating, multi-action turns, phases/rounds, simultaneous selection, out-of-turn reactions | Turn structure where "whose decision is it" is fully general; simultaneous moves as hidden commits then reveal |
| **Move structure** | single atomic move, compound turns (move + attack + buy), placement, card play with targets | Compound turns broken into atomic sub-decisions, so action spaces stay enumerable |
| **Pre-game choices** | none, faction/character, deck construction, draft | A *meta-layer*: seat configs (deck, faction) that are themselves variables to balance |
| **Scoring** | sudden death (mate/capture), points at end, race, elimination, co-op win/loss | General scoring + tie-break rules; metrics that work for points, not just W/L |
| **Board topology** | square grid, hex, graph/map regions, tracks, no board (cards only) | Shared board components; rendering per topology |

## 2. Representative game types

Each row is an archetype the tool should eventually express. The **probe** column is the smallest original test ruleset that exercises it. Probes use generic mechanics only: no recreations of commercial games.

| # | Archetype | Examples of the genre | Stresses | Design questions the tool should answer | Probe ruleset |
|---|---|---|---|---|---|
| A | **Movement/capture abstracts** (chess-likes, checkers-likes) | chess variants, shogi-likes, fairy chess | large branching, piece values | piece balance, seat bias, draw rate, depth | `chesslike` ✅ done |
| B | **Placement / connection / alignment abstracts** | k-in-a-row, connection games, territory games | placement moves, emergent patterns, swap rule | first-player advantage & compensation (swap/pie rule, handicap), board size | `lines`: m×n board, k-in-row, optional pie rule, optional capture |
| C | **Sowing / counting** | mancala family | numeric state, long combos | seed counts, pit counts, capture rules | `sowing` (optional, cheap) |
| D | **Dice race / dice combat** | backgammon-likes, dice-driven wargames | chance nodes, luck vs skill | how much skill matters vs dice; comeback mechanics | `race`: track, N pieces, dice set, hit/bar rules |
| E | **Trick-taking & shedding card games** | trumps games, climbing games | hidden hands, N players, teams | deal fairness, trump strength, scoring schemes | `tricks`: deck params (suits, ranks), trump rules, team play |
| F | **Trading / collectible card games** (TCG/CCG) | duel games with decks, mana/energy, creatures & spells | hidden info, deck construction meta-layer, huge card pools, compound turns, card effects | card power level (over/under-costed cards), deck archetype balance, mana curves, first-player compensation, meta diversity | `duel`: resource ramp, unit/spell cards defined as data with composable effects |
| G | **Deck-builders** | in-game deck construction (buy cards from a market) | in-game economy, shuffles, long-term planning | market cost curve, dominant buy strategies, game length | `market`: supply of cards with costs/effects, VP cards |
| H | **Engine-building / worker placement (euro)** | action-slot placement, resource conversion | N players, blocking, resource economies, points scoring | action value balance, runaway leader, catch-up, scoring curves | `workers`: action spaces, resources, converters, end trigger |
| I | **Area control / map wargames** | majority control, dice combat on maps | graph boards, N-player politics, kingmaking | region values, combat odds, turtling vs aggression, kingmaking | `regions`: graph map, unit counts, majority scoring |
| J | **Simultaneous action selection** | secret bidding, programmed moves, rock-paper-scissors cores | simultaneous moves, mixed strategies | dominated options, cycles, bid economies | `bids`: secret-bid card game (Goofspiel-like structure) |
| K | **Cooperative vs the system** | players vs an escalating threat deck | team outcome, AI-driven opponent | difficulty curve, win rate per difficulty, quarterbacking risk | `coop`: threat deck + shared actions |
| L | **Solo / puzzle** | solitaire-likes, deduction puzzles | 1 player, solvability | difficulty, solvable-seed rate | covered by K/E engines with 1 player |

### Partly or not covered

These are hard to simulate meaningfully with bots. The plan treats them as out of scope unless you say otherwise.

- **Negotiation / trading between players, alliances, table talk**: bots can't model persuasion. Rules can be simulated with scripted "trade policies", but the metrics would mostly reflect those scripts.
- **Social deduction / bluffing-heavy games**: possible with belief-modelling agents, but agent quality dominates the results.
- **Real-time and dexterity games**: no meaningful turn-based abstraction.
- **Legacy / campaign games**: possible only as a sequence of linked rulesets, with no special support.

## 3. What this means for the engine

1. **Generalize `Game`** (currently 2-player, perfect-info, winner-only):
   - `players`, per-player `scores`/`ranks` in the outcome, optional teams;
   - randomness passed into `applyMove(state, move, rng)` (chance happens inside rules);
   - `observe(state, player)` + `determinize(view, rng)` for hidden information;
   - `currentPlayer` may stay the same across several decisions (compound turns). Simultaneous moves become sequential hidden commits.
2. **Agents that work on any game**:
   - MCTS (already N-player);
   - determinized MCTS / Information-Set MCTS (Cowling, Powley & Whitehouse 2012) for hidden-info games. ISMCTS searches over information sets and avoids the *strategy fusion* error of naive determinization;
   - "persona" heuristic bots (rusher, hoarder, defensive) to test strategy diversity, not just strength.
3. **Shared component library** instead of one monolithic description language: grid/hex/graph boards, decks & zones, dice, resource pools & converters (Machinations-style flows), tracks, scoring rules. Each family engine assembles these and exposes a data config, as `chesslike` does today.
4. **Meta-layer tools** for games with pre-game choices (factions, decks): matchup matrices, Nash equilibrium of the matchup matrix, meta-diversity, evolutionary deck search. The TCG research did exactly this: evolutionary search over card-attribute changes to bring deck win rates toward 50%, and MAP-Elites to map the space of viable decks.
5. **Generic metrics** that stop assuming 2 players and checkmate-style endings: per-seat advantage for N seats, kingmaking, runaway leader (does an early lead predict the win?), luck vs skill, decision density (share of turns with a meaningful choice), dominant/dead options via restricted play (Jaffe et al. 2012).

## Sources

- Ludii: [overview](https://arxiv.org/pdf/1907.00240), [concepts](https://ludii.games/searchConcepts.php), [general board game concepts](https://ar5iv.labs.arxiv.org/html/2107.01078), [L-GDL is universal](https://arxiv.org/html/2205.00451v3)
- OpenSpiel: [paper](https://arxiv.org/pdf/1908.09453), [game list](https://openspiel.readthedocs.io/en/latest/games.html)
- TAG: [Design and Implementation of TAG](https://arxiv.org/pdf/2009.12065), [repository](https://www.github.com/GAIGResearch/TabletopGames), [PyTAG](https://arxiv.org/pdf/2307.09905)
- Hidden-info search: [Cowling, Powley & Whitehouse 2012, ISMCTS](https://eprints.whiterose.ac.uk/75048/1/CowlingPowleyWhitehouse2012.pdf), [card-game AI survey](https://arxiv.org/pdf/1906.04439), [MCTS review](https://arxiv.org/pdf/2103.04931)
- TCG balance: [Evolving the Hearthstone Meta](https://arxiv.org/pdf/1907.01623.pdf), [MAP-Elites for Hearthstone deck spaces](https://arxiv.org/pdf/1904.10656), [evolutionary deck building (García-Sánchez et al. 2018)](https://iris.polito.it/bitstream/11583/2706329/1/2018-kbsys.pdf), [The Many AI Challenges of Hearthstone](https://arxiv.org/pdf/1907.06562), [evolving CCG evaluation functions](https://arxiv.org/pdf/2105.01115.pdf)
- Card game generation: [A Card Game Description Language (Font et al. 2013)](https://core.ac.uk/download/148668756.pdf), [grammar-guided card game generation](https://core.ac.uk/download/148668755.pdf)
- Game economies: [Simulating Mechanics to Study Emergence in Games (Dormans)](https://ojs.aaai.org/index.php/AIIDE/article/view/12477), [GEEvo](https://www.arxiv.org/pdf/2404.18574)
- Browser game framework reference: [boardgame.io](https://npmjs.com/package/boardgame.io)
- Mechanics vocabulary: [Wikiversity game mechanics (derived from BGG)](https://en.wikiversity.org/wiki/Game_mechanics)
