/*
 * preview.js — one live camera preview with the MoveNet skeleton, reusable on any screen.
 *
 * Used by camera setup (step 4) and the Record screen. Only one camera stream exists at a
 * time (camera.js); a Preview attaches it to its own <video>, runs the pose loop and draws
 * the skeleton with the shared video-to-screen mapping (overlay.js).
 *
 * Front camera: the live preview box is mirrored (selfie view). Recordings are not mirrored.
 *
 * Tracking state (v1.7.5): opts.onTracking(state) is called with "loading", "off" or "on".
 * When it is given, the tracking messages are left to the caller (Record shows a status pill)
 * and the status element only shows camera messages. Loading gives up after
 * TRACKING_TIMEOUT_MS so the screen never says "Loading" forever.
 *
 * v1.7.6: a fourth state, "none": tracking runs (frames are processed) but nobody is in the
 * picture. Same person signal as v1.7.4's "Not tracking you": a person is there when at least
 * PERSON_MIN_KEYPOINTS body points score PERSON_MIN_SCORE or more. After loading, the state
 * stays "loading" until the first processed frame decides "on" or "none"; later switches need
 * the new answer to hold for PERSON_HOLD_MS (no flicker). lastFrameAt is the time of the last
 * processed frame, with or without a person: the caller's "tracking stopped" rule uses it, so
 * an empty picture never counts as tracking stopping.
 */

import { startCamera, stopCamera, isCameraActive, isMobileDevice } from "./camera.js";
import { loadMoveNet, startPoseLoop, stopPoseLoop, getPoseInfo } from "./pose.js";
import { SkeletonOverlay } from "./overlay.js";

export const TRACKING_TIMEOUT_MS = 15000;
export const PERSON_MIN_KEYPOINTS = 5;
export const PERSON_MIN_SCORE = 0.3;
export const PERSON_HOLD_MS = 1000;

/** True when the pose shows a person (v1.7.4 signal: 5+ body points with score >= 0.3). */
export function personIn(poses) {
  const p = poses && poses[0];
  if (!p || !p.keypoints) return false;
  return p.keypoints.filter((k) => k.score >= PERSON_MIN_SCORE).length >= PERSON_MIN_KEYPOINTS;
}

export class Preview {
  /**
   * els: { video, canvas, box (element mirrored for the front camera), status, retry }
   * opts: { debug, onPoses(poses, tGrab, video) }
   */
  constructor(els, opts = {}) {
    this.els = els;
    this.video = els.video;
    this.overlay = new SkeletonOverlay(els.canvas, els.video);
    this.debug = opts.debug || { note() {}, onPoses() {} };
    this.onPoses = opts.onPoses || null;
    this.onTracking = opts.onTracking || null;
    this.trackAttempt = 0;
    this.trackingError = ""; // "load", "timeout" or "dropped" while trackingFailed
    this.looping = false; // pose loop started by this preview and not stopped since
    this.lastFrameAt = 0; // performance.now() of the last processed frame (person or not)
    this.person = null; // null until the first frame, then the debounced "someone is there"
    this.personSince = 0; // when the opposite answer started (0: it hasn't)
    this.token = 0;
    this.on = false;
    this.facing = "environment";
    this.info = null;
    if (els.retry) els.retry.addEventListener("click", () => this.retry());
  }

  /** Try again: reload tracking if only tracking failed, otherwise restart the camera. */
  retry() {
    if (!this.wantOn) return;
    // Camera fine, tracking failed: load tracking again without restarting the camera.
    if (this.cameraOn && this.trackingFailed) this.startTracking(this.token);
    else this.start(this.facing);
  }

  tracking(state) {
    if (this.onTracking) this.onTracking(state);
  }

  /** Tracking stopped working while the camera runs (e.g. no poses for a while). */
  dropTracking() {
    if (!this.on || this.trackingFailed) return;
    this.trackAttempt++;
    this.looping = false;
    stopPoseLoop();
    this.overlay.clear();
    this.trackingFailed = true;
    this.trackingError = "dropped";
    this.debug.note("tracking dropped");
    this.tracking("off");
  }

  setStatus(text, kind, retry) {
    const el = this.els.status;
    if (!el) return;
    el.textContent = text || "";
    el.dataset.kind = kind || "";
    el.hidden = !text;
    if (this.els.retry) this.els.retry.hidden = !retry;
  }

  get ready() {
    return this.on && !!this.info && getPoseInfo().running;
  }
  /** Camera picture available (tracking may or may not be running). */
  get cameraOn() {
    return (
      this.on &&
      !!this.info &&
      isCameraActive() &&
      !!this.video.srcObject &&
      this.video.srcObject.getVideoTracks().some((track) => track.readyState === "live") &&
      this.video.videoWidth > 0
    );
  }
  get stream() {
    return this.video.srcObject;
  }

  /** Start (or restart with another camera). Resolves true when the camera and tracking run. */
  async start(facing = this.facing) {
    this.wantOn = true;
    if (facing === this.facing && this.cameraOn) return true;
    if (facing === this.facing && this.starting) return this.starting;
    if (this.on) this.stop(true);
    this.facing = facing;
    this.on = true;
    const token = ++this.token;
    const starting = this.openCamera(facing, token);
    this.starting = starting;
    try {
      return await starting;
    } finally {
      if (this.starting === starting) this.starting = null;
    }
  }

  async openCamera(facing, token) {
    this.setStatus("Starting camera…");
    const res = await startCamera(this.video, facing);
    if (token !== this.token) return false;
    if (res.code === "Cancelled") {
      this.on = false;
      return false;
    }
    if (!res.ok) {
      this.on = false;
      this.debug.note("camera error " + res.code);
      this.setStatus(res.message, "error", true);
      return false;
    }
    this.info = res.info;
    const tracks = this.video.srcObject.getVideoTracks();
    const ended = () => {
      if (token !== this.token || this.cameraOn) return;
      this.trackAttempt++;
      this.starting = null;
      this.looping = false;
      stopPoseLoop();
      this.overlay.clear();
      this.setStatus("Camera stopped. Tap Try again to restart it.", "error", true);
      this.debug.note("camera track ended");
    };
    tracks.forEach((track) => track.addEventListener("ended", ended));
    this.removeEnded = () => tracks.forEach((track) => track.removeEventListener("ended", ended));
    this.debug.note(
      "camera on " +
        res.info.videoWidth +
        "x" +
        res.info.videoHeight +
        " facing=" +
        res.info.facingMode +
        " (" +
        res.info.request +
        ")",
    );
    const front =
      res.info.facingMode === "user" || (facing === "user" && res.info.facingMode === "unknown");
    if (this.els.box) this.els.box.classList.toggle("mirror", front);
    this.wrongCamera =
      isMobileDevice() && facing === "environment" && res.info.facingMode === "user";
    return this.startTracking(token);
  }

  /** Load MoveNet and start the pose loop on the running camera. Resolves true when tracking runs. */
  async startTracking(token) {
    const attempt = ++this.trackAttempt;
    this.trackingFailed = false;
    this.trackingError = "";
    this.looping = false;
    this.setStatus(this.onTracking ? "" : "Loading body tracking…");
    this.tracking("loading");
    let timer = null;
    try {
      await Promise.race([
        loadMoveNet(),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            const e = new Error("Body tracking took too long to load");
            e.timeout = true;
            reject(e);
          }, TRACKING_TIMEOUT_MS);
        }),
      ]);
    } catch (e) {
      if (token !== this.token || attempt !== this.trackAttempt) return false;
      this.trackingFailed = true;
      this.trackingError = e.timeout ? "timeout" : "load";
      // The camera still works, so recording does too (video only, no movement data).
      if (this.onTracking) this.setStatus(this.wrongCameraText(), "warn");
      else
        this.setStatus(
          (e.timeout
            ? "Body tracking is taking too long to load, so clips will have no movement data."
            : "Body tracking couldn’t load, so clips will have no movement data.") +
            " You can still record. Check your connection and tap Try again to load tracking.",
          "error",
          true,
        );
      this.debug.note("model error " + e.message);
      this.tracking("off");
      return false;
    } finally {
      clearTimeout(timer);
    }
    if (token !== this.token || attempt !== this.trackAttempt) return false;
    this.person = null;
    this.personSince = 0;
    this.lastFrameAt = performance.now();
    this.looping = true;
    startPoseLoop(this.video, (poses, tGrab) => {
      const pose = poses && poses[0];
      this.overlay.draw(pose ? pose.keypoints : null);
      this.debug.onPoses(poses);
      this.lastFrameAt = performance.now();
      this.notePerson(personIn(poses), this.lastFrameAt);
      if (this.onPoses) this.onPoses(poses, tGrab, this.video);
    });
    this.setStatus(this.wrongCameraText(), "warn");
    // No "on" yet: the state stays "loading" until the first frame says who is there.
    return true;
  }

  /** Debounced person signal: "on" (someone there) or "none" (tracking runs, nobody seen). */
  notePerson(seen, now) {
    if (this.person === null) {
      this.person = seen; // first frame decides at once
    } else if (seen === this.person) {
      this.personSince = 0;
      return;
    } else if (!this.personSince) {
      this.personSince = now;
      return;
    } else if (now - this.personSince < PERSON_HOLD_MS) {
      return;
    } else {
      this.person = seen;
    }
    this.personSince = 0;
    this.tracking(this.person ? "on" : "none");
  }

  wrongCameraText() {
    return this.wrongCamera ? "No rear camera was available, so the front camera is in use." : "";
  }

  /** Stop the camera and tracking. keepWanted: internal restart, don't forget the wish to run. */
  stop(keepWanted = false) {
    if (!keepWanted) this.wantOn = false;
    this.token++;
    this.starting = null;
    if (this.removeEnded) this.removeEnded();
    this.removeEnded = null;
    if (!this.on && !isCameraActive()) return;
    this.on = false;
    this.info = null;
    this.looping = false;
    stopPoseLoop();
    stopCamera(this.video);
    this.overlay.clear();
    this.setStatus("");
    this.debug.note("camera off");
  }

  /** Camera details for clip metadata. */
  cameraMeta() {
    const i = this.info || {};
    return {
      facing: i.facingMode && i.facingMode !== "unknown" ? i.facingMode : this.facing,
      label: i.label || "",
      requested: this.facing,
    };
  }
}
