# Ace.Tennis v1.8.1 — Serve Insights experiment

This is isolated on experiment/ace-serve-insights-v181, based on the exact v1.8.0 comparison candidate (PR #10). It does not deploy or alter the release candidate.

- Open a saved clip in Replay to see Serve Insights before the detailed timeline. Toss, Trophy and Finish cards show the detected frame, visible elbow angle and wrist position; eligible side-view Trophy frames also show projected serving-side knee angle. Unsupported phases remain explicitly unavailable.
- The profile describes tracked possible serve-like movement windows. A descriptive timing nickname needs at least three eligible observations in one known saved camera setup. No score or named-player match is calculated.
- Evidence uses the existing conservative review rules and the selected recorded serving side; one jump opens a supported observed moment. Standard alignment is explicitly approximate.
- Prior comparison uses a recent eligible earlier clip with matching saved camera metadata and measured alignment. A signed median timing delta describes these observed windows, not improvement. Up to six eligible prior clips are checked; visual comparison works when numerical comparison is unavailable. The comparison button selects the exact matched pair.
- Professional study notes and local reference video are collapsed by default in an optional reference section; the Replay button opens that section. Genuine professional similarity requires lawfully sourced, same-view multi-example data and held-out validation.

Tests: 56 local deterministic regression checks pass (including 5 new summary, missing evidence, prior clip filtering and signed delta tests). All modules pass syntax checks. A focused browser test is included; the local browser executable was unavailable and Playwright binary download returned HTTP 403. The branch-only CI runs the existing lifecycle and focused synthetic browser tests. Real-device, physical player acceptance, coaching validity and reference-footage verification remain pending.
