# Ace.Tennis v1.8.0 — player-facing comparison
23 December 2026. Candidate branch only; preserve production and earlier reliability candidate.

## Implemented
- Personal recording comparison surfaced in Progress, with direct Replay access, saved clip pairing, independent playback, phase alignment and manual comparison.
- Personal movement profile from stored MoveNet samples and candidate serve-like windows. Timing, eligible side-view knee observations, repeatability where supported. No skill score.
- Educational Nadal, Djokovic and Sinner studies, linked to original Reuters/ATP reporting. No embedded player images/videos, ground truth measurements or implied endorsement.
- User-selected reference video compared visually, local ephemeral object URL, manually set alignment points and shared scrubber. Reference identity and provenance are not verified; users must have permission to use files.
- Standalone reference angular-series calculator for future measured footage. No named-match result or professional percentage shown in the UI.

## Next step to enable an actual professional similarity result
1. Secure appropriately licensed reference footage, consent/rights where required, and reliable person identity, camera orientation, handedness, frame rate, version/date of serve, and multiple examples per player.
2. Extract pose sequences in the same model and coordinate space, with confidence filtering and temporal phase alignment; evaluate camera bias and mirroring explicitly.
3. Evaluate within-player variation and between-player separation on held-out recordings; establish reliability, abstention and a comprehensible similarity metric. Show evidence and uncertainty, not an official rating or promise of copying professional technique.
4. Only then enable a result such as "closest reference style" with source, version and limits. The current visual exploration is not that result.
