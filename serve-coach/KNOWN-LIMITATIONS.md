# Serve Coach MVP1 — known limitations

**Build:** v1.8.0 experimental personal comparison candidate · Updated 23 Dec 2026 (production release gates remain open)

Each item says whether it is **confirmed** (seen in our own tests), **documented** (stated by the browser maker, not yet observed by us), or **potential** (a risk we haven't verified).

## Scope (by design)
- Practice targets are reminders only. The experimental replay review can suggest possible serve windows using saved pose landmarks; these are not validated detections or serve counts. A missed candidate does not imply no serve occurred. No ball or racket contact detection.
- No validated technique scores or success/failure judgement. Experimental 2D phase estimates, reference comparisons and general pre-written tips remain available with explicit limitations.
- The app stores clips, movement data and notes in the browser and does not upload them. Loading the app may make requests to third-party hosts for libraries, fonts or model data. No accounts or cloud backup; browser storage may be cleared. Do not record others without permission.
- Behind and Side footage are labelled. Experimental estimates depend on camera view; which measurements each tripod position supports has not been validated.

## Storage on iPhone
- **Confirmed:** Safari did not grant this site *persistent* storage (`navigator.storage.persist()` returned false on our iPhone test). Android Chrome did grant it. So on iPhone the recordings are in "best-effort" storage that the browser is allowed to clear.
- **Confirmed:** Safari's free-space estimate was unreliable in our tests, so the app doesn't show free space on iPhone; it shows only how much Serve Coach uses.
- **Documented (WebKit):** best-effort data can be removed when the device is short of space, when the browser's overall quota is reached, or when a site hasn't been used for some time. Least-recently-used sites go first. WebKit's 2020 policy describes deleting a site's storage after **seven days of Safari use without interaction with that site**, with Home Screen web apps counting days separately. We have **not** observed this deletion and don't know exactly how current iOS applies it.
- **Potential:** a Home Screen web app may keep its storage separately from Safari, so recordings made in Safari might not appear when the app is opened from the Home Screen (and vice versa). Not yet verified on our iPhone; UAT scenario 11 checks persistence over time.
- **What the app does:** on iPhone, Progress shows a tip explaining that recordings aren't guaranteed to be kept and that the Home Screen may lower the risk. It doesn't promise a time limit.

## Recording
- **By design (from v1.7.3):** if the page is reloaded, the tab is closed or the browser crashes mid-clip, **that clip is not saved**. Partial clips were often unplayable (UAT, 8 Dec 2026: a reload lost all 8 seconds of a clip that was still listed with a length), so the app no longer keeps them. On the next visit to Record it says the clip was cut off and asks the player to record it again. Clips already saved are not affected. A clip still recording in another open tab is left alone. The *unfinished practice* banners count only saved clips (from v1.7.4; v1.7.3 also counted the cut-off clip, e.g. "3 clips" with 2 visible).
- **By design (from v1.7.4):** if a clip was stopped by an interruption (app sent to the background, browser closed) but the phone couldn't finish saving it, the clip is not kept and Record says *Your last clip was cut off before it could be saved, so it wasn't kept. Please record it again.* (v1.7.3 showed a generic *Recording error* and wrongly said the clip was saved.) If the phone's recorder itself fails mid-clip, the clip is kept up to that point, marked *interrupted*, and the message says the phone stopped the recording unexpectedly.
- **Potential (iPhone):** Safari can close the app's storage connection while the app is in the background. From v1.7.4 the app reopens it on the next save instead of failing until a reload; not yet confirmed on a phone.
- **Confirmed (by design):** locking the phone, switching apps or leaving the Record screen stops and saves the clip. Recording can't continue in the background.
- **Confirmed (simulated):** if the camera is taken by something else (e.g. a call), the clip is saved as interrupted and the camera restarts. Real phone-call behaviour still to be checked in UAT.
- **Candidate behavior (v1.7.8, pending browser/device verification):** low reported storage stops recording, and a clip is retained only when saving has succeeded. If a video chunk write or required finalization fails, the app discards the affected clip instead of reporting potentially corrupt video as saved. Previously saved clips are unchanged.
- No time limit per clip. Recording is refused below 200 MB free and stopped below 100 MB (where the browser reports free space; not on iPhone).
- Video is recorded at about 2 Mbit/s (about 15 MB per minute). Movement tracking runs at the phone's speed (typically 15–30 frames per second).

- **By design (from v1.7.3):** if body tracking can't load (for example on a weak connection at the court), recording still works. The Record screen shows the *Tracking off · you can still record* pill (v1.7.7; v1.7.5–v1.7.6: *Tracking off*; before: *Camera on · Tracking off*), and the clip is saved as video only, labelled *No movement data*, with no skeleton in Replay. *Try again* loads tracking without restarting the camera. From v1.7.5 loading gives up after 15 s (shown as *Tracking off*), and if tracking stops mid-session (no processed frames for 6 s) the pill goes back to *Tracking off*; from v1.7.7 it first dims to *Checking tracking…* after 2 s. For testing only, adding `?notracking=1` to the URL forces this state (UAT 7b).

## Safety message (from v1.7.4)
- **By design:** the *Before you serve* card is shown once per browser storage. It shows again if the site's data is cleared, in a private window, or (potential, as for recordings above) when the app is opened from the Home Screen for the first time. If the browser blocks storage, it shows on every launch.
- **By design:** the line *Warmed up? Stop if anything hurts.* is on Camera setup, which every new practice passes. *Continue practice* on Record goes straight back to recording, so it isn't shown again in that case.
- The app gives a general reminder only; it doesn't check warm-up, pain or the court area.

## Replay and skeleton
- The skeleton is the live tracking result saved during recording, not a re-analysis. Where tracking was weak during recording (poor light, body out of frame, other people in view) the replay skeleton is missing or jumps.
- Skeleton alignment is measured on a clip's first replay (10–20 seconds). If a clip has too little tracked movement, a standard per-browser alignment is used; it can be off by a fraction of a second.
- The slow-motion speeds are ½ and ¼; there is no faster-than-normal speed.

## Personal comparison and pro-style studies
- Two saved videos can be compared visually or aligned to estimated movement phases. Numerical differences require matching saved camera/court/hand setup and clear tracking; matching labels do not establish identical camera placement.
- A personal movement profile describes estimated timing and projected body movement only. No skill grade, coaching prescription or confirmed serve count.
- Named player studies are editorial and not verified movement benchmarks. The user may select a local reference file they have permission to use, align it manually, and compare visually. Reference identity is not verified; no reference file upload or persistence, no pro match score.
- An experimental pure reference pose comparison is implemented in code but not connected to player reference footage analysis. It requires genuine, compatible measured poses and independent evaluation.

## Devices
- Tested on: iPhone (Safari), Android (Chrome, Mali GPU → WASM tracking), desktop Chrome. Other browsers (Firefox, Samsung Internet, iPhone Chrome) are untested.
- Some Android GPUs (Mali) can't run tracking on the GPU; the app automatically uses the slower WASM mode, which may lower the tracking frame rate.

## Analysis features imported from Lovable (v1.7.2)
- **Not validated.** Serve phases, overhead-reach detection, elbow angles, coaching insights and drill suggestions use provisional thresholds and 2D camera-plane measurements from MoveNet. They have not been checked against annotated real serves.
- **Wrist speed in mph** on Replay is an approximate 2D estimate using an assumed 0.50 m torso length. It is not racket or ball speed, and the estimated overhead reach is not verified ball contact. Camera distance, angle and tracking confidence change the reading.
- **Coach Q&A** answers are fixed, pre-written general advice; they do not use the player's recordings.
- **Comparisons** across practices only use clips with matching side, tripod position, camera and orientation; this cannot guarantee identical camera placement. Clips with Unknown tripod position are excluded.
- **Countdown** defaults to 3 seconds (Off / 3 / 5). The 10-second countdown proposed in the five-step plan was not adopted in this version.
- **Backup** JSON holds practice data (up to 32 MB) but not videos; videos are saved separately.
