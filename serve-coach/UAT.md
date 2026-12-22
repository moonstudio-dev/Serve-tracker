# Serve Coach MVP1 — Player UAT script

**Build:** v1.4.1 or later · **URL:** https://moonstudio-dev.github.io/Serve-tracker/serve-coach/
**Devices:** iPhone (Safari), Android (Chrome); desktop Chrome for replay only.
**Before you start:** phone charged above 50%, at least 1 GB free storage, tripod, a court (or a space with room for your full serve). Check the version: add `?debug=1` to the URL; the debug panel shows `app v…`.

Mark each scenario **Pass**, **Fail** or **N/A**. For any Fail, note the device, what you did and what happened. If needed use `?debug=1` › Copy diagnostics: the JSON excludes camera thumbnails but includes device details and pose coordinates. Review it before sharing, and never send screenshots or clips containing identifiable people without their permission. A text report is sufficient.

Scope reminder: this beta records and replays practice clips with the movement skeleton. Experimental 2D movement analysis is not a validated technique assessment. It does not count serves, detect good or bad serves, score technique or provide personalised AI coaching.

---

### 0. First launch: safety card (v1.7.4 and later)
1. Use a phone that has never opened the app, or clear the site's data first (iPhone: Settings › Apps › Safari › Advanced › Website Data › remove the site; Android Chrome: tap the icon left of the address › Site settings › Delete data). Open the URL.
2. Read the card, then tap **OK, got it**. Reload the page, then close and reopen the browser.
3. Tap **Start a practice** and go on to Camera setup.

**Expected:** before anything else, a card *Before you serve* says exactly: *Warm up first: easy shoulder, arm and leg movements. Stop if you feel pain. Check your court area is clear, and keep your phone and tripod out of the way of your swing.* It has one button, *OK, got it*; tapping outside the card (or Android back) doesn't skip it. After *OK, got it* it doesn't come back on reload or reopen. Camera setup shows *Warmed up? Stop if anything hurts.* under the heading, with no tap needed, every time you start a practice. (VoiceOver/TalkBack, optional: the card's heading and text are read out when it opens.)

### 1. First practice, Behind position
1. Home › **Start a practice**. Choose **Both**, target **10**. Start practice.
2. Camera setup: choose your hand and **Behind**. Follow steps 2–5 (tripod 3–4 m behind you, hip height, phone upright). Note the distance you actually used.
3. On Record, check the chips read **Court · Deuce** and **Tripod · Behind** (v1.7.7: labelled chips with a ⇄ swap hint; a tap swaps the value and shows a confirmation such as *Court side set to Ad*).

**Expected:** setup only asks for the side once (in Practice setup); the Record screen shows the plan and your choices.

### 2. Record and switch sides
1. Record one Deuce clip of about 5 serves. Stop and save.
2. Tap the **Court** chip so it reads **Court · Ad** (confirmation message appears), record about 5 serves, save.

**Expected:** each clip appears under *This practice* with the right side; the plan line shows clips per side. The Court, Tripod and Timer chips can't be changed while recording.

### 3. Move the tripod to Side
1. Move the tripod beside you. On Record, tap the **Tripod** chip so it reads **Tripod · Side** (confirmation message appears).
2. Record a clip and save.

**Expected:** the new clip is labelled *Tripod Side*; earlier clips stay *Behind*.

### 4. Front phone camera
1. Switch **Phone camera** to **Front**. The preview is mirrored.
2. Record a short clip and save.

**Expected:** clip labelled *Front camera*; it replays unmirrored unless Mirror is on (Mirror starts on for front-camera clips).

### 5. Long clip
1. Record one clip of **at least 5 minutes** of continuous serving.

**Expected:** the screen doesn't sleep; the clip saves; Replay plays to the end with the skeleton still on your body near the end.

### 6. Interruptions
1. Start a clip, then lock the phone for 10 seconds. Unlock.
2. Start a clip, switch to another app for 10 seconds, come back.
3. (If possible) start a clip and take a phone call.

**Expected:** each time the clip is saved and marked *interrupted*, with a message on return. You can record again straight away (after a call the camera comes back within a few seconds). If the phone couldn't finish saving the clip (v1.7.4 and later), the message says *Your last clip was cut off before it could be saved, so it wasn't kept. Please record it again.* You should never see a bare *Recording error*.

### 7. Close and reopen
1. Record and save 2 clips. Start a 3rd clip and close the browser tab (or swipe the browser away). Reopen the URL.
2. Repeat, but reload the page mid-clip instead of closing the browser.

**Expected (v1.7.4 and later):** you're offered *Continue practice*, and the banner counts **only the clips you saved** (here *2 clips*, not 3). The clip you were recording is **not** kept. On Record a message says it was cut off and asks you to record it again (never *Recording error*). Clips saved earlier in the practice are all still there.

### 7b. Tracking can't load
**Option A — test flag (v1.7.4 and later, recommended on iPhone, where Safari won't open the page offline):**
1. Open `https://moonstudio-dev.github.io/Serve-tracker/serve-coach/?notracking=1` (add `&debug=1` to see *error Tracking turned off for testing* in the debug panel). The flag must be exactly `notracking=1`. It is for testing only: it makes body tracking fail to load as if the tracking server were unreachable, and changes nothing else.
2. Go to Record (start or continue a practice). Wait for the message that body tracking couldn't load.
3. Record a short clip and save it. Open it in Replay.
4. Tap *Try again*: with the flag on, tracking fails again (as if still offline), and the camera keeps running. v1.7.7: the pill shows *Loading tracking…* for about a second, then a message says *Tried again: tracking still couldn't load…*, and the details sheet says when it last tried.
5. **Afterwards, open the normal URL without `?notracking=1`** (the flag only lasts while it is in the address).

**Option B — real connection loss (Android, or iPhone if the page is already open):**
1. Open the app, then switch on flight mode (keep Wi‑Fi off) before going to Record for the first time, so body tracking can't download.
2. Wait for the message that body tracking couldn't load.

**Expected:** the pill on the video reads *Tracking off · you can still record* (v1.7.7: *Tracking off* in bold, *you can still record* smaller underneath; VoiceOver reads the whole sentence) with a separate *Try again* button (v1.7.5–v1.7.6 said only *Tracking off*; earlier versions *Camera on · Tracking off*), and the record button works. Tapping the pill (not Try again) opens a short explanation. The saved clip is labelled *No movement data* and replays without a skeleton. Option B only: turn the connection back on and tap *Try again*: tracking starts without the camera restarting.

### 8. Replay with skeleton
1. Progress › Video recordings › open several clips (Behind, Side, Front).
2. First open shows *Aligning skeleton…* then plays. Try Normal, ½ and ¼, drag the seek bar, use ±0.1 s, turn Skeleton and Mirror on and off.

**Expected:** the skeleton stays on your body at every speed and after every seek. Reopening a clip doesn't align again. Details show serving side, tripod position, phone camera and orientation.

### 9. Many clips
1. Over one or more practices, reach **15+ clips**.

**Expected:** Progress opens quickly; the storage line updates; every clip replays.

### 10. Delete
1. Delete one clip (two taps). End a practice and delete it from Progress (two taps).

**Expected:** nothing is deleted on a single tap; deleted clips are gone after reload; other clips are untouched.

3. With two saved clips, open clip A and tap Delete once. Return to Progress and immediately open clip B before the four-second confirmation expires. Tap Delete once on B. Both clips must still be present; the confirmation must refer only to clip B and a second tap must be required to delete B.

### 11. Next day
1. Without using the app, wait at least one day. Reopen it.

**Expected:** all practices and clips are still there. (iPhone: note whether you opened it in Safari or from the Home Screen.)

### 12. Desktop replay (optional)
1. On desktop Chrome, record a short clip with the webcam and replay it.

**Expected:** as scenario 8.

---

**Record on every run:** the version badge text (top right), the URL and the date, so each result is tied to the build you actually saw.

**UAT passes when** scenarios 0–10 and 7b pass on both iPhone and Android (11 and 12 recommended), with no lost clips other than the documented crash case.
