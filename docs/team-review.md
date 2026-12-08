# Product team review: Ace.Tennis build 1.7.2

*8 December 2026 · Reviewed by the AI product team defined in [`.claude/agents/`](../.claude/agents/)*

This review is a real run of the agent team on the live app's code ([`serve-coach/`](https://github.com/moonstudio-dev/Serve-tracker/tree/integration/serve-coach/serve-coach)). Four specialist agents reviewed it **independently and in parallel**. The Team Lead then read all four reports and made the release decision.

| Reviewer | Verdict |
|---|---|
| Engineer | No blockers. 5 major issues in the recording lifecycle and privacy hardening |
| Designer | Fix recording when tracking fails, then the Record layout |
| Tennis Coach | Safe to keep live. Remove dormant unsafe advice and fix trophy detection |
| UAT Tester | **REJECT** for now: 9 of 11 scenarios passed |
| **Team Lead** | **REJECTED for wider release.** 18-item fix plan in 3 stages |

**Contents:** [Team Lead decision](#team-lead-decision) · [Engineering](#engineering-review) · [Design](#design-review) · [Tennis coaching](#tennis-coaching-review) · [UAT](#uat-review)

> **Limits of this review:** it was run in a cloud sandbox. The pose-tracking model couldn't be downloaded there, and no real phones were used. Findings that depend on real tracking or real devices are marked for re-testing on phones.

---

## Team Lead decision

The core loop of record, save and replay works, and video stays on the device. But UAT rejected the build, and a UAT blocker always blocks approval.

**Where reviewers independently agree**
- **Recording is blocked when tracking fails to load.** The Designer and UAT found this separately.
- **Video can be lost on reload or page exit.** UAT lost a whole clip, and the Engineer traced the cause to the record lifecycle.
- **The version badge (v1.1.18) doesn't match the build (1.7.2).** Engineer, Designer and UAT all flagged it.
- **Phase feedback reads like lab notes.** The Designer and UAT agree, and the Coach adds that trophy detection is unreliable.

### Fix plan
**Before the next phone UAT**
1. Allow recording whenever the camera is on, label the clip "no movement data", and show "Camera on / Tracking off". *(engineer, designer)*
2. Fix the record lifecycle races and the cached failed database open. *(engineer)*
3. Investigate the reload data loss: save partial clips or reword the promise. *(engineer)*
4. Fix the version badge and the misleading camera error. *(engineer)*
5. Delete the unused `extensionInsight` and `speedRating` code (unsafe or overpromising advice). *(engineer, tennis-coach)*
6. Add a warm-up and stop-if-pain safety message. *(tennis-coach)*
7. Re-run UAT scenarios 3 and 9 on real iOS and Android phones. *(uat-tester)*

**Before a wider release**
8. Add SRI and a CSP, or self-host the scripts and fonts, so the "stays on device" promise holds. *(engineer)*
9. Fix trophy detection before phase labels are shown as reliable. *(engineer, tennis-coach)*
10. Coaching text corrections (toss drill, net clearance, knee bend, "shadow only"). *(tennis-coach)*
11. Raise error-text contrast to WCAG AA, add a selected-state marker, and restore 48 px touch targets. *(designer)*
12. Fix the multi-tab recovery bug, and add a headless test for the start, stop and visibility races. *(engineer)*
13. Confirm that the published sample images contain no personal imagery. *(engineer)*
14. Full UAT sign-off on real phones, in sunlight, in both orientations. *(uat-tester)*

**Next design sprint**
15. Sticky, full-width record button, a collapsed setup summary and a landscape layout. *(designer)*
16. Post-recording "Your serve" screen with phase thumbnails and one key cue. *(designer, tennis-coach)*
17. "Same as last time" quick start, simpler Deuce/Ad counters, and a shorter Progress screen. *(designer)*
18. Check thresholds against coach-annotated footage that includes left-handed players. *(tennis-coach)*

The current demo can stay live, because the unsafe advice exists only in code the UI doesn't show.

> **DECISION: REJECTED for wider release**
> **Reason:** UAT rejected the build. Two reviewers independently found the recording block when tracking fails, and there is unresolved video loss on reload.
> **Next step:** re-submit for phone UAT once items 1–7 are done. A wider release needs items 8–14 as well.

---

## Engineering review

**Summary:** recorded video stays on the device: no code uploads clips, poses or notes. All 37 JavaScript modules pass a syntax check, and the app loads in headless Chrome with no console errors. **No Blockers.** The five Major findings are race conditions and leaks in the recording and camera lifecycle, plus third-party scripts loaded with no integrity check on a page that has camera access.

### Major
1. **Camera stays off after a quick app switch while recording** (`js/record.js:547-566`). The hidden handler waits for `stopClip` (up to about 4 s) before calling `preview.stop()`. If the user comes back during that wait, the delayed stop turns the camera off while the page is visible, and the Record button stays disabled. *Fix:* stop the preview before the await, or re-check `document.hidden` after it.
2. **A failed recorder start leaks the MediaRecorder and the wake lock** (`js/recorder.js:347-369`, `js/session.js:158-170`). The screen wake lock is never released, which drains the battery. *Fix:* call `await this.rec?.stop()` in the catch block.
3. **`stopClip` called while a clip is starting breaks** (`js/record.js:540` → `js/session.js:236-246`). The start can still switch to "recording" after the user has left the screen. *Fix:* add a cancel flag that `startClip` checks after each await.
4. **Third-party scripts load with no integrity check (SRI) and the page has no CSP** (`index.html:423-426`, `js/pose.js:19`). CDN code runs with access to the camera and to IndexedDB video, so the "stays on device" promise depends on that CDN. Google Fonts also sends users' IP addresses to a third party. *Fix:* add SRI, or self-host the libraries and fonts, and add a CSP `connect-src` restriction.
5. **One blocked database open breaks storage until reload** (`js/store.js:140-143`). The rejected promise stays cached, so later clip saves fail. *Fix:* reset `dbPromise` in `onblocked`.

### Minor
6. `js/camera.js:144-148`: stopping the camera during the 600 ms wait throws and shows a misleading error.
7. `js/app.js:493`: crash recovery runs on every load, so a second open tab can mark the first tab's live clip as "interrupted".
8. `js/record.js:567`: a clip can't finish saving on `pagehide`, so it relies on recovery at the next launch. List this in KNOWN-LIMITATIONS.
9. `index.html:477`: the visible version is hardcoded as `v1.1.18`, while the build is 1.7.2. This will confuse testers.
10. `js/pose.js:121-140`: errors from each frame are swallowed silently, with no message to the user.
11. The published folder holds `my_serve.jpg`, `pair_*.jpg` and a zip next to the app. Confirm that none of them is personal imagery.

### Tests
- There is no automated test suite. `node --check` passed on all 37 modules.
- Headless Chrome with a fake camera rendered `#home` with 0 console errors. MoveNet and recording were not exercised because the model host is blocked in the sandbox. No real phones were tested.

### Recommendation for the Team Lead
Fix Majors 1–3 before the next phone UAT. Each fix is small, and together they cover the core record, save and resume flow. Treat Major 4 as a privacy item before any wider release. Bundle Major 5 and Minors 6, 7 and 9 into the same patch. Then add a headless test for the start, stop and visibility races.

---

## Design review

Tested in headless Chromium at iPhone 13 size with a simulated camera. The pose-tracking model could not load in the sandbox.

### Top 3 issues
1. **Recording is blocked when body tracking fails to load, even though Readiness says it isn't.** Readiness says "You can still record video", but on Record the preview is live, the status reads "Camera off" and *Start recording* stays disabled (`js/preview.js:45` requires pose tracking to be running). Courts often have weak signal, so this can stop a session completely. *Fix:* enable recording when the camera is on, and label the clip "no movement data".
2. **The record button is about 2 screens down.** It sits below the plan box and the setup toggles, at half width. In landscape only the header and the top of the preview are visible. *Fix:* make Record a full-width, sticky, thumb-zone button of at least 64 px, collapse the setup toggles into a summary row, and add a landscape layout.
3. **Phase feedback is hard to find and mostly text.** The coach comparison sits deep in Progress and covers only toss, trophy and finish. Each result is a sentence such as "camera-view estimate 142°; illustration 165°". *Fix:* after a clip is saved, show a "Your serve" result with a strip of phase thumbnails, each with an ok / check marker, one key cue, and the details behind a tap.

### Full list
- **Record:** the error text has very low contrast (1.64:1). It fails WCAG and can't be read in sunlight.
- **Record:** "Camera off" shows while the picture is live. Split it into "Camera on" and "Tracking off".
- **Record:** the plan box ("0 clips · aim 10 serves | Ad: 0 clips…") is dense. Use two counters, Deuce 0/10 and Ad 0/10.
- **Flow:** it takes 5 steps plus a handedness screen before the first recording. Offer a one-tap "Same as last time" on Home.
- **Camera setup:** the selected card is shown only by a lime ring (1.17:1). Add a check icon or a "Selected" label.
- **Practice:** disabled controls at 40% opacity look almost invisible. Add helper text that says why they are disabled.
- **Progress:** the screen is very long. Put coaching first and move backup and journal into Settings.
- **Replay:** some buttons are under 44 px. Restore a 48 px minimum height.
- **Consistency:** hard-coded colours bypass the design tokens, and the version badge says v1.1.18 while the build is 1.7.2.
- **Accessibility:** phase tabs mix `role=tab` and `aria-pressed`, and the session ball grid has no text alternative.

### What works well
- Clear design tokens, a dark theme, visible focus outlines and reduced-motion support.
- A legible typeface, strong headings and mostly 44–56 px buttons.
- A 5-step journey indicator with proper ARIA, and clear tripod placement diagrams.
- Honest wording: estimates are flagged and nothing is overstated.
- Countdown with tap-to-cancel, and a two-step delete.

### Recommendation for the Team Lead
Fix issue 1 first: on poor connectivity it blocks the core task. Then do the Record layout and contrast fixes. After that, plan one design sprint on a post-recording "Your serve" result screen. Retest on real phones in sunlight, in both orientations.

---

## Tennis coaching review

Scope: the coaching text, drills, thresholds and phase logic in `serve-coach/js/` and `index.html`. Most of the content is sound, conservative and hand-neutral. Left-handers are handled correctly: the serving arm comes from the recorded hand, the reference poses are mirrored, and the side-on tripod tip changes with the hand (`app.js:213`). The problems are in dormant code and in how phases are labelled.

### Incorrect or unsafe (must fix)
1. **`contact-analysis.js:69`** `"Bent-arm contact detected. Toss higher and hit at peak reach to clear the net."` A higher toss does not fix a bent arm at contact. The usual causes are a toss that is too far back or too low relative to the swing, or late timing. Line 68, `"...will unlock extra power"`, overpromises from a 2D estimate. This code isn't shown in the UI yet. Change it to: *"Your arm looked bent at the highest point in this view. Toss slightly in front and reach up to the ball without locking the elbow."* Or delete `extensionInsight`.
2. **`features.js:16-20`** `speedRating()` labels players as "Beginner/Club/Advanced/Pro Pace" from an unmeasured racket speed (assumed multiplier 1.75, 0.50 m torso). This misjudges a player's level and pushes them to swing harder, which raises shoulder and elbow load. `analyzeSwingSpeed` is not called anywhere, so delete both functions.

### Misleading or incomplete (should fix)
3. **`serve-phases.js:70-81`** finds "Trophy" by stepping back from reach to the latest frame with the elbow at 45-115°. Going backwards, the first bent-elbow frame is usually the racket drop, not the trophy. The same applies to `trophyHoldSeconds` and to the preparation frame in `coaching-insights.js:80-88`. Fix: also require the serving wrist to be above the elbow, and take the earliest qualifying frame in the window.
4. **`coach-qa.js:81`** toss drill: "lay a racket on the ground just inside the baseline in front of you". It gives no sideways position. Change it to: *"about a racket-length in front of your front foot and slightly towards your hitting-arm side (for a flat or slice serve)."*
5. **`coach-qa.js:17`** "roughly 2 to 3 feet above the tape" is right for spin serves but too high for a flat first serve. Say so.
6. **No safety guidance anywhere.** There is no warm-up advice or stop-if-pain message. Add: *"Warm up your shoulder before serving and stop if you feel pain in the shoulder, elbow, wrist or lower back."*
7. **`phase-reference.js:13-16`**: the trophy illustration shows no knee bend, which contradicts `coach-qa.js:48` ("knees are bent").

### Suggestions
- Missing topics: stance (platform or pinpoint), leg drive and landing, and the follow-through.
- Flat, slice and kick serves are not covered, which is acceptable for beginners. If kick is added, keep it behind an intermediate-level option and never cue a hard back arch.
- Mark the "Trophy freeze" drill as *shadow only*.
- Thresholds worth keeping: the 165° extension threshold with "without forcing or locking the elbow", the low drill volumes (2×6 and 2×8 shadow serves), and the continental grip and pronation explanations.

### Recommendation for the Team Lead
Safe to keep live as long as the dormant `extensionInsight` and `speedRating` code stays out of the UI. Delete it now. Fix the trophy detection before showing phase labels as reliable. Items 4-7 are short text edits. Validate all thresholds against footage annotated by a coach, including left-handed players.

---

## UAT review
*Tested as a recreational club player (NTRP 3.0–3.5).*

**How I tested.** I served the app locally and drove it with Playwright as an iPhone 13 with a fake camera. The sandbox blocks the download of the body-tracking model, so real pose tracking was **not testable**. To get past that, a test-only stub returned a made-up skeleton (marked [stub] below), so only the screens, recording, saving and navigation were really exercised.

| # | Scenario | Expected | Actual | Result |
|---|---|---|---|---|
| 1 | First-time user, Home to Readiness | Clear guided path | Clear 5-step bar and plain wording | Pass |
| 2 | Setup flow (Behind and Side tripod) | Tripod guidance and summary | Distance and steps shown ("About 7 m, 8 big steps") | Pass |
| 3 | Tracking fails to load (real) | "You can still record video" | Record shows "Camera off" and **Start recording stays disabled** | **Fail** |
| 4 | Record and stop, both sides [stub] | Clip saved with side | "Clip 1 saved… Deuce · 0:06". Side locked while recording, countdown can be cancelled | Pass |
| 5 | Replay and slow motion [stub] | Smooth controls | ¼ speed, ±0.1 s stepping, seek and skeleton toggle all worked | Pass |
| 6 | Progress and notes [stub] | Note kept after reload | Kept, and the coach topics are readable | Pass |
| 7 | Camera permission denied | Plain explanation | Clear message, with a Try again button | Pass |
| 8 | Leave the page mid-recording [stub] | Clip saved, told on return | Saved, message shown on return | Pass |
| 9 | Reload during recording [stub] | Clip kept, maybe a few seconds short | Clip listed but marked **"no video saved"**: all 8 s lost | **Fail** (re-check on a real phone; may be a headless browser quirk) |
| 10 | Reload after recording, then End practice [stub] | Clip kept | Kept. "Practice ended: 1 clip." | Pass |
| 11 | Delete [stub] | Nothing deleted on one tap | Two-tap delete | Pass |

Not covered: real phones, real tracking accuracy, phone lock and phone calls, long clips.

### What frustrated me
- On a bad connection I'm told I can still record, then the record button stays greyed out. At the court that's a dead end.
- Reloading mid-clip lost the whole video, even though the clip still shows a length.
- "You and your coach" reads like lab notes ("Trophy · 0.000 s · Preview — not a detected phase"). I wouldn't know what to do with it.
- Dates appear in two styles, and the version badge (v1.1.18) doesn't match the build (1.7.2).
- Home never told me what to practise next.

### What I liked
- The setup is friendly: step bar, tripod pictures, "8 big steps".
- Big countdown that I can tap to cancel, and clear "Clip saved" confirmations.
- Honest notes about iPhone storage and the limits of the wrist-speed estimate.
- Slow motion and frame-stepping are easy to use.

### Verdict: **REJECT (for now)**
The core record, save and replay loop works. Two things block acceptance: (1) when tracking can't load, the app promises recording but blocks it; (2) a reload mid-recording lost all the video, which needs re-testing on real phones against the "only the last few seconds lost" promise.
