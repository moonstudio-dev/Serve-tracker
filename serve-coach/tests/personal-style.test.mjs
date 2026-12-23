/**
 * Pure synthetic regression tests. Not real player footage or an accuracy benchmark.
 * node --test serve-coach/tests/personal-style.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { detectServeCandidates } from "../js/serve-segmentation.js";
import {
  describePersonalStyle, styleSetup, matchingStyleSetup, compareProfiles,
  compareReferencePoseSeries,
} from "../js/personal-style.js";

const W = 1000, H = 700;
const setup = {
  width: W, height: H, arm: "right", offsetMs: 0, durationMs: 10000,
  tripodPosition: "side", side: "deuce", cameraFacing: "environment",
  orientation: "landscape", recordedHand: true,
};
const shapes = {
  bent: [[0, 0], [100, 0], [100, -100]],
  near: [[0, 0], [60, -80], [40, -178]],
  alteredNear: [[0, 0], [40, -92], [50, -192]],
  peak: [[0, 0], [0, -100], [0, -200]],
  down: [[0, 0], [40, 90], [80, 175]],
};
function frame(t, phase, kneeDegrees, arm = "right") {
  const kp = Array(51).fill(0);
  const left = arm === "left";
  const sign = left ? -1 : 1;
  const ids = left ? [5, 7, 9] : [6, 8, 10];
  shapes[phase].forEach(([dx, dy], i) => kp.splice(ids[i] * 3, 3, (500 + sign * dx) / W, (300 + dy) / H, 0.9));
  if (Number.isFinite(kneeDegrees)) {
    const leg = left ? [11, 13, 15] : [12, 14, 16];
    const a = kneeDegrees * Math.PI / 180;
    [[500, 400], [500, 500], [500 + sign * 100 * Math.sin(a), 500 - 100 * Math.cos(a)]]
      .forEach(([x, y], i) => kp.splice(leg[i] * 3, 3, x / W, y / H, 0.9));
  }
  return { t, kp };
}

function motion(start = 0, { pre = 3, post = 1, step = 80, near = "near",
  early = 90, late = 170, arm = "right" } = {}) {
  const pattern = ["bent", "bent", ...Array(pre).fill(near), "peak", ...Array(post).fill(near), "down", "down"];
  return pattern.map((phase, i) => frame(start + i * step, phase, i < 3 ? early : late, arm));
}
function profile(frames, options = setup) {
  return describePersonalStyle(frames, detectServeCandidates(frames, options), options);
}

test("supported window reports transparent before/after timing and stable projected knee change", () => {
  const data = profile(motion());
  assert.equal(data.status, "supported");
  assert.equal(data.candidateCount, 1);
  assert.equal(data.describedCount, 1);
  const [c] = data.candidates;
  assert.equal(c.preReachMs, 400);
  assert.equal(c.postReachMs, 240);
  assert.equal(c.preReachShare, 0.625);
  assert.ok(Math.abs(c.kneeChangeDegrees - 80) < 0.001);
  assert.equal(c.kneeSamples, 6);
  assert.equal(data.metrics.preReachMs.median, 400);
  assert.equal(data.metrics.preReachMs.spread, null);
  assert.ok(data.observations.some(o => o.kind === "timing" && o.sampleCount === 1));
  assert.ok(data.observations.some(o => o.kind === "knee" && o.sampleCount === 1));
});

test("sample ranges require at least three valid nonoverlapping windows and known setup", () => {
  const frames = [...motion(0), ...motion(2000, { pre: 4 }), ...motion(4000, { pre: 5 })];
  const data = profile(frames);
  assert.equal(data.describedCount, 3);
  assert.deepEqual(data.metrics.preReachMs, {
    count: 3, median: 480, spread: 160, min: 400, max: 560,
  });
  assert.equal(data.observations.find(o => o.kind === "spread").sampleCount, 3);
  const two = profile(frames.slice(0, motion(0).length + motion(2000, { pre: 4 }).length));
  assert.equal(two.metrics.preReachMs.spread, null);
  const unknown = profile(frames, { ...setup, recordedHand: false });
  assert.equal(unknown.setup, null);
  assert.equal(unknown.metrics.preReachMs.spread, null);
  assert.equal(unknown.metrics.preReachMs.min, null);
  assert.equal(unknown.metrics.kneeChangeDegrees.count, 0);
  assert.ok(unknown.observations.every(o => o.kind === "timing"));
});

test("knee observations require side view, contiguous confidence, distinct stable early/late groups", () => {
  const frames = motion();
  const missing = motion();
  missing[2].kp[14 * 3 + 2] = 0.64;
  const unstable = motion();
  unstable[1] = frame(80, "bent", 130);
  for (const data of [
    profile(frames, { ...setup, tripodPosition: "behind" }),
    profile(missing),
    profile(unstable),
    profile(motion(0, { pre: 1 })),
  ]) {
    assert.equal(data.status, "supported");
    assert.equal(data.metrics.kneeChangeDegrees.count, 0);
    assert.equal(data.metrics.kneeChangeDegrees.median, null);
    assert.ok(!data.observations.some(o => o.kind === "knee"));
  }
});

test("bad timestamps, gaps and serving landmarks cannot manufacture style observations from stale candidates", () => {
  const frames = motion();
  const candidates = detectServeCandidates(frames, setup);
  assert.equal(candidates.length, 1);
  assert.equal(describePersonalStyle([], candidates, setup).status, "insufficient");
  assert.equal(describePersonalStyle(frames, candidates, { ...setup, offsetMs: 50 }).status, "insufficient");
  assert.equal(describePersonalStyle(frames, candidates, { ...setup, arm: "left" }).status, "insufficient");
  const damaged = motion();
  damaged[2].kp[8 * 3 + 2] = 0.3;
  assert.equal(describePersonalStyle(damaged, candidates, setup).status, "insufficient");
  const wrongTime = motion();
  wrongTime[2].t = 700;
  assert.equal(describePersonalStyle(wrongTime, candidates, setup).status, "insufficient");
  const duplicated = describePersonalStyle(frames, [candidates[0], candidates[0], candidates[0]], setup);
  assert.equal(duplicated.candidateCount, 3);
  assert.equal(duplicated.describedCount, 1);
  assert.equal(duplicated.metrics.preReachMs.spread, null);
});

test("known matching metadata required for comparison; approximate aspect ratio is symmetric", () => {
  const a = styleSetup(setup);
  assert.ok(a);
  const invalid = [
    { recordedHand: undefined }, { side: "unknown" }, { tripodPosition: null }, { orientation: "portrait" },
    { cameraFacing: "unknown" }, { arm: "auto" }, { source: "upload" }, { width: H }, { height: 0 },
  ];
  for (const settings of invalid) assert.equal(styleSetup({ ...setup, ...settings }), null);
  const different = [
    { side: "ad" }, { tripodPosition: "behind" }, { cameraFacing: "user" }, { arm: "left" },
    { width: 1050 }, { width: H, height: W, orientation: "portrait" },
  ];
  for (const settings of different) assert.equal(matchingStyleSetup(a, styleSetup({ ...setup, ...settings })), false);
  const close = styleSetup({ ...setup, width: 1020 });
  assert.equal(matchingStyleSetup(a, close), true);
  assert.equal(matchingStyleSetup(close, a), true);
  assert.equal(matchingStyleSetup(null, null), false);
});

test("profile comparison reports B minus A with explicit units and sample counts only", () => {
  const a = profile(motion(0)), b = profile(motion(0, { pre: 4, post: 2 }));
  const comparison = compareProfiles(a, b);
  assert.equal(comparison.status, "supported");
  const row = comparison.metrics.find(x => x.kind === "preReachMs");
  assert.deepEqual(row, { kind: "preReachMs", label: "Detected start to estimated reach", unit: "ms",
    a: 400, b: 480, delta: 80, countA: 1, countB: 1, spreadA: null, spreadB: null });
  assert.equal(compareProfiles(a, profile(motion(0), { ...setup, side: "ad" })).status, "insufficient");
  assert.equal(compareProfiles(a, profile(motion(0), { ...setup, source: "upload" })).metrics.length, 0);
  const left = profile(motion(0, { arm: "left" }), { ...setup, arm: "L" });
  assert.equal(left.status, "supported");
  assert.equal(compareProfiles(a, left).status, "insufficient");
});

const series = (frames, options = setup) => ({ frames, candidate: detectServeCandidates(frames, options)[0], options });
const dense = { pre: 5, post: 5, step: 60 };

test("explicit confirmed real-source contract, matching setup, and distinct phase samples are required for reference comparison", () => {
  // Synthetic fixtures verify rules only; never built-in reference or user-visible score.
  const a = series(motion(0, dense)), b = series(motion(1000, dense));
  assert.equal(compareReferencePoseSeries(a, b).status, "insufficient");
  assert.equal(compareReferencePoseSeries(a, series(motion(0, dense), { ...setup, side: "ad" }), { referenceConfirmed: true }).status, "insufficient");
  assert.equal(compareReferencePoseSeries(a, series(motion()), { referenceConfirmed: true }).status, "insufficient");
  assert.equal(compareReferencePoseSeries(a, { ...b, candidate: null }, { referenceConfirmed: true }).status, "insufficient");
  const result = compareReferencePoseSeries(a, b, { referenceConfirmed: true });
  assert.equal(result.status, "supported");
  assert.equal(result.phaseSamples, 9);
  assert.ok(result.metrics.every(m => m.sampleCount === 9 && Math.abs(m.meanAbsoluteDifference) < 0.0001));
});

test("different tracked angular series produce nonzero measured differences without a grade; occluded leg omitted", () => {
  const a = series(motion(0, dense));
  const changed = motion(1000, { ...dense, near: "alteredNear", late: 145 });
  const result = compareReferencePoseSeries(a, series(changed), { referenceConfirmed: true });
  assert.equal(result.status, "supported");
  assert.ok(result.metrics.every(m => m.meanAbsoluteDifference > 0));
  assert.equal("score" in result, false);
  changed[2].kp[14 * 3 + 2] = 0;
  const missingLeg = compareReferencePoseSeries(a, series(changed), { referenceConfirmed: true });
  assert.deepEqual(missingLeg.metrics.map(m => m.kind), ["elbow"]);
});

test("no mutation and deterministic repeated run", () => {
  const frames = Object.freeze(motion().map(f => Object.freeze({ t: f.t, kp: Object.freeze(f.kp) })));
  assert.deepEqual(profile(frames), profile(frames));
});
