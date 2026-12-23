/**
 * Deterministic synthetic pose trajectories exercising conservative heuristics.
 * Run from repo root: node --test serve-coach/tests/segmentation.test.mjs
 * This is NOT validation against real serves or a labelled benchmark.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { detectServeCandidates, SERVE_SEGMENTATION_VERSION } from "../js/serve-segmentation.js";

const WIDTH = 1000;
const HEIGHT = 700;
const options = { width: WIDTH, height: HEIGHT, arm: "R" };
const shapes = {
  bent: [[0, 0], [100, 0], [100, -100]],
  near: [[0, 0], [60, -80], [40, -178]],
  peak: [[0, 0], [0, -100], [0, -200]],
  lowerPeak: [[0, 0], [40, -100], [80, -195]],
  down: [[0, 0], [40, 90], [80, 175]],
  almostDown: [[0, 0], [100, 0], [100, -10]],
  folded: [[0, 0], [1, 0], [1, -1]],
};
function frame(t, shape, arm = "right", score = 0.9) {
  const kp = Array(51).fill(0);
  const ids = arm === "left" ? [5, 7, 9] : [6, 8, 10];
  const sign = arm === "left" ? -1 : 1;
  shapes[shape].forEach(([dx, dy], i) => {
    const ix = ids[i] * 3;
    kp.splice(ix, 3, (500 + sign * dx) / WIDTH, (300 + dy) / HEIGHT, score);
  });
  return { t, kp };
}
const motion = (start = 0, apex = "peak", arm = "right", step = 100) =>
  ["bent", "bent", "near", apex, "near", "down", "down"]
    .map((shape, i) => frame(start + i * step, shape, arm));

test("separate windows have their own peak even when one is lower, with original indices and sync offset", () => {
  const frames = [...motion(200), ...motion(3000, "lowerPeak")];
  const result = detectServeCandidates(frames, { ...options, offsetMs: 100, durationMs: 4000 });
  assert.equal(result.length, 2);
  assert.deepEqual(result.map((x) => [x.startFrameIndex, x.reachFrameIndex, x.endFrameIndex]), [[0, 3, 6], [7, 10, 13]]);
  assert.deepEqual(result.map((x) => [x.startTimestampMs, x.reachTimestampMs, x.endTimestampMs]), [[100, 400, 700], [2900, 3200, 3500]]);
  assert.ok(result[0].endTimestampMs < result[1].startTimestampMs);
  for (const candidate of result) {
    assert.equal(candidate.version, SERVE_SEGMENTATION_VERSION);
    assert.equal(candidate.arm, "right");
    assert.equal(candidate.confidence, "supported");
    assert.equal(candidate.trackingMinScore, 0.9);
    assert.ok(candidate.reachElbowDegrees >= 145);
    assert.equal("contactTimestamp" in candidate, false, "must not claim ball contact");
  }
});

test("left handedness and aspect-ratio-correct angle; no guessed handedness", () => {
  const left = motion(0, "peak", "left");
  for (const arm of ["L", "left"]) {
    const [candidate] = detectServeCandidates(left, { ...options, arm });
    assert.equal(candidate.arm, "left");
    assert.ok(Math.abs(candidate.reachElbowDegrees - 180) < 0.0001);
  }
  for (const arm of ["right", "R", null, undefined, "auto", "unknown"]) {
    assert.deepEqual(detectServeCandidates(left, { ...options, arm }), []);
  }
});

test("overlapping peaks from one overhead motion are deduplicated and the highest local reach wins", () => {
  const frames = ["bent", "bent", "near", "lowerPeak", "near", "peak", "near", "down", "down"]
    .map((shape, i) => frame(i * 80, shape));
  const candidates = detectServeCandidates(frames, options);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].reachFrameIndex, 5);
  assert.equal(candidates[0].endFrameIndex, 8);
});

test("two otherwise supported motions extremely close together are conservatively not double counted", () => {
  const frames = [...motion(0), ...motion(900, "lowerPeak")];
  const candidates = detectServeCandidates(frames, options);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].reachTimestampMs, 300);
});

test("gaps and low confidence cannot be interpolated across preparation, reach or lowering", () => {
  for (const badIndex of [1, 2, 3, 4, 5]) {
    const frames = motion();
    const wristScore = 10 * 3 + 2;
    frames[badIndex].kp[wristScore] = 0.59;
    assert.deepEqual(detectServeCandidates(frames, options), [], "low score at " + badIndex);
  }
  for (const gapIndex of [2, 3, 4, 5]) {
    const frames = motion();
    for (let i = gapIndex; i < frames.length; ++i) frames[i].t += 81;
    assert.deepEqual(detectServeCandidates(frames, options), [], "181ms gap before " + gapIndex);
  }
  for (const invalid of [null, [], (() => { const kp = frame(300, "peak").kp; kp[10 * 3] = 1.01; return kp; })()]) {
    const frames = motion();
    frames[3].kp = invalid;
    assert.deepEqual(detectServeCandidates(frames, options), []);
  }
  const frames = motion();
  frames[2].kp[10 * 3 + 2] = 0.6;
  assert.equal(detectServeCandidates(frames, options)[0].trackingMinScore, 0.6);
});

test("a missing pattern in one region does not suppress independently tracked later evidence", () => {
  const incomplete = motion();
  incomplete[3].kp = null;
  const frames = [...incomplete, ...motion(2000, "lowerPeak")];
  const result = detectServeCandidates(frames, options);
  assert.equal(result.length, 1);
  assert.equal(result[0].reachFrameIndex, 10);
  assert.equal(result[0].reachTimestampMs, 2300);
});

test("isolated apex, static overhead pose, flexion-only repeats and clipped follow-through return no candidate", () => {
  const trajectories = [
    ["down", "down", "down", "peak", "down", "down", "down"],
    Array(10).fill("peak"),
    Array(10).fill("bent"),
    ["bent", "bent", "down", "peak", "down", "down", "down"],
    ["bent", "bent", "near", "peak", "near", "almostDown", "almostDown"],
    ["bent", "bent", "near", "peak", "near", "down"],
    ["folded", "folded", "near", "peak", "near", "down", "down"],
  ];
  for (const shapes of trajectories) {
    assert.deepEqual(detectServeCandidates(shapes.map((shape, i) => frame(i * 100, shape)), options), []);
  }
});

test("timestamp ordering and video bounds are respected; offset does not invent missing evidence", () => {
  const frames = motion(200);
  assert.deepEqual(detectServeCandidates(frames, { ...options, offsetMs: 201 }), []);
  assert.deepEqual(detectServeCandidates(frames, { ...options, durationMs: 799 }), []);
  const result = detectServeCandidates(frames, { ...options, offsetMs: -100, durationMs: 900 });
  assert.equal(result[0].startTimestampMs, 300);
  assert.equal(result[0].endTimestampMs, 900);
  const duplicate = motion();
  duplicate[3].t = duplicate[2].t;
  assert.deepEqual(detectServeCandidates(duplicate, options), []);
  const reverse = motion();
  reverse[3].t = 1;
  assert.deepEqual(detectServeCandidates(reverse, options), []);
  const broken = motion();
  broken[3].t = NaN;
  assert.deepEqual(detectServeCandidates(broken, options), []);
});

test("invalid geometry, timing configuration and empty data return no candidate", () => {
  const frames = motion();
  for (const invalid of [
    { width: 0 }, { height: Infinity }, { offsetMs: NaN }, { durationMs: 0 },
    { durationMs: NaN }, { width: "1000" }, { arm: "auto" },
  ]) {
    assert.deepEqual(detectServeCandidates(frames, { ...options, ...invalid }), []);
  }
  assert.deepEqual(detectServeCandidates(frames, null), []);
  assert.deepEqual(detectServeCandidates([], options), []);
  assert.deepEqual(detectServeCandidates(null, options), []);
});

test("caller frames are not mutated, and repeated analyses are deterministic", () => {
  const frames = Object.freeze(motion().map((f) => Object.freeze({ t: f.t, kp: Object.freeze(f.kp) })));
  assert.deepEqual(detectServeCandidates(frames, options), detectServeCandidates(frames, options));
  assert.equal(detectServeCandidates(frames, options).length, 1);
});

test("15 minute synthetic input at 25fps finds separate windows without global apex dependence", () => {
  const step = 40;
  const cycle = 4000;
  const durationMs = 15 * 60 * 1000;
  const pattern = [
    "bent", "bent", "bent", "near", "near", "near",
    "peak", "peak", "peak", "near", "near", "near", "down", "down", "down",
  ];
  const frames = Array.from({ length: durationMs / step }, (_, i) => {
    const t = i * step;
    const shape = pattern[(t % cycle) / step] || "down";
    return frame(t, shape === "peak" && Math.floor(t / cycle) % 2 ? "lowerPeak" : shape);
  });
  const candidates = detectServeCandidates(frames, { ...options, durationMs });
  assert.equal(candidates.length, durationMs / cycle);
  assert.ok(candidates.every((p, i) => i === 0 || candidates[i - 1].endTimestampMs < p.startTimestampMs));
  assert.ok(candidates.every((p) => p.endTimestampMs <= durationMs));
});
