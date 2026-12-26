# Ace.Tennis v1.8.1 — Serve Insights experiment

This is isolated on experiment/ace-serve-insights-v181, based on the exact v1.8.0 comparison candidate (PR #10). It does not deploy or alter the release candidate.

- Open a saved clip in Replay to see Serve Insights before the detailed timeline. Toss, Trophy and Finish cards show the detected frame, visible elbow angle and wrist position; eligible side-view Trophy frames also show projected serving-side knee angle. Unsupported phases remain explicitly unavailable.
- The profile describes tracked possible serve-like movement windows. A descriptive timing nickname needs at least three eligible observations in one known saved camera setup. No score or named-player match is calculated.
- Evidence uses the existing conservative review rules and the selected recorded serving side; one jump opens a supported observed moment. Standard alignment is explicitly approximate.
- Prior comparison uses a recent eligible earlier clip with matching saved camera metadata and measured alignment. A signed median timing delta describes these observed windows, not improvement. Up to six eligible prior clips are checked; visual comparison works when numerical comparison is unavailable. The comparison button selects the exact matched pair.
- Professional study notes and local reference video are collapsed by default in an optional reference section; the Replay button opens that section. Genuine professional similarity requires lawfully sourced, same-view multi-example data and held-out validation.

Tests: 56 local deterministic regression checks pass (including 5 new summary, missing evidence, prior clip filtering and signed delta tests). All modules pass syntax checks. A focused browser test is included; the local browser executable was unavailable and Playwright binary download returned HTTP 403. The branch-only CI runs the existing lifecycle and focused synthetic browser tests. Real-device, physical player acceptance, coaching validity and reference-footage verification remain pending.

## 26 December isolated follow-up: recording outcomes
- Candidate windows remain possible serve-like moments, not a confirmed full-serve count or ball detection. Player may mark Target, In (off target), Out/net, Unknown, or Retry. Only explicitly marked Target/In/Out contribute to the known outcome denominator; retry and unknown are excluded and separately counted.
- Labels are local clip fields keyed by detector version/arm and original pose timestamps; no video, pose, cloud upload, or account changes. Candidate tap seeks to its estimated overhead reach and per-candidate Toss/Trophy/Finish evidence jumps are available where supported.
- The existing comparison remains an optional visual comparison, not a validated aligned two-skeleton X-ray. Professional reference data is not enabled. Next slice must implement/test visual comparison for matched same-view player reference and manual missing-moment correction; professional identity/rights/calibration remain gates.
- Deterministic suite: 57/57 passed. Synthetic browser persistence regression added; local system Chromium launcher exists but actual executable is absent, so full physical/browser UAT is not claimed.
