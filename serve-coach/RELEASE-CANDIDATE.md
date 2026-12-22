# Ace.Tennis beta release candidate — 22 December 2026

**Candidate version:** v1.7.8.

**Target:** controlled beta by 24 December 2026, only if the release gates pass. Source baseline: `integration/serve-coach` at commit `7ff68268fdc77e1cbc700586aa97a61f44e64144` (v1.7.7). Work is isolated on `release/ace-tennis-beta-2026-12-24`; do not deploy an unverified candidate.

## Scope

The core beta records tennis practice in the browser and allows local replay, slow motion and stored movement overlays. Video-only recording must work when tracking is unavailable. Existing phase estimates, wrist-speed estimates, reference comparisons and fixed general advice must be clearly marked experimental; they are not validated technique assessments or AI-personalised coaching. No new feature development, accounts, cloud sync or payments in this sprint.

## Release gates (results must be linked to the exact candidate commit)

| Gate | Acceptance condition | Status at preparation |
| --- | --- | --- |
| Core lifecycle | No unresolved critical camera, save, recovery, replay or data-loss issues; regression tests run against the candidate | Nine isolated mock regression tests passed; full browser and device tests pending |
| Device matrix | UAT 0–10 including 7b from `UAT.md` pass on iPhone Safari and Android Chrome; saved clips persist on reopen | Pending physical tests |
| Player acceptance | Three regular tennis players complete setup, record, save, replay, and find their practice; findings recorded and blockers resolved | Pending real-player UAT |
| Claims and safety | Honest tracking status, accurate storage warnings, no unsupported coaching/speed claims and no inadvertent cross-clip deletion | Pending review/test |
| Privacy and security | Review third-party scripts/model dependencies and public legacy assets; no app-level video upload, clear device-storage limitations; verify diagnostics do not include thumbnails | Pending |
| Release verification | Candidate approved against above, deployed build version and URL verified; prior production revision is rollback target | Pending |

The 8 December review of v1.7.2 was a simulated-camera/stub tracking review, not physical player acceptance. It found 9/11 passing scenarios. v1.7.7 contains subsequent fixes; these need regression checks rather than being assumed to have passed. The local cloud environment's Chromium executable is unavailable, so full browser regression cannot be claimed from the local run. All 37 JS modules passed syntax checks. Nine deterministic mock regression tests passed (camera request generations and ended stream recovery, failed chunk/finalization handling, stale callbacks, movement labels). These do not establish phone, real MediaRecorder, IndexedDB or pose-model reliability.

## Known limitations to carry forward

- The app requires camera permission and may need connectivity to retrieve the pose model. Tracking unavailable is not a recording failure.
- Reloading or closing during an active clip may discard that clip; previously completed clips must remain intact. Do not imply that interrupted video was saved before persistence succeeds.
- Browser-managed storage can be cleared or evicted. Players should export important videos. No account or cloud backup.
- No validated biomechanical scores or verified ball/racket speed; fixed general advice is not personalised coaching.
- Public legacy images should be checked for permission/provenance before wider distribution. Third-party executable dependency integrity and network behavior require verification before a wider launch.

## Evidence record

For each test capture the candidate version, device/browser, clip length, test scenario, expected versus observed result, and issue severity. For any failed scenario, use non-identifying screenshots only and review diagnostics before sharing. Never include videos or camera images without permission.

## Release decision

**NOT READY / pending evidence.** A controlled beta can ship only after critical defects are resolved and real-device/player acceptance and privacy gates pass. If 24 December is missed, hold the current live demo and continue targeted testing rather than weakening the gates.
