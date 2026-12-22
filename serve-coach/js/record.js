/*
 * record.js — the Record screen.
 *
 * Live camera + skeleton → Start recording → Stop (clip saved) → change side or camera →
 * next clip … → End practice. Clips belong to the open practice session; a reload offers to
 * continue it. Camera and side are locked while a clip is recording. Leaving the screen or
 * the app (phone locked, app switched) stops and saves the running clip.
 *
 * v1.7.5 (#27/#29): full-screen camera layout. A status pill on the video shows tracking
 * ("Loading tracking…" → "Tracking you" or "Tracking off" + Try again; loading gives up after
 * 15 s). Tapping the pill opens plain-words details. Court side, tripod and timer are chips
 * that cycle on tap (same prefs as before); the clip count opens "This practice" (clip list,
 * phone camera, End practice).
 *
 * v1.7.6: fourth pill state "Not tracking you" (tracking runs, nobody in the picture; no Try
 * again, stays full size). "Tracking off" after 6 s now means no frames were processed at all.
 *
 * v1.7.7 (#31–#34): Try again shows "Loading tracking…" for at least 1 s and says when it
 * failed again; the off pill reads "Tracking off · you can still record" (two lines); chips
 * have visible labels, a swap hint and a confirmation for every change (timer locked while
 * recording); after 2 s without processed frames the pill dims to "Checking tracking…".
 */

import * as store from "./store.js";
import { KEYS, prefs } from "./store.js";
import { Preview } from "./preview.js";
import { PracticeSession, StorageLowError } from "./session.js";
import { getPoseInfo } from "./pose.js";
import { planText, planSides } from "./practice.js";
import { tripodName } from "./labels.js";

const $ = (id) => document.getElementById(id);
const fmtTime = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
};
const fmtMB = (b) => (b / 1e6 >= 10 ? Math.round(b / 1e6) : (b / 1e6).toFixed(1)) + " MB";
const sideName = (s) => (s === "ad" ? "Ad" : s === "deuce" ? "Deuce" : "–");
const camName = (c) => (c && c.facing === "user" ? "Front" : "Rear");
// Shown whenever a clip was cut off and not kept (reload, closed browser, failed save).
const CUT_OFF_MSG =
  "Your last clip was cut off before it could be saved, so it wasn’t kept. Please record it again.";
const when = (iso) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export function initRecord({ debug, openClip }) {
  const practice = new PracticeSession();
  const preview = new Preview(
    {
      video: $("recVideo"),
      canvas: $("recCanvas"),
      box: $("recBox"),
      status: $("recStatus"),
      retry: $("recRetry"),
    },
    { debug, onPoses: onPoses, onTracking: (st) => setTrack(st) },
  );
  let active = false; // Record screen showing
  let side = (prefs.get(KEYS.cfg) || {}).side || "deuce";
  let facing = prefs.get(KEYS.camera) || "environment";
  // Tripod position: where the tripod physically stands (Behind / Side). Separate from serving
  // side and phone camera. Never defaulted: unset until the player chooses it.
  let tripod = (prefs.get(KEYS.cfg) || {}).position || null;
  let timer = null;
  let interruptedWhileAway = false;
  let counting = null; // hands-free countdown in progress (see below)

  /* ---------- tracking status pill ----------
   * Four states; the icon and the words change, not only the colour. The pill is a polite
   * live region, so a change is announced once (the text is only rewritten on a change).
   * "on" = tracking runs and sees someone; "none" = tracking runs but nobody is in the picture
   * (preview.js decides, with a 1 s debounce). Only "Tracking you" shrinks to its icon after
   * 3 s (the words stay for screen readers); "Not tracking you" stays full size.
   * If no frames are processed for TRACK_STALL_MS once the pose loop runs, tracking has
   * stopped and the pill goes to "off". Frames with nobody in them still count as processed.
   */
  // v1.7.7 #32: the off pill says recording still works. " · " splits it into two visible lines
  // (the " · " itself is only for screen readers), so the text read out is the full sentence.
  const PILL = {
    loading: "Loading tracking…",
    off: "Tracking off · you can still record",
    on: "Tracking you",
    none: "Not tracking you",
    check: "Checking tracking…",
  };
  const HEAD = { ...PILL, off: "Tracking off" }; // details sheet heading
  const TRACK_STALL_MS = 6000;
  // #34: no processed frames for this long: dim the pill and say "Checking tracking…".
  const TRACK_CHECK_MS = 2000;
  // #31: after Try again, "Loading tracking…" stays at least this long, even if it fails sooner.
  const RETRY_MIN_MS = 1000;
  let trackState = "loading";
  let checking = false;
  let miniTimer = null;
  let retryUntil = 0; // performance.now() until which "off" waits after a Try again tap
  let retryTimer = null;
  let retried = false; // a Try again is in progress (for the "still couldn't load" message)
  let retryFailedAt = null; // Date of the last Try again that failed, shown in the details sheet
  function onPoses(poses, tGrab, video) {
    const p = poses && poses[0];
    practice.addPose(p ? p.keypoints : null, tGrab, video.videoWidth, video.videoHeight);
    if (checking) setChecking(false); // frames are back: straight back to the real state
  }
  function setTrack(st) {
    clearTimeout(retryTimer);
    const wait = retryUntil - performance.now();
    if (st === "off" && wait > 0) {
      // Keep "Loading tracking…" up for the rest of the second, so the tap visibly did something.
      retryTimer = setTimeout(() => setTrack(st), wait);
      return;
    }
    trackState = st;
    checking = false;
    if (retried && st !== "loading") {
      retried = false;
      if (st === "off") {
        retryFailedAt = new Date();
        if (active)
          msg("Tried again: tracking still couldn’t load. You can still record without movement data.", "error");
      } else retryFailedAt = null;
    }
    paintPill();
  }
  function setChecking(on) {
    on = on && (trackState === "on" || trackState === "none");
    if (on === checking) return;
    checking = on;
    paintPill();
  }
  function tryAgain() {
    // Only a tracking reload gets the minimum loading time; a camera restart has its own messages.
    if (preview.cameraOn && preview.trackingFailed) {
      retryUntil = performance.now() + RETRY_MIN_MS;
      retried = true;
    }
    preview.retry();
  }
  function setPillText(text) {
    const el = $("recPillText");
    const [main, sub] = text.split(" · ");
    const parts = [document.createTextNode(main)];
    if (sub) {
      const sep = document.createElement("span");
      sep.className = "vh";
      sep.textContent = " · ";
      const s2 = document.createElement("span");
      s2.className = "pill-sub";
      s2.textContent = sub;
      parts.push(sep, s2);
    }
    el.replaceChildren(...parts);
  }
  function paintPill() {
    const pill = $("recPill");
    pill.hidden = !(active && preview.cameraOn); // camera messages use #recStatus instead
    const key = trackState + (checking ? "+check" : "");
    if (pill.dataset.k === key) return;
    const stateChanged = pill.dataset.s !== trackState;
    pill.dataset.k = key;
    pill.dataset.s = trackState;
    pill.classList.toggle("checking", checking);
    setPillText(checking ? PILL.check : PILL[trackState]);
    $("recPillRetry").hidden = trackState !== "off";
    if (stateChanged) {
      clearTimeout(miniTimer);
      pill.classList.remove("mini");
      if (trackState === "on") miniTimer = setTimeout(() => pill.classList.add("mini"), 3000);
    }
    if ($("recInfo").open) fillInfo();
  }
  function fillInfo() {
    const why = preview.trackingError;
    $("recInfoH").textContent = checking ? PILL.check : HEAD[trackState];
    if (checking) {
      $("recInfoText").textContent =
        "No new pictures have been checked for a couple of seconds. If this lasts, tracking will show as off. You can keep recording.";
      $("recInfoRetry").hidden = true;
      return;
    }
    $("recInfoText").textContent =
      trackState === "on"
        ? "Body tracking is on. Movement data can be saved for replay while your body is visible."
        : trackState === "none"
          ? "Tracking is on, but it can’t see you. Step into the picture so your whole body shows, from head to feet."
          : trackState === "loading"
          ? "Body tracking is loading. This can take a few seconds on a slow connection. You can record now, but clips started before it loads won’t have movement data."
          : why === "dropped"
            ? "Body tracking stopped working, so new clips won’t have movement data. You can still record. Tap Try again to restart it."
            : (why === "timeout"
                ? "Body tracking took too long to load, so clips won’t have movement data."
                : "Body tracking couldn’t load, so clips won’t have movement data.") +
              " You can still record. Check your connection and tap Try again.";
    // #31: say that Try again did run, and when.
    if (trackState === "off" && retryFailedAt)
      $("recInfoText").textContent +=
        ` Last tried at ${retryFailedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}: still not working.`;
    $("recInfoRetry").hidden = trackState !== "off";
  }
  function openDialog(d) {
    if (d.open) return;
    if (typeof d.showModal === "function") d.showModal();
    else {
      d.classList.add("no-modal");
      d.setAttribute("open", "");
    }
  }
  function closeDialog(d) {
    if (typeof d.close === "function" && d.open) d.close();
    else d.removeAttribute("open");
    d.classList.remove("no-modal");
  }
  $("recPillInfo").addEventListener("click", () => {
    fillInfo();
    openDialog($("recInfo"));
  });
  $("recPillRetry").addEventListener("click", tryAgain);
  $("recInfoRetry").addEventListener("click", () => {
    closeDialog($("recInfo"));
    tryAgain();
  });
  $("recInfoClose").addEventListener("click", () => closeDialog($("recInfo")));
  $("recClipsBtn").addEventListener("click", () => openDialog($("recSheet")));
  $("recSheetClose").addEventListener("click", () => closeDialog($("recSheet")));
  $("recCheck").addEventListener("click", () => closeDialog($("recSheet")));
  // Tracking that stops mid-session (loop ended, or no frames processed for a while) goes back
  // to "off". An empty picture is not a stop: those frames are processed and keep the clock
  // fresh, and show "Not tracking you" instead.
  // v1.7.7 #34: after TRACK_CHECK_MS without processed frames the pill dims ("Checking
  // tracking…"); the full switch to "off" still waits for TRACK_STALL_MS. Checked every 0.5 s.
  setInterval(() => {
    if (!active || !preview.looping || !preview.cameraOn) return setChecking(false);
    const idle = performance.now() - preview.lastFrameAt;
    if (!getPoseInfo().running || idle > TRACK_STALL_MS) preview.dropTracking();
    else setChecking(idle > TRACK_CHECK_MS);
  }, 500);

  /* ---------- messages ---------- */
  function msg(text, kind) {
    const el = $("recMsg");
    el.textContent = text || "";
    el.dataset.kind = kind || "";
    el.hidden = !text;
  }

  /* ---------- side and camera ---------- */
  function paintChoices() {
    // Chips: visible "Court · Deuce" / "Tripod · Behind" (label and ⇄ hidden from screen readers);
    // the accessible names stay "Court side: Deuce" / "Tripod: Behind" (visually hidden prefix).
    $("recSideV").textContent = sideName(side);
    $("recPosV").textContent = tripod ? tripodName(tripod) : "Not set";
    document
      .querySelectorAll("[data-reccam]")
      .forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.reccam === facing)));
    // Side, tripod, timer (v1.7.7 #33) and camera are locked while recording.
    const locked = practice.state !== "idle";
    document.querySelectorAll("#recSideChip,#recPosChip,#recTimerChip,[data-reccam]").forEach((b) => {
      b.disabled = locked;
    });
  }
  // Tap cycles Deuce ↔ Ad (same prefs as the old segmented buttons).
  $("recSideChip").addEventListener("click", () => {
    if (practice.state !== "idle") return;
    side = side === "deuce" ? "ad" : "deuce";
    const cfg = prefs.get(KEYS.cfg) || {};
    prefs.set(KEYS.cfg, { ...cfg, side });
    paintChoices();
    // #33: confirm every change, same pattern as the tripod chip.
    msg(`Court side set to ${sideName(side)}. Next clips are saved as ${sideName(side)}.`, "ok");
  });
  // Tap cycles Behind ↔ Side (Behind first when not set yet).
  $("recPosChip").addEventListener("click", () => {
    if (practice.state !== "idle") return;
    const next = tripod === "behind" ? "side" : "behind";
    setTripod(next);
    msg(
      `Tripod position set to ${tripodName(tripod)}. Next clips are saved as ${tripodName(tripod)}.`,
      "ok",
    );
  });
  let switching = false;
  document.querySelectorAll("[data-reccam]").forEach((b) =>
    b.addEventListener("click", async () => {
      if (practice.state !== "idle" || switching || b.dataset.reccam === facing) return;
      switching = true; // debounce: one switch at a time (WP0 finding)
      facing = b.dataset.reccam;
      prefs.set(KEYS.camera, facing);
      paintChoices();
      $("recBtn").disabled = true;
      await preview.start(facing);
      switching = false;
      updateButton();
    }),
  );

  /* ---------- record button ---------- */
  /* The shutter is icon-only: its name is the visually hidden #recBtnL text. */
  function setShutter(label, mode, tap) {
    $("recBtnL").textContent = label;
    $("recBtn").dataset.mode = mode;
    $("recTap").textContent = tap;
  }
  function updateButton() {
    const b = $("recBtn");
    const recording = practice.state === "recording";
    if (counting) {
      setShutter("Cancel countdown", "count", "Tap anywhere to cancel");
      b.disabled = false;
    } else if (recording) {
      setShutter("Stop recording", "rec", "Tap to stop");
      b.disabled = false;
    } else if (practice.state === "starting") {
      setShutter("Starting…", "rec", "Starting…");
      b.disabled = true;
    } else if (practice.state === "stopping") {
      setShutter("Saving…", "idle", "Saving…");
      b.disabled = true;
    } else if (!practice.session) {
      // Practice ended (or none open): the next practice goes through the journey again.
      setShutter("Start a new practice", "new", "Start a new practice");
      b.disabled = false;
    } else {
      // Recording needs only the camera. Without tracking the clip is saved as video only.
      b.disabled = !preview.cameraOn || switching;
      setShutter("Start recording", "idle", b.disabled ? "Waiting for the camera…" : "Tap to record");
    }
    // While recording the elapsed time (REC badge) takes the label's place.
    $("recTap").hidden = recording;
    $("recEnd").disabled = practice.state !== "idle";
    paintChoices();
    if (active) paintPill();
  }

  async function startClip() {
    msg("");
    const v = $("recVideo");
    if (!preview.cameraOn || !v.videoWidth) {
      msg("Wait for the camera to start.", "error");
      return;
    }
    if (!tripod) {
      msg("Choose where your tripod is standing (Behind or Side) before recording.", "error");
      return;
    }
    try {
      const res = await practice.startClip(preview.stream, {
        side,
        tripodPosition: tripod,
        camera: preview.cameraMeta(),
        width: v.videoWidth,
        height: v.videoHeight,
        backend: getPoseInfo().backend.name,
        tracking: preview.ready,
      });
      if (res.cancelled) return updateButton();
      if (res.warning) msg(res.warning + " Long clips may not fit.", "error");
      else if (!preview.ready)
        msg("Body tracking is not ready. This clip may have incomplete or no movement data.", "");
    } catch (e) {
      if (e instanceof StorageLowError)
        msg(
          `Not enough free storage to record (about ${Math.max(0, Math.round(e.freeMB))} MB free). Delete old clips or free up space on this device.`,
          "error",
        );
      else msg("Recording couldn’t start: " + (e.message || e.name) + ". Try again.", "error");
    }
    updateButton();
  }

  async function stopClip(reason = "stopped", interrupted = false) {
    const saved = await practice.stopClip(reason, interrupted);
    if (saved) {
      const text = `Clip ${saved.seq} saved on this device · ${sideName(saved.side)} · ${fmtTime(saved.video.durationMs)}. Replay it from the clip count or in Progress › Video recordings.`;
      if (!interrupted) msg(text, "ok");
    }
    return saved;
  }

  /* ---------- hands-free countdown (recording starts only at zero) ---------- */
  // Via prefs (same stored value, "0"/"3"/"5"), so blocked storage can't stop the app loading.
  let timerSec = +(prefs.get("sc-rec-timer") ?? 3);
  if (![0, 3, 5].includes(timerSec)) timerSec = 3;
  const paintTimer = () => {
    $("recTimerV").textContent = timerSec ? timerSec + "s" : "Off";
    $("recTimerA").textContent = timerSec ? `Timer: ${timerSec} seconds` : "Timer: off";
  };
  paintTimer();
  // Tap cycles Off → 3s → 5s → Off.
  $("recTimerChip").addEventListener("click", () => {
    if (counting || practice.state !== "idle") return;
    timerSec = timerSec === 0 ? 3 : timerSec === 3 ? 5 : 0;
    prefs.set("sc-rec-timer", timerSec);
    paintTimer();
    msg(
      timerSec
        ? `Timer set to ${timerSec} s. Recording starts ${timerSec} s after you tap.`
        : "Timer off. Recording starts as soon as you tap.",
      "ok",
    );
  });
  let audioCtx = null;
  // Create and resume the AudioContext synchronously inside the tap that starts the
  // countdown, so iOS unlocks audio while the user gesture is still active.
  function unlockAudio() {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === "suspended") audioCtx.resume();
    } catch (e) {
      /* no audio: the countdown still shows */
    }
  }
  function beep(freq, ms) {
    try {
      unlockAudio();
      if (!audioCtx) return;
      const t = audioCtx.currentTime,
        o = audioCtx.createOscillator(),
        g = audioCtx.createGain();
      o.type = "sine";
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.4, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + ms / 1000);
      o.connect(g).connect(audioCtx.destination);
      o.start(t);
      o.stop(t + ms / 1000 + 0.02);
    } catch (e) {
      /* no audio: the countdown still shows */
    }
  }
  function showCount(text) {
    const n = $("recCountN");
    n.textContent = text;
    n.classList.toggle("go", typeof text === "string");
    n.style.animation = "none";
    void n.offsetWidth;
    n.style.animation = "";
  }
  function cancelCountdown() {
    if (!counting) return;
    clearTimeout(counting.timer);
    document.removeEventListener("click", counting.onTap, true);
    counting = null;
    $("recCount").hidden = true;
    updateButton();
    msg("Countdown cancelled.");
  }
  function startCountdown() {
    msg("");
    const v = $("recVideo");
    if (!preview.cameraOn || !v.videoWidth) {
      msg("Wait for the camera to start.", "error");
      return;
    }
    if (!tripod) {
      msg("Choose where your tripod is standing (Behind or Side) before recording.", "error");
      return;
    }
    unlockAudio(); // inside the tap: iOS only unlocks audio during the user gesture
    let left = timerSec;
    const onTap = (e) => {
      e.preventDefault();
      e.stopPropagation();
      cancelCountdown();
    };
    counting = { timer: null, onTap };
    // Register after this click finishes so the tap that started it doesn't cancel it.
    setTimeout(() => {
      if (counting && counting.onTap === onTap) document.addEventListener("click", onTap, true);
    }, 0);
    $("recCount").hidden = false;
    updateButton();
    const tick = () => {
      if (!counting) return;
      if (left > 0) {
        showCount(left);
        beep(880, 150);
        left--;
        counting.timer = setTimeout(tick, 1000);
        return;
      }
      showCount("SERVE!");
      beep(1760, 350);
      document.removeEventListener("click", onTap, true);
      counting = null;
      updateButton();
      setTimeout(() => {
        $("recCount").hidden = true;
      }, 700);
      startClip();
    };
    tick();
  }
  // Leaving the screen mid-countdown aborts it.
  window.addEventListener("hashchange", () => {
    if (counting) cancelCountdown();
  });

  $("recBtn").addEventListener("click", () => {
    if (practice.state === "idle" && !practice.session) {
      location.hash = "#practice";
      return;
    }
    if (practice.state === "idle" && timerSec > 0) startCountdown();
    else if (practice.state === "idle") startClip();
    else if (practice.state === "recording") stopClip("stopped");
  });

  /* ---------- end practice ---------- */
  $("recEnd").addEventListener("click", async () => {
    if (practice.state !== "idle") return;
    if (!practice.session) {
      msg("No practice in progress yet. Record a clip first.", "");
      return;
    }
    const clips = await store.getKeptClips(practice.session.id);
    await practice.endSession();
    closeDialog($("recSheet"));
    const total = clips.reduce((n, c) => n + ((c.video && c.video.durationMs) || 0), 0);
    updateButton();
    msg(
      clips.length
        ? `Practice ended: ${clips.length} clip${clips.length === 1 ? "" : "s"}, ${fmtTime(total)} recorded. Find it in Progress › Video recordings.`
        : "Practice ended.",
      "ok",
    );
    renderClips();
  });

  /* ---------- clips cut off by a reload or a closed page (not kept) ---------- */
  function droppedMsg(n) {
    msg(
      n === 1
        ? "Your last clip was cut off when the page closed or reloaded, so it wasn’t saved. Please record it again."
        : `${n} clips were cut off when the page closed or reloaded, so they weren’t saved. Please record them again.`,
      "error",
    );
  }
  window.addEventListener("clips-dropped", () => {
    if (!active) return; // shown on the next visit to Record instead
    const n = store.takeDroppedClips();
    if (n) droppedMsg(n);
    renderClips();
  });

  /* ---------- practice events ---------- */
  let endedBy = null;
  practice.on((type, detail) => {
    if (type === "clip-start") {
      $("recBadge").hidden = false;
      clearInterval(timer);
      timer = setInterval(() => {
        $("recBadge").textContent = "REC " + fmtTime(practice.elapsedMs);
      }, 250);
    }
    if (type === "clip-stopping" || type === "clip-saved" || type === "clip-discarded") {
      clearInterval(timer);
      $("recBadge").hidden = true;
      $("recBadge").textContent = "REC 0:00";
    }
    if (type === "interrupted") endedBy = detail;
    if (type === "save-failed") {
      // The clip was cut off before it could be saved (e.g. the browser was closed or the app
      // went to the background mid-clip). Same advice as after a reload: record it again.
      endedBy = null;
      interruptedWhileAway = false; // don't say "The clip was saved" on return
      msg(CUT_OFF_MSG, "error");
    }
    if (type === "clip-saved" && endedBy) {
      msg(
        !(detail && detail.id)
          ? CUT_OFF_MSG
          : endedBy === "camera stopped"
            ? "Recording stopped because the camera was taken by something else (for example a call). The clip was saved up to that point."
            : endedBy === "recorder error"
              ? "The phone stopped the recording unexpectedly. The clip was saved up to that point. You can record again."
              : "Recording stopped unexpectedly. The clip was saved up to that point.",
        "error",
      );
      endedBy = null;
      // Get the camera back for the next clip (only while Record is on screen and visible).
      if (active && document.visibilityState === "visible")
        preview.start(facing).then(updateButton);
    }
    if (type === "clip-saved" && detail && detail.stopReason === "storage almost full")
      msg("Storage is almost full, so recording was stopped. The clip was saved.", "error");
    if (type === "clip-saved" || type === "session") renderClips();
    if (type === "storage-full")
      msg("Storage is almost full. Stopping the clip and checking whether it can be saved.", "error");
    updateButton();
  });

  /* ---------- clip list for the open practice ---------- */
  let renderToken = 0;
  async function renderClips() {
    const token = ++renderToken; // only the latest refresh draws (avoids doubled lists)
    const s = practice.session;
    $("recSession").textContent = s ? `Practice · ${when(s.createdAt)}` : "New practice";
    renderPlan(s, s ? await store.getSessionClips(s.id) : []);
    const ul = $("recClips");
    ul.innerHTML = "";
    const clips = s ? await store.getKeptClips(s.id) : [];
    if (token !== renderToken) return;
    ul.innerHTML = "";
    $("recEmpty").hidden = clips.length > 0;
    $("recClipCount").textContent = `${clips.length} clip${clips.length === 1 ? "" : "s"}`;
    clips.forEach((c) => ul.appendChild(clipItem(c)));
  }

  function renderPlan(s, clips) {
    const el = $("recPlan");
    if (!s || !s.plan) {
      el.hidden = true;
      return;
    }
    const count = (side) => clips.filter((c) => c.side === side && c.status !== "recording").length;
    const shown = planSides(s.plan);
    ["deuce", "ad"].forEach((sd) => {
      if (!shown.includes(sd) && count(sd)) shown.push(sd);
    });
    const parts = shown.map((sd) => {
      const t = s.plan.targets && s.plan.targets[sd];
      const n = count(sd);
      return `${sideName(sd)}: ${n} clip${n === 1 ? "" : "s"}${t ? ` · aim ${t} serves` : ""}`;
    });
    el.textContent = `Plan: ${planText(s.plan)}. ${parts.join(" | ")}`;
    el.hidden = false;
  }

  function clipItem(c) {
    const li = document.createElement("li");
    const top = document.createElement("div");
    top.className = "clip-top";
    const title = document.createElement("b");
    title.textContent = `Clip ${c.seq} · ${sideName(c.side)}`;
    const meta = document.createElement("span");
    meta.className = "clip-meta";
    meta.textContent = `Tripod ${tripodName(c.tripodPosition)} · ${camName(c.camera)} camera · ${fmtTime((c.video && c.video.durationMs) || 0)} · ${fmtMB((c.video && c.video.bytes) || 0)}`;
    top.append(title, meta);
    li.appendChild(top);
    if (c.poses && c.poses.tracking === false && !c.poses.frames) {
      const f = document.createElement("span");
      f.className = "clip-flag";
      f.textContent = "No movement data";
      li.appendChild(f);
    }
    if (c.status && c.status.startsWith("interrupted")) {
      const f = document.createElement("span");
      f.className = "clip-flag";
      f.textContent =
        c.status === "interrupted-empty"
          ? "Interrupted · no video saved"
          : "Interrupted · saved up to the interruption";
      li.appendChild(f);
    }
    const actions = document.createElement("div");
    actions.className = "clip-actions";
    const play = document.createElement("button");
    play.type = "button";
    play.className = "btn btn-quiet";
    play.textContent = "Replay";
    const del = document.createElement("button");
    del.type = "button";
    del.className = "btn btn-danger";
    del.textContent = "Delete";
    actions.append(play, del);
    li.appendChild(actions);

    play.addEventListener("click", () => {
      if (practice.state !== "idle") return;
      closeDialog($("recSheet"));
      openClip(c.id);
    });
    // Two-step delete: first tap arms it, second tap within 4 s deletes. No browser popup.
    let armTimer = null;
    del.addEventListener("click", async () => {
      if (!del.classList.contains("armed")) {
        del.classList.add("armed");
        del.textContent = "Tap again to delete";
        armTimer = setTimeout(() => {
          del.classList.remove("armed");
          del.textContent = "Delete";
        }, 4000);
        return;
      }
      clearTimeout(armTimer);
      await store.deleteClip(c);
      msg(`Clip ${c.seq} deleted.`, "");
      renderClips();
    });
    return li;
  }

  /* ---------- continue an unfinished practice ---------- */
  async function offerResume() {
    const s = await store.getActiveSession();
    if (practice.session && practice.state === "idle" && (!s || s.id !== practice.session.id)) {
      practice.session = null; // ended or replaced elsewhere (e.g. a new plan in Practice setup)
    }
    if (practice.session) {
      $("recResume").hidden = true;
      return;
    }
    if (!s) {
      $("recResume").hidden = true;
      return;
    }
    // Count only clips that were kept: a clip cut off by a reload is still marked 'recording'
    // until recovery removes it, and must not be counted (UAT #23: "3 clips", 2 visible).
    const clips = await store.getKeptClips(s.id);
    if (!clips.length) {
      practice.use(s);
      $("recResume").hidden = true;
      return;
    } // empty: just reuse it
    $("recResumeText").textContent =
      `You have an unfinished practice from ${new Date(s.createdAt).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })} with ${clips.length} clip${clips.length === 1 ? "" : "s"}.`;
    $("recResume").hidden = false;
    $("recContinue").onclick = () => {
      practice.use(s);
      $("recResume").hidden = true;
      if (!s.cameraSetup) {
        location.hash = "#camera";
        return;
      }
      renderClips();
    };
    // A new practice goes through the journey (Practice → Camera setup → Readiness).
    $("recNew").onclick = async () => {
      await store.endSession(s.id);
      $("recResume").hidden = true;
      location.hash = "#practice";
    };
  }

  /* ---------- screen lifecycle ---------- */
  async function enter() {
    active = true;
    tripod = (prefs.get(KEYS.cfg) || {}).position || tripod;
    facing = prefs.get(KEYS.camera) || facing;
    paintChoices();
    updateButton();
    await offerResume();
    const current = await store.getActiveSession();
    // No practice yet: plan one first (Practice → Camera setup → Readiness → Record).
    if (!practice.session && $("recResume").hidden && !current) {
      location.hash = "#practice";
      return;
    }
    // Camera setup not confirmed for this practice: confirm it first (never assumed).
    if ($("recResume").hidden && current && !current.cameraSetup) {
      location.hash = "#camera";
      return;
    }
    renderClips();
    if (interruptedWhileAway) {
      msg("Recording stopped when the app went into the background. The clip was saved.", "error");
      interruptedWhileAway = false;
    }
    const dropped = store.takeDroppedClips();
    if (dropped) droppedMsg(dropped);
    await preview.start(facing);
    updateButton();
  }

  async function leave() {
    active = false;
    if (counting) cancelCountdown();
    if (practice.state === "recording" || practice.state === "starting")
      await stopClip("left the Record screen");
    // Saving can take a few seconds. If the player came back to Record meanwhile, the camera
    // is theirs again: don't turn it off under them.
    closeDialog($("recInfo"));
    closeDialog($("recSheet"));
    if (active) return;
    preview.stop();
    paintPill();
  }

  document.addEventListener("visibilitychange", async () => {
    if (!active) return;
    if (document.hidden) {
      if (counting) cancelCountdown(); // never start a clip in the background
      if (practice.state === "recording") {
        const kept = await stopClip("app went to the background", true);
        if (kept) {
          // A fast switch back may occur before the recording's final writes
          // complete. Only announce success once the saved clip actually exists.
          if (document.hidden || !active) interruptedWhileAway = true;
          else msg("Recording stopped when the app went into the background. The clip was saved.", "error");
        } else {
          interruptedWhileAway = false;
          msg(CUT_OFF_MSG, "error");
        }
      } else if (practice.state === "starting") {
        await stopClip("app went to the background", true); // cancels the start
      }
      // Saving can take a few seconds. If the player is back by now, the visible branch has
      // already reclaimed the camera: stopping it here would leave Record with no camera.
      if (document.hidden || !active) preview.stop();
    } else {
      if (interruptedWhileAway) {
        msg(
          "Recording stopped when the app went into the background. The clip was saved.",
          "error",
        );
        interruptedWhileAway = false;
      }
      await preview.start(facing);
      updateButton();
    }
  });
  // Closing or reloading mid-clip: partial clips aren't kept (see KNOWN-LIMITATIONS). Discard
  // it now; if the page dies first, recovery removes it on the next launch.
  window.addEventListener("pagehide", () => {
    if (counting) cancelCountdown();
    if (practice.state === "recording" || practice.state === "starting") practice.discardClip();
  });

  // Keep the button state in step with the camera becoming ready.
  setInterval(() => {
    if (active && practice.state === "idle") updateButton();
  }, 500);

  function setTripod(p) {
    if (practice.state !== "idle" || !p) return;
    tripod = p;
    prefs.set(KEYS.cfg, { ...(prefs.get(KEYS.cfg) || {}), position: tripod });
    paintChoices();
  }

  function setSide(sd) {
    if (practice.state === "idle") {
      side = sd;
      prefs.set(KEYS.cfg, { ...(prefs.get(KEYS.cfg) || {}), side });
      paintChoices();
    }
  }

  function setFacing(f) {
    if (practice.state === "idle" && f) {
      facing = f;
      prefs.set(KEYS.camera, facing);
      paintChoices();
    }
  }

  return { enter, leave, preview, practice, setSide, setTripod, setFacing };
}
