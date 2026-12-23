# Next sprint: validate local serve review

**Release state:** experimental rules, not a validated tennis coach. A local pose model
estimates 2D body landmarks. It does not track racket, ball, actual impact, serve
outcome or true joint mechanics. The detector proposes possible movement windows;
the review describes only supported landmark relationships within each window.
No score, personal correction, automatic recommendation or comparison is justified
by synthetic tests alone. The handbook practice cue is fixed general guidance.

## Build/test sequence

1. **Freeze and document.** Record commit, browser/backend, selected serving side,
   pose/video sync offset and rule versions. Run syntax checks, candidate-unit
   tests, evidence-unit tests and existing lifecycle regression tests. Inspect all
   user-facing wording and unsupported/no-candidate states.
2. **Create a small consenting-adult ground-truth set on devices.** Suggested
   starting target: 100 recorded serves (including repeated serves, left and right
   sides, side and behind camera positions, different heights/lighting/clothing,
   partial occlusion and variable frame rate) plus 50 non-serve examples (walking,
   stretching, toss-only, shadow swings, returns, camera movements). Include clips
   with zero, one and multiple serves. No unsolicited filming or identifying
   thumbnails in shared diagnostics; keep clips local unless separate informed
   permission and an appropriate storage/deletion process are in place.
3. **Annotate independently before running predictions.** Two tennis-knowledgeable
   reviewers mark possible serve intervals and visibly supported projected
   landmark relationships, label occluded/indeterminate frames, and resolve
   disagreements. They distinguish ball impact (manual only, if visible) from
   approximate overhead reach. A candidate not matched to a visible serve is a
   false positive, even if its pose looks similar (e.g. a convincing shadow swing).
   Split participants/clips by subject into tuning and untouched test sets; do not
   tune rules against the final test clips.
4. **Score the held-out set.** Record counts, precision/recall for possible
   candidates with one-to-one temporal matching, false positives per non-serve
   clip and per minute, duplicates and missed candidates. For every supported
   observation record exact human-confirmed/contradicted/unjudgeable counts and
   timestamp error relative to manually marked visible intervals. Report
   abstention rate and results by side/view/device; pair every percentage with
   its numerator/denominator. Include sync error and false evidence from clips
   without real serves. Do not present confidence as a probability.
5. **Run device UAT.** Real iOS Safari and Android Chrome, at least one lower-end
   phone; permissions denied, no tracking/CDN failure, slow model load, orientation
   changes, long clips, replay seeks, multiple candidates, pause/restart and clip
   delete/clear. Confirm video-relative evidence jumps to the intended frame,
   no stale review across clips, local storage/deletion and no unexpected camera
   or media uploads. Check accessibility at mobile sizes and with keyboard/AT.

## Proposed pilot gates (acceptance targets, not measured results)

- All deterministic regression tests green; no camera, deletion, data leakage or
  unsupported claims at P0/P1 severity. Explicitly document any untested device.
- Target at least 90% held-out candidate precision and 80% recall; show raw counts,
  false positives, duplicates and subgroup failures rather than hiding low coverage.
  Results based on a small sample are provisional. If not met, retain the
  experimental label or disable automatic candidate review.
- **Zero contradicted or unjudgeable observations presented as supported in the
  reviewed held-out pilot.** Evidence windows must be independently verifiable on
  replay, within the visible interval (with actual sampled-frame resolution and
  measured alignment error disclosed). Zero pilot errors does not imply general
  accuracy; tune on separate footage, then retest. Abstain rather than speculate.
- No comparison or personalised coaching until a separate reliability/usefulness
  study establishes repeatability across viewpoints and validates each claim.
- Keep the launch limited to informed adult beta volunteers until device, local
  data privacy, external dependency integrity and held-out footage gates pass.
  Record misses and abstentions prominently, and provide a simple way to report
  incorrect or missing observations without sending unreviewed images.
