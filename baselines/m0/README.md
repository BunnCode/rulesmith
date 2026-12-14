# M0 baselines

Reference results from the M0 engine after the 2026-12-13 review pass (before the first commit, so `provenance.gitCommit` is null). Use them to check that refactors (e.g. the Game v2 port in M1a) don't change behaviour.

Reproduce:

```sh
npm run sweep -- --exp mini6-rules         # default --seed 1000
npm run sweep -- --exp mini6-knight-swap
```

How to compare: `npm run compare -- --run results/<new>.json --base baselines/m0/mini6-rules.json` (two-proportion tests per variant, Holm-corrected; exits non-zero if anything differs). Exact numbers will change whenever the random-number consumption order changes (e.g. different move ordering). Compare metrics within their confidence intervals instead. 200 self-play games gives about ±7 points on win shares; draw rate and length are much tighter.

**Known false positives in these files:** `SEAT-BIAS` on `pawn=double` (58%) and on `N=wazir+dabbaba WD` (42%). 1,000-game confirmation runs gave 46.3% [43.0–49.6] and 51.2% [47.8–54.7]. See docs/research.md §3 and `scripts/review-2026-12/confirm-flags.mts`. Treat flags in single sweeps as hypotheses.

**M1a port check (2026-12-13).** Re-running both experiments after the Game v2 port (chance nodes, agent API v2, per-player evaluation, move ordering via `moveHints`): 0 of 48 proportion tests differ after Holm correction; lengths and branching within a few percent.
