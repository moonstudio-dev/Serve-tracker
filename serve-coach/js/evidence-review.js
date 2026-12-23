/*
 * Local, demonstration-stage observations over a detector candidate's original
 * MoveNet frames. These rules describe only projected landmark relationships;
 * they neither assess technique nor establish that a serve or contact occurred.
 * Thresholds are conservative engineering choices, NOT calibrated confidence,
 * coaching targets or clinically validated measurements.
 */
const MIN_SCORE = 0.65;
const MIN_GAP_MS = 8;
const MAX_GAP_MS = 180;
const MIN_SAMPLES = 3;
const MIN_SPAN_MS = 80;
const MIN_IMAGE_MARGIN = 0.025;
const MOVEMENT_MARGIN = 0.06;
const LIMITATIONS = Object.freeze([
  "Based on estimated body landmarks in a 2D camera image, not measured 3D motion.",
  "A possible serve is not a confirmed serve. Ball, racket and impact are not tracked.",
  "Camera angle, occlusion and tracking errors can affect these observations; they do not grade technique.",
]);

const armNames = { L: "left", R: "right", left: "left", right: "right" };
const indices = { left: [5, 9], right: [6, 10] };

function point(frame, i) {
  const kp = frame?.kp;
  if (!Array.isArray(kp) || kp.length !== 51) return null;
  const x = kp?.[i * 3], y = kp?.[i * 3 + 1], score = kp?.[i * 3 + 2];
  if (![x, y, score].every(Number.isFinite)
    || x < 0 || x > 1 || y < 0 || y > 1
    || score < MIN_SCORE || score > 1) return null;
  return { x, y };
}

function sample(frame, arm, offsetMs, durationMs, index) {
  const t = frame?.t - offsetMs;
  if (!Number.isFinite(t) || t < 0 || t > durationMs) return null;
  const [s, w] = indices[arm].map(i => point(frame, i));
  if (!s || !w) return null;
  // Positive means the wrist appears higher than its own shoulder in the image.
  return { timestampMs: t, height: s.y - w.y, index };
}

function contiguousRuns(samples, keep = () => true) {
  const runs = [];
  let current = [];
  const flush = () => { if (current.length) runs.push(current); current = []; };
  for (const s of samples) {
    if (!s || !keep(s)) { flush(); continue; }
    const prev = current[current.length - 1];
    if (prev && (s.index !== prev.index + 1
      || s.timestampMs - prev.timestampMs < MIN_GAP_MS
      || s.timestampMs - prev.timestampMs > MAX_GAP_MS)) flush();
    current.push(s);
  }
  flush();
  return runs;
}

function sufficientRun(run) {
  return run.length >= MIN_SAMPLES
    && run[run.length - 1].timestampMs - run[0].timestampMs >= MIN_SPAN_MS;
}

function longestSupportedRun(runs) {
  // Deterministic, longest in sample count; a tie prefers the earlier interval.
  return runs.filter(sufficientRun).sort((a, b) => b.length - a.length)[0] || null;
}

function observation(kind, label, detail, run) {
  return {
    kind, label, detail,
    startTimestampMs: run[0].timestampMs,
    endTimestampMs: run[run.length - 1].timestampMs,
    timestampMs: run[Math.floor((run.length - 1) / 2)].timestampMs,
    frameCount: run.length,
  };
}

function medianHeight(run) {
  const heights = run.map(s => s.height).sort((a, b) => a - b);
  const m = heights.length >> 1;
  return heights.length % 2 ? heights[m] : (heights[m - 1] + heights[m]) / 2;
}

/** Compare sustained early and late relative wrist positions, never joint angles. */
function relativeChange(samples, direction) {
  const runs = contiguousRuns(samples);
  for (const run of runs) {
    // Separate early and late groups, each spanning actual sampled time.
    if (run.length < MIN_SAMPLES * 2) continue;
    let aEnd = MIN_SAMPLES;
    while (aEnd < run.length && !sufficientRun(run.slice(0, aEnd))) aEnd++;
    let bStart = run.length - MIN_SAMPLES;
    while (bStart >= 0 && !sufficientRun(run.slice(bStart))) bStart--;
    if (aEnd > bStart || bStart < 0) continue;
    const first = run.slice(0, aEnd), last = run.slice(bStart);
    // Every later frame must corroborate the earlier group, which avoids a
    // single high-scoring outlier manufacturing an apparent change.
    const earlier = medianHeight(first), later = medianHeight(last);
    const corroborates = last.every(s => (s.height - earlier) * direction >= MOVEMENT_MARGIN);
    if ((later - earlier) * direction >= MOVEMENT_MARGIN
      && first.every(s => (later - s.height) * direction >= MOVEMENT_MARGIN)
      && corroborates) return { run, later: last };
  }
  return null;
}

function insufficient(reason, quality = { trackedFrames: 0, totalFrames: 0, coverage: 0, notes: [] }) {
  return {
    status: "insufficient",
    observations: [],
    quality: { ...quality, notes: [...quality.notes, reason] },
    limitations: [...LIMITATIONS],
    practiceCue: null,
    comparison: null,
  };
}

/**
 * Review one supported detector candidate with original, unsmoothed source
 * frame array. Indices are inclusive. The offset and duration must be the same
 * video timeline options used during segmentation. Returns plain JSON data.
 */
export function reviewCandidate(frames, candidate, { offsetMs = 0, durationMs = Infinity } = {}) {
  const arm = Object.hasOwn(armNames, candidate?.arm) ? armNames[candidate.arm] : null;
  if (!arm || !Array.isArray(frames) || candidate?.confidence !== "supported"
    || !Number.isFinite(offsetMs) || typeof durationMs !== "number" || !(durationMs >= 0)) {
    return insufficient("No supported candidate with a known selected serving side and valid timeline.");
  }
  const { startFrameIndex: start, reachFrameIndex: reach, endFrameIndex: end } = candidate;
  if (![start, reach, end].every(Number.isInteger)
    || start < 0 || start > reach || reach > end || end >= frames.length) {
    return insufficient("The candidate frame window is invalid.");
  }
  // Refuse to attach evidence to another candidate or timeline accidentally.
  const boundaries = [
    [start, candidate.startTimestampMs], [reach, candidate.reachTimestampMs],
    [end, candidate.endTimestampMs],
  ];
  if (boundaries.some(([i, expected]) => !Number.isFinite(expected)
    || expected < 0 || expected > durationMs || !Number.isFinite(frames[i]?.t)
    || Math.abs(frames[i].t - offsetMs - expected) > 2)) {
    return insufficient("The candidate timestamps do not match the supplied video timeline.");
  }

  const otherArm = arm === "left" ? "right" : "left";
  const selected = [], other = [];
  let priorTime = null;
  for (let i = start; i <= end; i++) {
    const frame = frames[i];
    const videoTime = frame?.t - offsetMs;
    const validTime = Number.isFinite(videoTime) && videoTime >= 0
      && videoTime <= durationMs && (priorTime === null || videoTime > priorTime);
    if (!validTime) {
      selected.push(null); other.push(null);
      continue;
    }
    priorTime = videoTime;
    selected.push(sample(frame, arm, offsetMs, durationMs, i));
    other.push(sample(frame, otherArm, offsetMs, durationMs, i));
  }
  const trackedFrames = selected.filter(Boolean).length;
  const totalFrames = selected.length;
  const quality = {
    trackedFrames, totalFrames, coverage: trackedFrames / totalFrames,
    notes: [
      "Tracked frames have usable estimated shoulder and wrist points on the selected side. This is not an accuracy or technique score.",
      ...(trackedFrames < totalFrames ? ["Missing or low-score frames were not used or bridged."] : []),
    ],
  };
  // If the candidate itself barely has usable selected-side frames, do not
  // turn a reliable-looking other wrist into a serve-specific review.
  if (trackedFrames < MIN_SAMPLES || quality.coverage < 0.5
    || !longestSupportedRun(contiguousRuns(selected))) {
    return insufficient("Too little continuous selected-side tracking to describe this candidate reliably.", quality);
  }

  const observations = [];
  const high = longestSupportedRun(contiguousRuns(selected, s => s.height >= MIN_IMAGE_MARGIN));
  if (high) observations.push(observation(
    "selected-wrist-higher", "Selected-side wrist above shoulder",
    "The estimated wrist appears higher than the same-side shoulder in the camera image over several tracked frames.", high));
  const otherHigh = longestSupportedRun(contiguousRuns(other,
    s => s.index < reach && s.height >= MIN_IMAGE_MARGIN));
  if (otherHigh) observations.push(observation(
    "other-wrist-higher", "Other wrist above shoulder before estimated reach",
    "The estimated opposite-side wrist appears above its shoulder during this part of the candidate. This does not establish a ball toss.", otherHigh));

  const up = relativeChange(selected.slice(0, reach - start + 1), 1);
  if (up) observations.push({
    ...observation("selected-wrist-rises", "Selected-side wrist position rises",
      "The estimated wrist is higher relative to its shoulder later in this image interval than earlier.", up.run),
    timestampMs: up.later[0].timestampMs,
  });
  const down = relativeChange(selected.slice(reach - start), -1);
  if (down) observations.push({
    ...observation("selected-wrist-lowers", "Selected-side wrist position lowers",
      "The estimated wrist is lower relative to its shoulder later in this image interval than earlier.", down.run),
    timestampMs: down.later[0].timestampMs,
  });

  if (!observations.length) return insufficient(
    "Tracking is available, but no sustained landmark relationship meets these experimental review rules.", quality);
  observations.sort((a, b) => a.timestampMs - b.timestampMs);
  return {
    status: "supported", observations, quality,
    limitations: [...LIMITATIONS],
    practiceCue: {
      label: "Optional general practice idea",
      detail: "If comfortable, try the guide's shadow-only trophy freeze without a ball, then complete a relaxed swing. This is general practice, not a correction inferred from this clip.",
    },
    comparison: null,
  };
}

/** Preserve candidate ordering and never borrow observations from other windows. */
export function reviewServeCandidates(frames, candidates, options = {}) {
  return Array.isArray(candidates)
    ? candidates.map(candidate => reviewCandidate(frames, candidate, options))
    : [];
}
