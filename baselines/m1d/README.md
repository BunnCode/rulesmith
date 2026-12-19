# M1d baselines

Reference results for the three M1d probe families (2026-12-14), in result format 2. The `.records.jsonl` files are not committed; re-run to get them.

Reproduce (default `--seed 1000`):

```sh
npm run sweep -- --exp lines-solved    # 4x3 / 3x3 k-in-a-row, plain vs pie; ab2, ab4 and the exact solver ("perfect")
npm run sweep -- --exp lines-balance   # drop 6x5 k4: pie rule x stones per turn; ab2 and ab4
npm run sweep -- --exp race-rules      # 24-cell dice race: hitting x split/summed dice; greedy and ab2
npm run sweep -- --exp tricks-rules    # 3-player trick-taking: follow-suit x trump; greedy and ismcts200 (brief card-game)
```

Compare, for example:

```sh
npm run compare -- --run results/<new>.json --base baselines/m1d/race-rules.json --agent ab2
```

Files:
- `lines-solved.{json,csv}` (run 2026-12-14T05-47-33). Bots and the solver agree on seat bias at every strength.
- `lines-balance.{json,csv}` (run 2026-12-14T05-48-03).
- `race-rules.{json,csv}` (run 2026-12-14T05-51-52).
- `tricks-rules.{json,csv}` (run 2026-12-14T06-21-02, ladder 120 games per pair).

The `lines` and `race` runs were made before records gained `teams` and before `firstSeatResult`, `decisionDensity` and `earlyLeaderWins` existed. Re-analysing their records (`npm run analyze`) adds those metrics; a re-run reproduces the self-play games exactly. Skill games now use duplicate seeding (one seed per seat rotation), so skill numbers in a re-run differ within CIs.

What these runs found is in plan.md ("What M1d's first runs showed").

**Chance streams (phase A6, 2026-12-19).** Race now draws each player's dice from their own stream (`chanceKey`), so a re-run plays different games. It agrees within CIs: 0 of 12 proportion tests differ at greedy and at ab2; over all 76 metric tests, only mop-up and median-length artefacts differ, which a re-run on another seed reproduces (plan.md, phase A follow-ups). Tricks keeps one stream, and its self-play reproduces these files exactly.

**Port check.** After the M1d changes, `mini6-rules` self-play reproduces `baselines/m1b/` exactly at ab2 and ab3 (0 of 24 proportion tests differ at each).
