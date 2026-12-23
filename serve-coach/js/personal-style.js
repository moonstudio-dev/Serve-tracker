/*
 * Private, descriptive summaries of detected serve-like pose windows.
 * Not a validated style taxonomy, skill score, coaching judgement, or player
 * identification system. All quantities are image-plane / detector estimates.
 */
export const PERSONAL_STYLE_VERSION = 1;
const MIN_SCORE = 0.6;
const KNEE_SCORE = 0.65;
const MIN_GAP_MS = 8;
const MAX_GAP_MS = 180;
const MIN_SEGMENT_RATIO = 0.008;
const MIN_SPREAD_SAMPLES = 3;
const MIN_KNEE_GROUP_SAMPLES = 3;
const MIN_KNEE_GROUP_SPAN = 80;
const MAX_KNEE_GROUP_RANGE = 20;
const ASPECT_RATIO_TOLERANCE = 0.03;
const ARM = { left: [5, 7, 9], right: [6, 8, 10] };
const LEG = { left: [11, 13, 15], right: [12, 14, 16] };
const LIMITATIONS = Object.freeze([
  "Descriptions summarise experimental possible-serve windows, not every serve or the whole service motion.",
  "Start, overhead reach and end are estimated from body poses. The ball, racket and impact are not tracked.",
  "Angles describe a 2D camera projection, not measured 3D joint motion.",
  "Camera setup labels are recorded selections, not a measurement of actual camera position, height or distance.",
  "A range describes this small observed sample; it is not a technique, accuracy or repeatability score.",
]);

const armName = (value) => value === "L" || value === "left" ? "left"
  : value === "R" || value === "right" ? "right" : null;
const dimensionsAreValid = (width, height) =>
  Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0 &&
  Number.isFinite(Math.hypot(width, height));

/** Use explicitly recorded setup only. Uploads lack equivalent confirmed setup in this release. */
export function styleSetup(options = {}) {
  const { width, height, arm: selected, tripodPosition, side, cameraFacing, orientation,
    recordedHand, source } = options || {};
  const arm = armName(selected);
  if (recordedHand !== true || !arm || source === "upload" || !dimensionsAreValid(width, height)
    || !["behind", "side"].includes(tripodPosition)
    || !["ad", "deuce"].includes(side)
    || !["environment", "user"].includes(cameraFacing)
    || !["portrait", "landscape"].includes(orientation)
    || width === height || orientation !== (height > width ? "portrait" : "landscape")) return null;
  const aspectRatio = width / height;
  if (!Number.isFinite(aspectRatio) || aspectRatio <= 0) return null;
  return { arm, tripodPosition, side, cameraFacing, orientation, aspectRatio };
}

function canonicalSetup(setup) {
  return setup && ["left", "right"].includes(setup.arm)
    && ["behind", "side"].includes(setup.tripodPosition)
    && ["deuce", "ad"].includes(setup.side)
    && ["environment", "user"].includes(setup.cameraFacing)
    && Number.isFinite(setup.aspectRatio) && setup.aspectRatio > 0
    && (setup.orientation === "portrait" && setup.aspectRatio < 1
      || setup.orientation === "landscape" && setup.aspectRatio > 1);
}

/** Approximate recorded setup match, not proof of calibrated camera alignment. */
export function matchingStyleSetup(a, b) {
  return Boolean(canonicalSetup(a) && canonicalSetup(b)
    && ["arm", "tripodPosition", "side", "cameraFacing", "orientation"].every(key => a[key] === b[key])
    && Math.max(a.aspectRatio, b.aspectRatio) / Math.min(a.aspectRatio, b.aspectRatio) <= 1 + ASPECT_RATIO_TOLERANCE);
}

function point(frame, index, width, height, minScore) {
  const kp = frame?.kp;
  if (!Array.isArray(kp) || kp.length !== 51) return null;
  const x = kp[index * 3], y = kp[index * 3 + 1], score = kp[index * 3 + 2];
  return Number.isFinite(x) && x >= 0 && x <= 1 &&
    Number.isFinite(y) && y >= 0 && y <= 1 &&
    Number.isFinite(score) && score >= minScore && score <= 1
    ? { x: x * width, y: y * height } : null;
}

function angle(frame, indices, width, height, score = MIN_SCORE) {
  const [a, b, c] = indices.map(i => point(frame, i, width, height, score));
  if (!a || !b || !c) return null;
  const ux = a.x - b.x, uy = a.y - b.y, vx = c.x - b.x, vy = c.y - b.y;
  const u = Math.hypot(ux, uy), v = Math.hypot(vx, vy);
  const floor = Math.hypot(width, height) * MIN_SEGMENT_RATIO;
  if (!(u >= floor) || !(v >= floor)) return null;
  // Normalize vectors before the dot product to avoid overflow for bad dimensions.
  const cosine = Math.min(1, Math.max(-1, ux / u * (vx / v) + uy / u * (vy / v)));
  const degrees = Math.acos(cosine) * 180 / Math.PI;
  return Number.isFinite(degrees) ? degrees : null;
}

function timelineOptions(options) {
  const { width, height, arm: selectedArm, offsetMs = 0, durationMs = Infinity } = options || {};
  const arm = armName(selectedArm);
  if (!arm || !dimensionsAreValid(width, height) || !Number.isFinite(offsetMs)
    || !(durationMs === Infinity || Number.isFinite(durationMs) && durationMs > 0)) return null;
  return { width, height, arm, offsetMs, durationMs };
}

/** Bounds, anchor correspondence and continuous visible serving-arm evidence. No interpolation. */
function candidateRun(frames, candidate, opts) {
  if (!Array.isArray(frames) || !opts || candidate?.confidence !== "supported" ||
    armName(candidate.arm) !== opts.arm) return null;
  const { startFrameIndex: start, reachFrameIndex: reach, endFrameIndex: end } = candidate;
  if (![start, reach, end].every(Number.isInteger) ||
    start < 0 || start >= reach || reach >= end || end >= frames.length) return null;
  const boundaries = [[start, candidate.startTimestampMs], [reach, candidate.reachTimestampMs], [end, candidate.endTimestampMs]];
  if (boundaries.some(([index, t]) => !Number.isFinite(t) || t < 0 || t > opts.durationMs
    || !Number.isFinite(frames[index]?.t) || Math.abs(frames[index].t - opts.offsetMs - t) > 2)) return null;

  const run = [];
  let previous = null;
  for (let index = start; index <= end; index++) {
    const frame = frames[index], rawTime = frame?.t;
    const t = rawTime - opts.offsetMs;
    if (!Number.isFinite(rawTime) || rawTime < 0 || !Number.isFinite(t) || t < 0 || t > opts.durationMs) return null;
    if (previous !== null && (t - previous < MIN_GAP_MS || t - previous > MAX_GAP_MS)) return null;
    const armAngle = angle(frame, ARM[opts.arm], opts.width, opts.height);
    if (!Number.isFinite(armAngle)) return null;
    run.push({ index, t, armAngle,
      kneeAngle: angle(frame, LEG[opts.arm], opts.width, opts.height, KNEE_SCORE) });
    previous = t;
  }
  const hit = reach - start;
  if (run.length < 7 || hit < 2 || hit > run.length - 3) return null;
  if (run[hit].t - run[0].t < 100 || run[run.length - 1].t - run[hit].t < 100) return null;
  return { run, hit };
}

function medianOf(values) {
  const a = [...values].sort((x, y) => x - y);
  const m = a.length >> 1;
  return !a.length ? null : a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

function stats(values, comparable) {
  const valid = values.filter(Number.isFinite);
  const min = valid.length ? valid.reduce((a, b) => Math.min(a, b)) : null;
  const max = valid.length ? valid.reduce((a, b) => Math.max(a, b)) : null;
  return {
    count: valid.length,
    median: medianOf(valid),
    spread: comparable && valid.length >= MIN_SPREAD_SAMPLES ? max - min : null,
    min: comparable && valid.length >= MIN_SPREAD_SAMPLES ? min : null,
    max: comparable && valid.length >= MIN_SPREAD_SAMPLES ? max : null,
  };
}

/** Compare stable nonoverlapping early/late clusters in approach to reach only. */
function projectedKnee(run, hit, setup) {
  if (setup?.tripodPosition !== "side") return null;
  const phase = run.slice(0, hit + 1);
  if (phase.some(s => !Number.isFinite(s.kneeAngle)) || phase.length < MIN_KNEE_GROUP_SAMPLES * 2) return null;
  let earlyEnd = MIN_KNEE_GROUP_SAMPLES - 1;
  while (earlyEnd < phase.length && phase[earlyEnd].t - phase[0].t < MIN_KNEE_GROUP_SPAN) earlyEnd++;
  let lateStart = phase.length - MIN_KNEE_GROUP_SAMPLES;
  while (lateStart >= 0 && phase[phase.length - 1].t - phase[lateStart].t < MIN_KNEE_GROUP_SPAN) lateStart--;
  if (earlyEnd >= lateStart) return null;
  const early = phase.slice(0, earlyEnd + 1).map(s => s.kneeAngle);
  const late = phase.slice(lateStart).map(s => s.kneeAngle);
  const stable = group => Math.max(...group) - Math.min(...group) <= MAX_KNEE_GROUP_RANGE;
  if (!stable(early) || !stable(late)) return null;
  const earlyDegrees = medianOf(early), nearReachDegrees = medianOf(late);
  return {
    kneeChangeDegrees: nearReachDegrees - earlyDegrees,
    kneeEarlyDegrees: earlyDegrees,
    kneeNearReachDegrees: nearReachDegrees,
    kneeSamples: early.length + late.length,
  };
}

const formatMs = ms => (ms / 1000).toFixed(2) + " s";
const formatDegrees = value => Math.round(value) + "°";
function summaryObservations(metrics) {
  const observations = [], pre = metrics.preReachMs, post = metrics.postReachMs;
  if (pre.count) {
    const share = metrics.preReachShare.median;
    const detail = "Median detected start-to-reach interval " + formatMs(pre.median) +
      "; median reach-to-end interval " + formatMs(post.median) + ".";
    const label = share > 0.55 ? "More time before estimated reach" :
      share < 0.45 ? "More time after estimated reach" : "Similar before and after reach timing";
    observations.push({ kind: "timing", label, detail, sampleCount: pre.count });
  }
  const knee = metrics.kneeChangeDegrees;
  if (knee.count) {
    const text = knee.median > 10 ? "a larger projected angle near reach" :
      knee.median < -10 ? "a smaller projected angle near reach" :
        "similar projected angles in the early and near-reach samples";
    observations.push({ kind: "knee", label: "Serving-side knee in the side view",
      detail: "The sampled early and near-reach frames show " + text +
        " (median signed difference " + (knee.median > 0 ? "+" : "") + formatDegrees(knee.median) +
        "). This does not measure leg drive, force or 3D bend.",
      sampleCount: knee.count });
  }
  if (Number.isFinite(pre.spread)) {
    observations.push({ kind: "spread", label: "Observed timing range",
      detail: "Across the eligible detected windows, start-to-reach times span " +
        formatMs(pre.min) + "–" + formatMs(pre.max) +
        "; reach-to-end times span " + formatMs(post.min) + "–" + formatMs(post.max) +
        ". This is the range of this sample, not a consistency grade.",
      sampleCount: pre.count });
  }
  return observations;
}

/**
 * Describe candidates from one recorded clip only. Pass the same timeline and
 * dimensions used in segmentation; setup labels must come from the recording.
 * Each sample is a detector window, never a verified serve count.
 */
export function describePersonalStyle(frames, candidates, options = {}) {
  const opts = timelineOptions(options);
  const setup = styleSetup(options);
  const input = Array.isArray(candidates) ? candidates : [];
  const summaries = [];
  if (opts) {
    const ordered = [...input].sort((a, b) => (a?.startFrameIndex ?? Infinity) - (b?.startFrameIndex ?? Infinity));
    let priorEnd = -1, priorTimestamp = -Infinity;
    for (const candidate of ordered) {
      const supported = candidateRun(frames, candidate, opts);
      if (!supported || candidate.startFrameIndex <= priorEnd || candidate.startTimestampMs <= priorTimestamp) continue;
      const { run, hit } = supported;
      const startTimestampMs = run[0].t, reachTimestampMs = run[hit].t, endTimestampMs = run[run.length - 1].t;
      const preReachMs = reachTimestampMs - startTimestampMs;
      const postReachMs = endTimestampMs - reachTimestampMs;
      const knee = projectedKnee(run, hit, setup);
      summaries.push({
        startFrameIndex: candidate.startFrameIndex,
        reachFrameIndex: candidate.reachFrameIndex,
        endFrameIndex: candidate.endFrameIndex,
        startTimestampMs, reachTimestampMs, endTimestampMs,
        preReachMs, postReachMs, preReachShare: preReachMs / (preReachMs + postReachMs),
        kneeChangeDegrees: null, kneeEarlyDegrees: null, kneeNearReachDegrees: null, kneeSamples: 0,
        ...(knee || {}),
        trackedFrames: run.length,
      });
      priorEnd = candidate.endFrameIndex;
      priorTimestamp = endTimestampMs;
    }
  }
  const metrics = Object.fromEntries(["preReachMs", "postReachMs", "preReachShare", "kneeChangeDegrees"].map(key =>
    [key, stats(summaries.map(window => window[key]), Boolean(setup))]));
  return {
    version: PERSONAL_STYLE_VERSION,
    status: summaries.length ? "supported" : "insufficient",
    reason: summaries.length ? null : "No candidate with continuous serving-arm landmarks and matching video timestamps.",
    candidateCount: input.length,
    describedCount: summaries.length,
    setup,
    observations: summaryObservations(metrics),
    metrics,
    candidates: summaries,
    limitations: [...LIMITATIONS,
      ...(!setup ? ["Recorded camera/setup metadata is incomplete; only window timing is described, without knee or timing-range comparison."] :
        setup.tripodPosition !== "side" ? ["Knee-angle change is omitted for non-side views."] : []),
      ...(summaries.length < MIN_SPREAD_SAMPLES ? ["At least three eligible windows in a known setup are required for an observed range."] : []),
    ],
  };
}

const comparisonDefinitions = [
  ["preReachMs", "Detected start to estimated reach", "ms"],
  ["postReachMs", "Estimated reach to detected end", "ms"],
  ["preReachShare", "Fraction of detected window before reach", "fraction"],
  ["kneeChangeDegrees", "Signed projected knee angle change", "degrees"],
];
const insufficientComparison = (reason) => ({
  status: "insufficient", reason, metrics: [], limitations: [...LIMITATIONS],
});

/** Compare descriptive medians, not technique scores; delta always B − A. */
export function compareProfiles(a, b) {
  if (a?.version !== PERSONAL_STYLE_VERSION || b?.version !== PERSONAL_STYLE_VERSION ||
    a.status !== "supported" || b.status !== "supported" ||
    !matchingStyleSetup(a.setup, b.setup)) {
    return insufficientComparison("Both profiles need eligible windows and matching recorded hand, tripod, serving side, camera facing and image orientation.");
  }
  const metrics = comparisonDefinitions.flatMap(([kind, label, unit]) => {
    const lhs = a.metrics?.[kind], rhs = b.metrics?.[kind];
    if (!Number.isFinite(lhs?.median) || !Number.isFinite(rhs?.median)
      || !(lhs.count > 0) || !(rhs.count > 0)) return [];
    return [{ kind, label, unit, a: lhs.median, b: rhs.median, delta: rhs.median - lhs.median,
      countA: lhs.count, countB: rhs.count, spreadA: lhs.spread, spreadB: rhs.spread }];
  });
  return metrics.length ? { status: "supported", reason: null, metrics, limitations: [...LIMITATIONS] } :
    insufficientComparison("No common supported measurements.");
}

const REFERENCE_PHASE_DIVISIONS = 4;
const REFERENCE_MAX_SAMPLE_ERROR_MS = 75;

function phaseSamples(run, hit) {
  function group(from, to) {
    const span = run[to].t - run[from].t;
    const tolerance = Math.min(REFERENCE_MAX_SAMPLE_ERROR_MS, span / (2 * REFERENCE_PHASE_DIVISIONS));
    const samples = [];
    let prev = from - 1, nearest = from;
    for (let q = 0; q <= REFERENCE_PHASE_DIVISIONS; ++q) {
      const target = run[from].t + span * q / REFERENCE_PHASE_DIVISIONS;
      while (nearest < to && Math.abs(run[nearest + 1].t - target) < Math.abs(run[nearest].t - target)) nearest++;
      if (nearest <= prev || Math.abs(run[nearest].t - target) > tolerance) return null;
      samples.push(run[nearest]);
      prev = nearest;
    }
    return samples;
  }
  const before = group(0, hit), after = group(hit, run.length - 1);
  return before && after ? [...before, ...after.slice(1)] : null;
}

/**
 * Experimental angular-series comparison ONLY for explicit, genuinely measured
 * reference footage supplied by the user (caller must establish provenance and
 * use permission). Not wired to any built-in exemplar or professional likeness.
 *
 * user/reference: { frames, candidate, options } with recorded metadata via
 * styleSetup. Candidate timestamps and landmark evidence must match the frames.
 * referenceConfirmed requires the caller's explicit real footage selection and
 * confirmation; this pure function cannot independently verify provenance.
 *
 * Compare measured projected elbow (and optionally knee) angles at distinct
 * nearby actual saved samples, aligned separately relative to the estimated
 * reach in each candidate. This compares movement *shape* independent of time;
 * duration is deliberately not a similarity score. No invented joint data,
 * interpolation, contact matching, grade, percentage, or overall rating.
 */
export function compareReferencePoseSeries(user, reference, { referenceConfirmed = false } = {}) {
  const limits = [...LIMITATIONS,
    "Only sampled projected joint-angle differences are compared. No ball, racket, 3D motion or skill similarity is inferred.",
    "Each before-reach and after-reach interval is normalized separately; differences in duration are not included.",
    "Reference provenance and permission must be established by the caller; the analysis cannot verify them.",
  ];
  const fail = reason => ({ status: "insufficient", reason, metrics: [], phaseSamples: 0, limitations: limits });
  if (referenceConfirmed !== true) return fail("Explicitly selected, measured reference footage is required.");
  const aSetup = styleSetup(user?.options), bSetup = styleSetup(reference?.options);
  if (!matchingStyleSetup(aSetup, bSetup)) return fail("Reference and user pose windows need matching recorded setup metadata.");
  const a = candidateRun(user?.frames, user?.candidate, timelineOptions(user?.options));
  const b = candidateRun(reference?.frames, reference?.candidate, timelineOptions(reference?.options));
  if (!a || !b) return fail("Both pose windows need continuous tracked serving-arm evidence and matching timestamps.");
  const first = phaseSamples(a.run, a.hit), second = phaseSamples(b.run, b.hit);
  if (!first || !second) return fail("Not enough distinct, nearby tracked samples to compare the estimated phases.");
  const metric = (kind, label, key) => {
    const errors = first.map((s, i) => Math.abs(s[key] - second[i][key]));
    return { kind, label, unit: "degrees", sampleCount: errors.length,
      meanAbsoluteDifference: errors.reduce((sum, n) => sum + n, 0) / errors.length,
      maxAbsoluteDifference: Math.max(...errors) };
  };
  const metrics = [metric("elbow", "Projected serving-elbow angle differences", "armAngle")];
  if (aSetup.tripodPosition === "side" &&
    [...a.run, ...b.run].every(s => Number.isFinite(s.kneeAngle))) {
    metrics.push(metric("knee", "Projected serving-side knee angle differences", "kneeAngle"));
  }
  return { status: "supported", reason: null, metrics, phaseSamples: first.length, limitations: limits };
}
