/* Replay summary of existing candidate/profile evidence; no new inference or score. */
import { detectServeCandidates } from "./serve-segmentation.js";
import { reviewCandidate } from "./evidence-review.js";
import { describePersonalStyle, compareProfiles, matchingStyleSetup, styleSetup } from "./personal-style.js";
import { styleOptions } from "./pro-comparison.js";
import { detectServePhases, comparePhase, clearPoint } from "./serve-phases.js";
import { jointAngle } from "./movement-analysis.js";

const elt = (tag, text, cls) => {
  const n = document.createElement(tag);
  if (text != null) n.textContent = text;
  if (cls) n.className = cls;
  return n;
};
const seconds = ms => Number.isFinite(ms) ? (ms / 1000).toFixed(2) + " s" : "—";
const signedSeconds = ms => (ms < 0 ? "−" : "+") + seconds(Math.abs(ms));

const PHASES = [["toss", "Toss"], ["trophy", "Trophy"], ["finish", "Finish"]];

export function candidatePhaseMetrics(frames, candidate, options, lowerLimit = 0) {
  const empty = () => PHASES.map(([key, label]) => ({ key, label, timestampMs: null, elbow: null, wrist: null, knee: null }));
  if (!candidate || !Array.isArray(frames) || !Number.isInteger(candidate.startFrameIndex)
    || !Number.isInteger(candidate.endFrameIndex) || !Number.isInteger(candidate.reachFrameIndex)
    || candidate.confidence !== "supported") return empty();
  // Toss may precede the detector's bent-arm start. Include only contiguous earlier
  // samples within this candidate's preceding space; never borrow a prior serve.
  let start = candidate.startFrameIndex;
  while (start > Math.max(0, lowerLimit)) {
    const next = frames[start], previous = frames[start - 1];
    if (!next || !previous || !Number.isFinite(next.t) || !Number.isFinite(previous.t)
      || next.t - previous.t <= 0 || next.t - previous.t > 180
      || frames[candidate.reachFrameIndex].t - previous.t > 1500) break;
    start--;
  }
  const segment = frames.slice(start, candidate.endFrameIndex + 1);
  const clip = { dominantHand: options.arm, strokeType: "serve", video: {
    width: options.width, height: options.height, durationMs: options.durationMs } };
  let moments;
  try { moments = detectServePhases(segment, clip, options.offsetMs, {
    contactFrameIndex: candidate.reachFrameIndex - start,
  }); } catch { return empty(); }
  return PHASES.map(([key, label]) => {
    const moment = moments[key];
    const unavailable = { key, label, timestampMs: null, elbow: null, wrist: null, knee: null };
    if (!moment || !Number.isFinite(moment.videoTimestampMs)) return unavailable;
    const frame = segment[moment.frameIndex];
    const observed = comparePhase(frame, clip, key);
    if (!observed.elbow && !observed.wrist) return unavailable;
    const leg = options.arm === "left" ? [11, 13, 15] : [12, 14, 16];
    const knee = key === "trophy" && options.tripodPosition === "side"
      && leg.every(i => clearPoint(frame, i)) ? jointAngle(frame.kp, leg, options.width, options.height) : null;
    return { key, label, timestampMs: moment.videoTimestampMs,
      elbow: observed.elbow?.observedDegrees ?? null, wrist: observed.wrist?.observed ?? null, knee };
  });
}

export function summarizeServeInsights(frames, options, strokeType = "serve") {
  const insufficient = reason => ({ status: "insufficient", reason, profile: null, observation: null, phases: candidatePhaseMetrics([], null, {}) });
  if (strokeType !== "serve") return insufficient("Serve insights are available for serve recordings only.");
  if (!Array.isArray(frames) || !frames.length) return insufficient("No movement tracking was saved. You can still replay and compare the video visually.");
  if (!options?.arm || !Number.isFinite(options.offsetMs) || !(options.durationMs > 0))
    return insufficient("Saved handedness or video timing is missing. Review the video manually.");
  let candidates, profile;
  try {
    candidates = detectServeCandidates(frames, options);
    profile = describePersonalStyle(frames, candidates, options);
  } catch { return insufficient("Movement analysis is unavailable. Your recording is still available."); }
  let observation = null, reviewedCandidate = candidates[0];
  for (const candidate of candidates) {
    let review;
    try { review = reviewCandidate(frames, candidate, options); } catch { continue; }
    if (review?.status !== "supported") continue;
    const item = (review.observations || []).find(x => Number.isFinite(x.timestampMs)
      && x.timestampMs >= 0 && x.timestampMs <= options.durationMs);
    if (!item) continue;
    observation = { ...item, source: candidate, quality: review.quality };
    reviewedCandidate = candidate;
    break;
  }
  if (profile?.status !== "supported" && !observation)
    return insufficient("No supported serve-like movement window was found. That does not mean you did not serve.");
  const share = profile?.metrics?.preReachShare?.median;
  const repeatableSample = Boolean(profile?.setup && profile.describedCount >= 3 && Number.isFinite(share));
  return {
    status: "supported", profile, observation,
    phases: candidatePhaseMetrics(frames, reviewedCandidate, options, (candidates[candidates.indexOf(reviewedCandidate)-1]?.endFrameIndex ?? -1) + 1),
    persona: repeatableSample
      ? (share > 0.55 ? "Preparation-paced" : share < 0.45 ? "Finish-paced" : "Balanced timing")
      : null,
  };
}

/** Never compare future recordings, uploads, deleted entries, incomplete or unmatched setups. */
export function eligibleEarlierClips(sessions, current, options, limit = 6) {
  if (!current?.id || !current.createdAt || !Array.isArray(sessions)) return [];
  const setup = styleSetup(options);
  if (!setup) return [];
  return sessions.flatMap(session => (session.clips || []).map(clip => ({ clip, session })))
    .filter(({ clip, session }) => clip && clip.id !== current.id && !clip.deletedAt
      && !clip.restoredWithoutVideo && !["recording", "interrupted-empty"].includes(clip.status)
      && clip.createdAt && String(clip.createdAt) < String(current.createdAt)
      && (clip.strokeType || session.strokeType || "serve") === "serve"
      && clip.video?.durationMs > 0 && clip.sync?.method === "measured"
      && Number.isFinite(clip.sync.offsetMs)
      && matchingStyleSetup(setup, styleSetup(styleOptions(clip, session, clip.sync.offsetMs))))
    .sort((a,b) => String(b.clip.createdAt).localeCompare(String(a.clip.createdAt)))
    .slice(0, limit);
}

/** Measured alignment and matching setup gates preserve the existing comparison policy. */
export function earlierTimingDifference(prior, current) {
  const result = compareProfiles(prior, current);
  return result.status === "supported"
    ? result.metrics.find(x => x.kind === "preReachMs") || null
    : null;
}

export function renderServeInsights(host, snapshot, { onJump, measuredAlignment }) {
  host.replaceChildren();
  host.append(elt("h3", "Toss · Trophy · Finish", "sub-h"));
  host.append(elt("p", "Estimated moments from one possible serve window. Data describes visible 2D positions, not a technique grade.", "kicker"));
  for (const phase of snapshot.phases || candidatePhaseMetrics([], null, {})) {
    const card = elt("div", null, "style-observation");
    card.append(elt("strong", phase.label));
    if (!Number.isFinite(phase.timestampMs)) {
      card.append(elt("p", "Not enough clear tracking for this phase.", "kicker"));
    } else {
      const arm = phase.key === "toss" ? "Non-serving" : "Serving";
      if (Number.isFinite(phase.elbow)) card.append(elt("p", arm + " elbow · " + Math.round(phase.elbow) + "°"));
      if (phase.wrist) card.append(elt("p", arm + " wrist · " + phase.wrist + " shoulder"));
      if (Number.isFinite(phase.knee)) card.append(elt("p", "Serving-side knee · " + Math.round(phase.knee) + "° (side view)"));
      const view = elt("button", "View " + phase.label + " · " + seconds(phase.timestampMs), "btn btn-quiet");
      view.type = "button"; view.addEventListener("click", () => onJump(phase.timestampMs)); card.append(view);
      if (!measuredAlignment) card.append(elt("p", "Standard alignment: approximate frame.", "kicker"));
    }
    host.append(card);
  }
  if (snapshot.status !== "supported") {
    host.append(elt("p", snapshot.reason, "kicker"));
    return;
  }
  const profile = snapshot.profile;
  if (profile?.status === "supported") {
    const count = profile.describedCount;
    const label = snapshot.persona ? "Your movement profile: " + snapshot.persona : "Movement timing";
    host.append(elt("h3", label, "sub-h"));
    host.append(elt("p", `${count} eligible possible serve-like ${count === 1 ? "window" : "windows"} · camera-view estimate, not a skill rating.`, "kicker"));
    const grid = elt("div", null, "style-stat-grid");
    for (const [title, key] of [["Before overhead reach", "preReachMs"], ["After overhead reach", "postReachMs"]]) {
      const stat = elt("div", null, "style-stat");
      stat.append(elt("span", title, "kicker"), elt("strong", seconds(profile.metrics[key]?.median)));
      grid.append(stat);
    }
    host.append(grid);
    if (!snapshot.persona)
      host.append(elt("p", "Record at least three eligible movements with the same saved setup for a descriptive profile.", "kicker"));
    else
      host.append(elt("p", "This nickname describes the timing of these recorded movements only; it is not a professional-player match.", "kicker"));
    const knee = profile.observations.find(o => o.kind === "knee");
    if (knee) host.append(elt("p", knee.detail, "kicker"));
  }
  const observation = snapshot.observation;
  if (observation) {
    const evidence = elt("div", null, "style-observation");
    evidence.append(elt("strong", "Practice topic · look at this moment"), elt("p", observation.detail));
    const button = elt("button", "View tracked moment · " + seconds(observation.timestampMs), "btn btn-quiet");
    button.type = "button";
    button.addEventListener("click", () => onJump(observation.timestampMs));
    evidence.append(button);
    if (!measuredAlignment) evidence.append(elt("p", "Standard video alignment: this timestamp is approximate.", "kicker"));
    host.append(evidence);
  }
  host.append(elt("p", "Experimental 2D movement only. No ball contact, speed, serve accuracy or professional similarity can be confirmed.", "kicker"));
}

export function renderEarlierTiming(host, match) {
  host.replaceChildren();
  if (!match) {
    host.append(elt("p", "No earlier recording with measured alignment and comparable tracking was found. Use the same tripod position and court side for your next recording.", "kicker"));
    return;
  }
  const { clip, metric } = match;
  host.append(elt("h3", "Compared with your earlier recording", "sub-h"));
  host.append(elt("p", `${new Date(clip.createdAt).toLocaleString()} · Clip ${clip.seq}`, "kicker"));
  host.append(elt("p", `Median start-to-reach: ${seconds(metric.a)} earlier · ${seconds(metric.b)} now (${signedSeconds(metric.delta)}). Sample: ${metric.countA} and ${metric.countB} possible movement windows.`));
  host.append(elt("p", "Both recordings have matching saved setup labels and measured alignment. The difference is descriptive, not an improvement score; camera distance and angle can still vary.", "kicker"));
}
