# M1b baselines

Reference results from the M1b engine (2026-12-13), in result format 2: a full report per variant and self-play strength, with CIs, brief checks, baseline differences, confirmation runs and findings. Use them to check that refactors don't change behaviour. The `.records.jsonl` files are not committed (tens of MB); re-run to get them.

Reproduce (default `--seed 1000`):

```sh
npm run sweep -- --exp mini6-rules         # ab2 and ab3 self-play, skill ab3 vs ab2, ladder random/ab1/ab2/ab3
npm run sweep -- --exp mini6-knight-swap   # ab2 self-play, adaptive to ±4 points on first-player share (cap 1,000 games)
```

Compare:

```sh
npm run compare -- --run results/<new>.json --base baselines/m1b/mini6-rules.json --agent ab3
```

`--agent` picks the self-play strength (default: the first). Proportion tests are Holm-corrected; the command exits non-zero if anything differs. Exact numbers change whenever random-number consumption changes; compare within CIs.

Files: `mini6-rules.{json,csv}` (run 2026-12-14T02-57-45: 9,920 games, 34 confirmed findings) and `mini6-knight-swap.{json,csv}` (run 2026-12-14T03-05-29: 800 self-play games per variant plus 1,000-game confirmations, 19 confirmed, 1 not confirmed).

**Port check.** These runs agree with `baselines/m0/` at ab2: 0 of 24 proportion tests differ, for `mini6-rules` and for `mini6-knight-swap`. Lead changes, comebacks and mop-up are **not** comparable with M0: they are now measured on calibrated win probability. Branching is now a per-game mean averaged over games (so it has a CI), not pooled over all plies, which moves it by a few percent.

What these runs found is summarised in plan.md ("What M1b's first runs showed") and docs/research.md §3, pitfall 9.
