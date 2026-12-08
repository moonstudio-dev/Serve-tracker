/*
 * record.js — the Record screen.
 *
 * Live camera + skeleton → Start recording → Stop (clip saved) → change side or camera →
 * next clip … → End practice. Clips belong to the open practice session; a reload offers to
 * continue it. Camera and side are locked while a clip is recording. Leaving the screen or
 * the app (phone locked, app switched) stops and saves the running clip.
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
    { debug, onPoses: onPoses },
  );
  let active = false; // Record screen showing
  let side = (prefs.get(KEYS.cfg) || {}).side || "deuce";
  let facing = prefs.get(KEYS.camera) || "environment";
  // Tripod position: where the tripod physically stands (Behind / Side). Separate from serving
  // side and phone camera. Never defaulted: unset until the player chooses it.
  let tripod = (prefs.get(KEYS.cfg) || {}).position || null;
  let timer = null;
  let interruptedWhileAway = false;
  let lastTrackUpdate = 0;

  /* ---------- tracking indicator (simple and honest) ---------- */
  function onPoses(poses, tGrab, video) {
    const p = poses && poses[0];
    practice.addPose(p ? p.keypoints : null, tGrab, video.videoWidth, video.videoHeight);
    const now = performance.now();
    if (now - lastTrackUpdate < 400) return;
    lastTrackUpdate = now;
    const good = p ? p.keypoints.filter((k) => k.score >= 0.3).length : 0;
    const el = $("recTrack");
    el.textContent =
      good >= 13
        ? "Tracking your body"
        : good >= 5
          ? "Tracking part of your body"
          : "Not tracking you";
    el.classList.toggle("on", good >= 13);
  }

  /* Camera and tracking status when the pose loop isn't running (onPoses covers the rest). */
  function paintTrack() {
    const el = $("recTrack");
    if (!preview.cameraOn) {
      el.textContent = "Camera off";
      el.classList.remove("on");
    } else if (!getPoseInfo().running) {
      el.textContent = preview.trackingFailed ? "Camera on · Tracking off" : "Camera on · Loading tracking…";
      el.classList.remove("on");
    }
  }

  /* ---------- messages ---------- */
  function msg(text, kind) {
    const el = $("recMsg");
    el.textContent = text || "";
    el.dataset.kind = kind || "";
    el.hidden = !text;
  }

  /* ---------- side and camera ---------- */
  function paintChoices() {
    document
      .querySelectorAll("[data-recside]")
      .forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.recside === side)));
    document
      .querySelectorAll("[data-reccam]")
      .forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.reccam === facing)));
    document
      .querySelectorAll("[data-recpos]")
      .forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.recpos === tripod)));
    const locked = practice.state !== "idle";
    document.querySelectorAll("[data-recside],[data-reccam],[data-recpos]").forEach((b) => {
      b.disabled = locked;
    });
  }
  document.querySelectorAll("[data-recside]").forEach((b) =>
    b.addEventListener("click", () => {
      if (practice.state !== "idle") return;
      side = b.dataset.recside;
      const cfg = prefs.get(KEYS.cfg) || {};
      prefs.set(KEYS.cfg, { ...cfg, side });
      paintChoices();
    }),
  );
  document.querySelectorAll("[data-recpos]").forEach((b) =>
    b.addEventListener("click", () => {
      if (practice.state !== "idle") return;
      const changed = tripod && tripod !== b.dataset.recpos;
      setTripod(b.dataset.recpos);
      if (changed)
        msg(
          `Tripod position set to ${tripodName(tripod)}. Next clips are saved as ${tripodName(tripod)}.`,
          "ok",
        );
    }),
  );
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
  function updateButton() {
    const b = $("recBtn");
    if (practice.state === "recording") {
      b.textContent = "Stop and save clip";
      b.disabled = false;
      b.classList.remove("btn-ball");
      b.classList.add("btn-danger");
    } else if (practice.state === "starting") {
      b.textContent = "Starting…";
      b.disabled = true;
    } else if (practice.state === "stopping") {
      b.textContent = "Saving…";
      b.disabled = true;
    } else if (!practice.session) {
      // Practice ended (or none open): the next practice goes through the journey again.
      b.textContent = "Start a new practice";
      b.classList.add("btn-ball");
      b.classList.remove("btn-danger");
      b.disabled = false;
    } else {
      b.textContent = "Start recording";
      b.classList.add("btn-ball");
      b.classList.remove("btn-danger");
      // Recording needs only the camera. Without tracking the clip is saved as video only.
      b.disabled = !preview.cameraOn || switching;
    }
    $("recEnd").disabled = practice.state !== "idle";
    paintChoices();
    if (active) paintTrack();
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
        msg("Recording without body tracking. This clip will have no movement data.", "");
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
      const text = `Clip ${saved.seq} saved on this device · ${sideName(saved.side)} · ${fmtTime(saved.video.durationMs)}. Replay it below or in Progress › Video recordings.`;
      if (!interrupted) msg(text, "ok");
    }
    return saved;
  }

  /* ---------- hands-free countdown (recording starts only at zero) ---------- */
  // Via prefs (same stored value, "0"/"3"/"5"), so blocked storage can't stop the app loading.
  let timerSec = +(prefs.get("sc-rec-timer") ?? 3);
  if (![0, 3, 5].includes(timerSec)) timerSec = 3;
  const paintTimer = () =>
    document
      .querySelectorAll("[data-rectimer]")
      .forEach((x) => x.setAttribute("aria-pressed", String(+x.dataset.rectimer === timerSec)));
  paintTimer();
  document.querySelectorAll("[data-rectimer]").forEach((b) =>
    b.addEventListener("click", () => {
      if (counting) return;
      timerSec = +b.dataset.rectimer;
      prefs.set("sc-rec-timer", timerSec);
      paintTimer();
    }),
  );
  let counting = null,
    audioCtx = null;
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
    $("recBtn").textContent = "Start recording";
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
    $("recBtn").textContent = "Cancel countdown";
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
    if (type === "clip-saved" || type === "session") renderClips();
    if (type === "storage-full")
      msg("Storage is almost full, so the clip was stopped and saved.", "error");
    updateButton();
  });

  /* ---------- clip list for the open practice ---------- */
  let renderToken = 0;
  async function renderClips() {
    const token = ++renderToken; // only the latest refresh draws (avoids doubled lists)
    const s = practice.session;
    $("recSession").textContent = s ? `Practice · started ${when(s.createdAt)}` : "New practice";
    renderPlan(s, s ? await store.getSessionClips(s.id) : []);
    const ul = $("recClips");
    ul.innerHTML = "";
    const clips = s ? await store.getKeptClips(s.id) : [];
    if (token !== renderToken) return;
    ul.innerHTML = "";
    $("recEmpty").hidden = clips.length > 0;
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
      f.textContent = "No movement data (tracking was off)";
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
      if (practice.state === "idle") openClip(c.id);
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
    if (active) return;
    preview.stop();
    $("recTrack").textContent = "Camera off";
    $("recTrack").classList.remove("on");
  }

  document.addEventListener("visibilitychange", async () => {
    if (!active) return;
    if (document.hidden) {
      if (counting) cancelCountdown(); // never start a clip in the background
      if (practice.state === "recording") {
        interruptedWhileAway = true;
        const kept = await stopClip("app went to the background", true);
        if (!kept && interruptedWhileAway) {
          // Nothing could be kept (no video yet, or the save failed): never claim it was saved.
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
