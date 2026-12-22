/**
 * Deterministic lifecycle regressions with mocked browser APIs / storage.
 * From the repo root:
 *   node --experimental-vm-modules --test serve-coach/tests/engineering-regression.mjs
 * These do NOT claim physical-device, real MediaRecorder, IndexedDB or MoveNet validation.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";

const context = (globals = {}) =>
  vm.createContext({
    console, performance, Blob, URLSearchParams,
    setTimeout, clearTimeout, setInterval, clearInterval,
    navigator: {},
    ...globals,
  });
async function source(ctx, name) {
  return new vm.SourceTextModule(
    await readFile(new URL("../js/" + name, import.meta.url), "utf8"),
    { context: ctx, identifier: name },
  );
}
function stub(ctx, exports) {
  return new vm.SyntheticModule(Object.keys(exports), function () {
    for (const [k, v] of Object.entries(exports)) this.setExport(k, v);
  }, { context: ctx });
}
async function instantiate(mod, deps = {}) {
  await mod.link((spec) => {
    assert.ok(deps[spec], `Unstubbed module: ${spec}`);
    return deps[spec];
  });
  await mod.evaluate();
  return mod.namespace;
}

class FakeTrack extends EventTarget {
  readyState = "live";
  label = "test camera";
  getSettings() { return { facingMode: "environment", width: 720, height: 1280 }; }
  stop() { this.readyState = "ended"; }
  end() {
    this.stop();
    this.dispatchEvent(new Event("ended"));
  }
}
function fakeStream() {
  const track = new FakeTrack();
  return { track, getTracks: () => [track], getVideoTracks: () => [track] };
}
function fakeVideo() {
  return {
    srcObject: null, videoWidth: 720, videoHeight: 1280,
    muted: false, setAttribute() {}, async play() {}, pause() {},
  };
}
const cameraContext = (getUserMedia) => context({
  navigator: { mediaDevices: { getUserMedia }, userAgent: "", maxTouchPoints: 0 },
  window: { isSecureContext: true, matchMedia: () => ({ matches: false }) },
});

for (const oldFirst of [true, false]) {
  test(`cancelled camera stream never poisons next generation (old resolves ${oldFirst ? "first" : "last"})`, async () => {
    const queued = [];
    const ctx = cameraContext(() => new Promise((resolve) => queued.push(resolve)));
    const cam = await instantiate(await source(ctx, "camera.js"));
    const oldVideo = fakeVideo(), newVideo = fakeVideo();
    const oldStream = fakeStream(), newStream = fakeStream();
    const oldStart = cam.startCamera(oldVideo);
    assert.equal(queued.length, 1);
    cam.stopCamera(oldVideo);
    const newStart = cam.startCamera(newVideo);
    assert.equal(queued.length, 2);
    if (oldFirst) {
      queued[0](oldStream);
      assert.equal((await oldStart).code, "Cancelled");
      assert.equal(oldStream.track.readyState, "ended");
      // A third same-generation caller must join the second request, not open a third.
      const sameStart = cam.startCamera(newVideo);
      assert.equal(queued.length, 2);
      queued[1](newStream);
      assert.equal((await sameStart).ok, true);
    } else {
      queued[1](newStream);
      assert.equal((await newStart).ok, true);
      queued[0](oldStream);
    }
    assert.equal((await oldStart).code, "Cancelled");
    assert.equal((await newStart).ok, true);
    assert.equal(oldStream.track.readyState, "ended");
    assert.equal(newStream.track.readyState, "live");
    assert.equal(newVideo.srcObject, newStream);
    assert.equal(cam.isCameraActive(), true);
    cam.stopCamera(newVideo);
  });
}

test("ended camera is no longer ready; same-facing start reopens the stream", async () => {
  const opened = [];
  const ctx = cameraContext(async () => {
    const stream = fakeStream(); opened.push(stream); return stream;
  });
  const camera = await source(ctx, "camera.js");
  const mod = await source(ctx, "preview.js");
  const pose = stub(ctx, {
    loadMoveNet: async () => {},
    startPoseLoop() {},
    stopPoseLoop() {},
    getPoseInfo: () => ({ running: true }),
  });
  const overlay = stub(ctx, { SkeletonOverlay: class { clear() {} draw() {} } });
  const { Preview } = await instantiate(mod, {
    "./camera.js": camera, "./pose.js": pose, "./overlay.js": overlay,
  });
  const status = { dataset: {} };
  const retry = { addEventListener() {} };
  const preview = new Preview({ video: fakeVideo(), canvas: {}, status, retry });
  await preview.start();
  assert.equal(preview.cameraOn, true);
  opened[0].track.end();
  assert.equal(preview.cameraOn, false);
  assert.match(status.textContent, /Camera stopped/);
  assert.equal(retry.hidden, false);
  await preview.start();
  assert.equal(opened.length, 2);
  assert.equal(preview.cameraOn, true);
  preview.stop();
});

class MockRecorder {
  constructor(stream, callbacks) {
    Object.assign(this, callbacks, { stream, seq: 0, bytes: 0, mime: "video/mp4" });
    this.stopConfirmed = true;
  }
  async start() { this.startPerf = performance.now(); }
  async stop() { return this.stopConfirmed; }
  emit(text) {
    const chunk = new Blob([text]);
    this.bytes += chunk.size;
    this.onChunk(chunk, this.seq++);
  }
}
async function sessionFixture() {
  const ctx = context();
  const clips = new Map(), chunks = new Map(), poses = new Map();
  let next = 0, failVideo = false, failPoses = false;
  const store = stub(ctx, {
    storageStatus: async () => ({ freeMB: null }),
    requestPersistentStorage() {},
    prefs: { get() {} }, KEYS: {},
    createSession: async () => ({ id: "session", status: "active" }),
    endSession: async () => {},
    createClip: async (sessionId, fields) => {
      const clip = { ...fields, id: String(++next), sessionId, status: "recording" };
      clips.set(clip.id, clip); chunks.set(clip.id, new Map()); poses.set(clip.id, []);
      return clip;
    },
    updateClip: async (id, changes) => clips.set(id, { ...clips.get(id), ...changes }),
    putChunk: async (id, seq, blob) => {
      if (failVideo) throw new DOMException("Storage write failed", "UnknownError");
      chunks.get(id).set(seq, blob);
    },
    putPoses: async (id, seq, data) => {
      if (failPoses) throw new DOMException("Pose storage failed", "UnknownError");
      poses.get(id).push(...data);
    },
    finalizeClipData: async () => {},
    deleteClip: async (clip) => { clips.delete(clip.id); chunks.delete(clip.id); poses.delete(clip.id); },
  });
  const rec = stub(ctx, {
    ClipRecorder: MockRecorder, BITRATE: 2_000_000, recordingSupported: () => true,
  });
  const contact = stub(ctx, { resolveServingArm: () => "right" });
  const { PracticeSession } = await instantiate(await source(ctx, "session.js"), {
    "./store.js": store, "./recorder.js": rec, "./contact-analysis.js": contact,
  });
  const ps = new PracticeSession();
  ps.use({ id: "session", status: "active" });
  const start = () => ps.startClip({}, { width: 720, height: 1280, tracking: true });
  return { ps, start, clips, chunks, poses,
    failVideo: () => { failVideo = true; },
    failPoses: () => { failPoses = true; },
  };
}

test("success reports only stored chunks; missing video never appears as a saved clip", async () => {
  const f = await sessionFixture();
  await f.start();
  f.ps.rec.emit("previous good clip");
  const good = await f.ps.stopClip();
  assert.equal(good.video.chunks, 1);
  assert.equal(good.video.bytes, f.chunks.get(good.id).get(0).size);
  assert.equal(f.clips.get(good.id).status, "saved");
  await f.start();
  f.ps.rec.emit("committed first chunk");
  const badId = f.ps.clip.id;
  f.failVideo();
  const events = [];
  const finished = new Promise((resolve) => f.ps.on((type, value) => {
    events.push(type);
    if (type === "clip-saved") resolve(value);
  }));
  f.ps.rec.emit("rejected subsequent chunk");
  assert.equal(await finished, null);
  assert.ok(events.includes("save-failed"));
  assert.equal(f.clips.has(badId), false);
  assert.equal(f.chunks.has(badId), false);
  assert.equal(f.clips.get(good.id).status, "saved");
  assert.equal(f.ps.state, "idle");
});

test("missing final MediaRecorder stop confirmation is not a saved clip", async () => {
  const f = await sessionFixture();
  await f.start();
  f.ps.rec.emit("an incomplete container");
  const id = f.ps.clip.id;
  f.ps.rec.stopConfirmed = false;
  assert.equal(await f.ps.stopClip(), null);
  assert.equal(f.clips.has(id), false);
  assert.equal(f.ps.state, "idle");
});

test("old recorder callbacks cannot contaminate or stop a new clip", async () => {
  const f = await sessionFixture();
  await f.start();
  const old = f.ps.rec;
  old.emit("old"); await f.ps.stopClip();
  await f.start();
  old.emit("late");
  old.onEnded("camera stopped");
  old.onError(new Error("old failure"));
  assert.equal(f.ps.state, "recording");
  assert.equal(f.chunks.get(f.ps.clip.id).size, 0);
  f.ps.rec.emit("new");
  const saved = await f.ps.stopClip();
  assert.equal(saved.video.chunks, 1);
  assert.equal(await f.chunks.get(saved.id).get(0).text(), "new");
});

const kp = (score) => Array.from({ length: 17 }, (_, i) => ({ x: i + 1, y: i + 1, score }));
test("empty and low-confidence frames are not counted as movement", async () => {
  const f = await sessionFixture();
  await f.start();
  f.ps.addPose(null, performance.now(), 720, 1280);
  f.ps.addPose(kp(0.05), performance.now(), 720, 1280);
  f.ps.rec.emit("video");
  const saved = await f.ps.stopClip();
  assert.equal(saved.poses.tracking, false);
  assert.equal(saved.poses.frames, 0);
  assert.equal(f.poses.get(saved.id).length, 0);
});

test("only committed usable pose frames are reported in saved metadata", async () => {
  const f = await sessionFixture();
  await f.start();
  f.ps.addPose(kp(0.9), performance.now(), 720, 1280);
  f.ps.rec.emit("video");
  const saved = await f.ps.stopClip();
  assert.equal(saved.poses.tracking, true);
  assert.equal(saved.poses.frames, 1);
  await f.start();
  f.failPoses();
  f.ps.addPose(kp(0.9), performance.now(), 720, 1280);
  f.ps.rec.emit("video");
  const videoOnly = await f.ps.stopClip();
  assert.equal(videoOnly.poses.tracking, false);
  assert.equal(videoOnly.poses.frames, 0);
  assert.equal(videoOnly.status, "saved");
});

test("real ClipRecorder wrapper returns false on timeout and detaches all callbacks", async () => {
  class FakeMediaRecorder {
    static isTypeSupported() { return true; }
    constructor() { this.state = "inactive"; this.mimeType = "video/mp4"; }
    start() { this.state = "recording"; queueMicrotask(() => this.onstart?.()); }
    stop() { this.state = "inactive"; /* intentionally no stop event */ }
  }
  const ctx = context({
    MediaRecorder: FakeMediaRecorder,
    setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, 30)),
  });
  const { ClipRecorder } = await instantiate(await source(ctx, "recorder.js"));
  const rec = new ClipRecorder(fakeStream());
  await rec.start();
  assert.equal(await rec.stop(), false);
  for (const handler of ["ondataavailable", "onstart", "onstop", "onerror"])
    assert.equal(rec.mr[handler], null);
});
