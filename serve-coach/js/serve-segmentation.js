/**
 * Candidate serve windows from stored MoveNet frames ({t: pose milliseconds,
 * kp: 17 * [normalised x, normalised y, confidence]}). Pure/local; no new inference.
 *
 * This is an unvalidated image-plane motion heuristic, NOT a stroke classifier,
 * true serve count, racket path or ball-impact detector. An overhead swing or
 * other similar gesture can match; real serves with occlusion/low sampling may
 * not match. An empty array means no supported pattern, not "zero serves".
 */
export const SERVE_SEGMENTATION_VERSION = 1;

// These deliberately conservative, tunable thresholds are not calibrated probabilities.
const MIN_JOINT_SCORE = 0.6;
const MIN_GAP_MS = 8;
const MAX_GAP_MS = 180;
const MAX_PREP_MS = 1200;
const MAX_FINISH_MS = 1200;
const MIN_PHASE_MS = 100;
const MIN_REACH_SEPARATION_MS = 1200;
const MIN_BENT_DEGREES = 40;
const MAX_BENT_DEGREES = 115;
const MIN_REACH_DEGREES = 145;
const MIN_NEAR_REACH_DEGREES = 120;
const MIN_REACH_RATIO = 0.65;
const MIN_NEAR_REACH_RATIO = 0.35;
const MIN_RISE_RATIO = 0.35;
const MIN_SEGMENT_TO_DIAGONAL = 0.008;

const ARMS = { left: [5, 7, 9], right: [6, 8, 10] };
const resolveArm = (value) =>
  value === "R" || value === "right" ? "right" :
  value === "L" || value === "left" ? "left" : null;

function point(frame, index, width, height) {
  if (!Array.isArray(frame?.kp) || frame.kp.length !== 51) return null;
  const x = frame.kp[index * 3];
  const y = frame.kp[index * 3 + 1];
  const score = frame.kp[index * 3 + 2];
  return Number.isFinite(x) && x >= 0 && x <= 1 &&
    Number.isFinite(y) && y >= 0 && y <= 1 &&
    Number.isFinite(score) && score >= MIN_JOINT_SCORE && score <= 1
    ? { x: x * width, y: y * height, score } : null;
}

function observation(frame, index, arm, width, height, minSegment, offsetMs, durationMs) {
  const t = frame?.t;
  if (!Number.isFinite(t) || t < 0) return null;
  const videoMs = t - offsetMs;
  if (!Number.isFinite(videoMs) || videoMs < 0 || videoMs > durationMs) return null;
  const [shoulder, elbow, wrist] = ARMS[arm].map((joint) => point(frame, joint, width, height));
  if (!shoulder || !elbow || !wrist) return null;
  const ux = shoulder.x - elbow.x, uy = shoulder.y - elbow.y;
  const vx = wrist.x - elbow.x, vy = wrist.y - elbow.y;
  const upper = Math.hypot(ux, uy), lower = Math.hypot(vx, vy);
  if (upper < minSegment || lower < minSegment) return null;
  const angle = Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (upper * lower)))) * 180 / Math.PI;
  const length = upper + lower;
  const elevation = shoulder.y - wrist.y;
  return {
    index, t, videoMs, angle, length, elevation,
    reachRatio: elevation / length,
    score: Math.min(shoulder.score, elbow.score, wrist.score),
  };
}

const bent = (p) => p.angle >= MIN_BENT_DEGREES && p.angle <= MAX_BENT_DEGREES;
const lowered = (p) => p.elevation <= 0;
const nearReach = (p) => p.angle >= MIN_NEAR_REACH_DEGREES && p.reachRatio >= MIN_NEAR_REACH_RATIO;
const reach = (p) => p.angle >= MIN_REACH_DEGREES && p.reachRatio >= MIN_REACH_RATIO;

/**
 * Extract fully observed candidates from one uninterrupted run. The start is
 * the first of two bent-elbow samples preceding a clear upward wrist excursion;
 * the reach is an overhead extended-elbow sample, supported by both neighbours;
 * the end is the second of two samples with wrist back at/below shoulder level.
 */
function searchRun(run, arm, proposals) {
  for (let i = 2; i < run.length - 3; ++i) {
    const p = run[i];
    if (!reach(p) || !nearReach(run[i - 1]) || !nearReach(run[i + 1])) continue;

    let start = -1;
    for (let j = i - 2; j >= 1 && p.t - run[j - 1].t <= MAX_PREP_MS; --j) {
      const prep = run[j];
      if (p.t - prep.t < MIN_PHASE_MS || !bent(prep) || !bent(run[j - 1])) continue;
      // Shoulder-relative rise avoids counting a raised arm held still or whole-body translation.
      if (p.elevation - prep.elevation < MIN_RISE_RATIO * Math.max(p.length, prep.length)) continue;
      start = j - 1;
      break;
    }
    if (start < 0) continue;

    let end = -1;
    for (let j = i + 2; j < run.length - 1 && run[j + 1].t - p.t <= MAX_FINISH_MS; ++j) {
      if (run[j].t - p.t < MIN_PHASE_MS || !lowered(run[j]) || !lowered(run[j + 1])) continue;
      end = j + 1;
      break;
    }
    if (end < 0) continue;

    let trackingMinScore = 1;
    for (let j = start; j <= end; ++j) {
      trackingMinScore = Math.min(trackingMinScore, run[j].score);
    }
    proposals.push({
      version: SERVE_SEGMENTATION_VERSION,
      arm,
      startFrameIndex: run[start].index,
      reachFrameIndex: p.index,
      endFrameIndex: run[end].index,
      startTimestampMs: run[start].videoMs,
      reachTimestampMs: p.videoMs,
      endTimestampMs: run[end].videoMs,
      reachElbowDegrees: p.angle,
      confidence: "supported", // heuristic evidence passed; not a probability of a real serve
      trackingMinScore,
      // Internal ranking only; apparent reach depends on view and foreshortening.
      reachRatio: p.reachRatio,
    });
  }
}

function overlap(a, b) {
  return a.startTimestampMs <= b.endTimestampMs && b.startTimestampMs <= a.endTimestampMs;
}

/**
 * Return non-overlapping possible-serve windows in chronological video time.
 * Frame indices reference the original array; timestamps are video-relative
 * milliseconds (pose time minus sync offset). No interpolation, sorting,
 * data mutation, guessed handedness, or bridging low confidence/gaps.
 *
 * @param {Array<{t: number, kp: number[] | null}>} frames sorted saved poses
 * @param {{width:number,height:number,arm:"L"|"R"|"left"|"right",offsetMs?:number,durationMs?:number}} options
 * @returns {Array<{version:number,arm:string,startFrameIndex:number,reachFrameIndex:number,endFrameIndex:number,startTimestampMs:number,reachTimestampMs:number,endTimestampMs:number,reachElbowDegrees:number,confidence:"supported",trackingMinScore:number}>}
 */
export function detectServeCandidates(frames, options = {}) {
  const { width, height, arm: submittedArm, offsetMs = 0, durationMs = Infinity } = options || {};
  const arm = resolveArm(submittedArm);
  if (
    !Array.isArray(frames) || !arm ||
    !Number.isFinite(width) || width <= 0 ||
    !Number.isFinite(height) || height <= 0 ||
    !Number.isFinite(offsetMs) ||
    !(durationMs === Infinity || Number.isFinite(durationMs) && durationMs > 0)
  ) return [];

  const diagonal = Math.hypot(width, height);
  if (!Number.isFinite(diagonal)) return [];
  const proposals = [];
  let run = [];
  let lastTime = -Infinity;
  const flush = () => {
    if (run.length >= 7) searchRun(run, arm, proposals);
    run = [];
  };
  for (let index = 0; index < frames.length; ++index) {
    const frame = frames[index];
    // Broken ordering has an ambiguous timeline; never sort or silently correct it.
    if (Number.isFinite(frame?.t) && frame.t < lastTime) return [];
    if (Number.isFinite(frame?.t)) lastTime = frame.t;
    const p = observation(frame, index, arm, width, height, MIN_SEGMENT_TO_DIAGONAL * diagonal, offsetMs, durationMs);
    if (!p) {
      flush();
      continue;
    }
    const dt = p.t - run[run.length - 1]?.t;
    if (run.length && (dt < MIN_GAP_MS || dt > MAX_GAP_MS)) flush();
    run.push(p);
  }
  flush();

  // A single motion often contains several overhead samples or nearby local
  // peaks. Prefer its strongest observed relative reach, not a global clip
  // apex. Suppress overlapping windows and peaks too close to distinguish.
  proposals.sort((a, b) =>
    b.reachRatio - a.reachRatio ||
    b.reachElbowDegrees - a.reachElbowDegrees ||
    b.trackingMinScore - a.trackingMinScore ||
    a.reachTimestampMs - b.reachTimestampMs
  );
  const chosen = [];
  for (const p of proposals) {
    if (chosen.some((q) => overlap(p, q) || Math.abs(p.reachTimestampMs - q.reachTimestampMs) < MIN_REACH_SEPARATION_MS)) continue;
    chosen.push(p);
  }
  return chosen.sort((a, b) => a.reachTimestampMs - b.reachTimestampMs)
    .map(({ reachRatio, ...candidate }) => candidate);
}
