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
 */

import { startCamera, stopCamera, isCameraActive, isMobileDevice } from "./camera.js";
import { loadMoveNet, startPoseLoop, stopPoseLoop, getPoseInfo } from "./pose.js";
import { SkeletonOverlay } from "./overlay.js";

export const TRACKING_TIMEOUT_MS = 15000;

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
    if (this.on && this.trackingFailed) this.startTracking(this.token);
    else this.start(this.facing);
  }

  tracking(state) {
    if (this.onTracking) this.onTracking(state);
  }

  /** Tracking stopped working while the camera runs (e.g. no poses for a while). */
  dropTracking() {
    if (!this.on || this.trackingFailed) return;
    this.trackAttempt++;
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
    return this.on && !!this.info && this.video.videoWidth > 0;
  }
  get stream() {
    return this.video.srcObject;
  }

  /** Start (or restart with another camera). Resolves true when the camera and tracking run. */
  async start(facing = this.facing) {
    this.wantOn = true;
    if (this.on && facing === this.facing) return true;
    if (this.on) this.stop(true);
    this.facing = facing;
    this.on = true;
    const token = ++this.token;
    this.setStatus("Starting camera…");
    const res = await startCamera(this.video, facing);
    if (token !== this.token || res.code === "Cancelled") return false;
    if (!res.ok) {
      this.on = false;
      this.debug.note("camera error " + res.code);
      this.setStatus(res.message, "error", true);
      return false;
    }
    this.info = res.info;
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
    startPoseLoop(this.video, (poses, tGrab) => {
      const pose = poses && poses[0];
      this.overlay.draw(pose ? pose.keypoints : null);
      this.debug.onPoses(poses);
      if (this.onPoses) this.onPoses(poses, tGrab, this.video);
    });
    this.setStatus(this.wrongCameraText(), "warn");
    this.tracking("on");
    return true;
  }

  wrongCameraText() {
    return this.wrongCamera ? "No rear camera was available, so the front camera is in use." : "";
  }

  /** Stop the camera and tracking. keepWanted: internal restart, don't forget the wish to run. */
  stop(keepWanted = false) {
    if (!keepWanted) this.wantOn = false;
    this.token++;
    if (!this.on && !isCameraActive()) return;
    this.on = false;
    this.info = null;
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
