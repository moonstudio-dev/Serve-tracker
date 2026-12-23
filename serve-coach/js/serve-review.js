/*
 * Replay review of candidate serve-like movement.
 * Candidate and evidence modules perform analysis; this module presents only supported observations.
 */
import { detectServeCandidates } from "./serve-segmentation.js";
import { reviewCandidate } from "./evidence-review.js";

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
};

export function formatReviewTime(ms) {
  if (!Number.isFinite(ms)) return "–";
  const tenths = Math.max(0, Math.round(ms / 100));
  const minutes = Math.floor(tenths / 600);
  const seconds = Math.floor((tenths % 600) / 10);
  return `${minutes}:${String(seconds).padStart(2, "0")}.${tenths % 10}`;
}

export function initServeReview({ before, onJump }) {
  const section = el("section", "serve-review");
  section.id = "rpServeReview";
  section.setAttribute("aria-labelledby", "serveReviewHeading");
  const heading = el("h2", "sec-h", "Serve review");
  heading.id = "serveReviewHeading";
  const status = el("p", "srv-status");
  status.id = "serveReviewStatus";
  status.setAttribute("role", "status");
  const track = el("div", "srv-track");
  track.setAttribute("aria-hidden", "true");
  const timeline = el("ol", "srv-timeline");
  timeline.setAttribute("aria-label", "Possible serve moments in chronological order");
  const detail = el("div", "srv-detail");
  detail.id = "serveReviewDetail";
  const jumpStatus = el("p", "srv-jump-status");
  jumpStatus.setAttribute("role", "status");
  const limits = el(
    "p",
    "srv-footnote",
    "Experimental review of tracked 2D movement, not verified serves or ball contact. It does not measure skill, accuracy or serve speed.",
  );
  section.append(heading, status, track, timeline, detail, jumpStatus, limits);
  before.before(section);
  const stylesheet = el("link");
  stylesheet.rel = "stylesheet";
  stylesheet.href = new URL("../serve-review.css?v=1.8.1", import.meta.url).href;
  document.head.append(stylesheet);

  let frames = [], candidates = [], options = {}, generation = 0, candidateButtons = [], trackSegments = [];

  function clear() {
    frames = [];
    candidates = [];
    options = {};
    generation++;
    candidateButtons = [];
    trackSegments = [];
    status.textContent = "";
    timeline.replaceChildren();
    track.replaceChildren();
    detail.replaceChildren();
    jumpStatus.textContent = "";
    section.hidden = true;
    track.hidden = true;
    timeline.hidden = true;
  }

  function jumpButton(label, timestampMs, accessiblePrefix = "") {
    const button = el("button", "srv-jump");
    button.type = "button";
    button.append(el("span", "", label), el("span", "srv-time", formatReviewTime(timestampMs)));
    button.disabled = !Number.isFinite(timestampMs);
    button.setAttribute("aria-label", `${accessiblePrefix || label}, jump to ${formatReviewTime(timestampMs)}`);
    const currentGeneration = generation;
    button.addEventListener("click", () => {
      if (currentGeneration !== generation || section.hidden || button.disabled) return;
      onJump(timestampMs);
      jumpStatus.textContent = `Replay paused near ${formatReviewTime(timestampMs)}.`;
    });
    return button;
  }

  function addNotes(review) {
    const messages = [...new Set([...(review.quality?.notes || []), ...(review.limitations || [])].filter(Boolean))];
    if (!messages.length) return;
    const notes = el("details", "srv-notes");
    const summary = el("summary", "", "Tracking limitations");
    const list = el("ul");
    messages.forEach((message) => list.append(el("li", "", message)));
    notes.append(summary, list);
    detail.append(notes);
  }

  function select(index) {
    if (!candidates[index]) return;
    candidateButtons.forEach((button, i) => button.setAttribute("aria-pressed", String(i === index)));
    trackSegments.forEach((segment, i) => segment.classList.toggle("is-selected", i === index));
    const candidate = candidates[index];
    detail.replaceChildren();
    jumpStatus.textContent = "";
    detail.append(el("h3", "srv-subheading", `Possible serve ${index + 1}`));
    const jumps = el("div", "srv-jumps");
    jumps.setAttribute("role", "group");
    jumps.setAttribute("aria-label", `Possible serve ${index + 1} moments`);
    jumps.append(
      jumpButton("Pattern start", candidate.startTimestampMs),
      jumpButton("Estimated overhead reach", candidate.reachTimestampMs),
      jumpButton("Pattern end", candidate.endTimestampMs),
    );
    detail.append(jumps);

    let review;
    try {
      review = reviewCandidate(frames, candidate, options);
    } catch {
      detail.append(el("p", "srv-muted", "Further movement observations are unavailable. You can still replay the candidate moments."));
      return;
    }
    const quality = review?.quality;
    if (Number.isInteger(quality?.trackedFrames) && Number.isInteger(quality?.totalFrames) && quality.totalFrames > 0) {
      detail.append(el("p", "srv-quality", `Serving-arm tracking: ${quality.trackedFrames} of ${quality.totalFrames} sampled frames in this pattern met the visibility checks.`));
    }
    const observations = review?.observations || [];
    if (review?.status === "supported" && observations.length) {
      const observationsHeading = el("h3", "srv-subheading", "What the tracking shows");
      const list = el("ul", "srv-observations");
      observations.forEach((observation) => {
        const item = el("li");
        item.append(el("h4", "", observation.label), el("p", "", observation.detail));
        if (Number.isFinite(observation.timestampMs))
          item.append(jumpButton("View observation", observation.timestampMs, `View ${observation.label}`));
        list.append(item);
      });
      detail.append(observationsHeading, list);
      if (review.practiceCue?.label && review.practiceCue?.detail) {
        const cue = el("div", "srv-cue");
        cue.append(el("h4", "", review.practiceCue.label), el("p", "", review.practiceCue.detail));
        detail.append(cue);
      }
    } else {
      detail.append(el("p", "srv-muted", "Not enough continuous tracking for further movement observations. This is not a judgement of your technique."));
    }
    if (review) addNotes(review);
  }

  function render(samples, context = {}) {
    clear();
    section.hidden = false;
    frames = Array.isArray(samples) ? samples : [];
    options = context;
    if (!frames.length) {
      status.textContent = "Movement data is unavailable for this video. You can still review it manually.";
      return;
    }
    if (context.strokeType && context.strokeType !== "serve") {
      status.textContent = "This review is only available for videos recorded as serves.";
      return;
    }
    if (!context.arm) {
      status.textContent = "No serving hand was saved with this recording or session, so possible serve patterns cannot be identified reliably.";
      return;
    }
    if (!(context.width > 0 && context.height > 0 && context.durationMs > 0)) {
      status.textContent = "Video timing or dimensions are unavailable. Serve review needs both.";
      return;
    }
    try {
      candidates = detectServeCandidates(frames, options);
    } catch {
      status.textContent = "Serve review is unavailable for this video. You can still watch it manually.";
      return;
    }
    if (!candidates.length) {
      status.textContent = "No supported serve-like movement pattern was found. The serving arm may have been obscured, tracking interrupted, or the motion may not match the experimental detector. This does not mean you did not serve.";
      return;
    }
    const patternCount = candidates.length;
    const side = context.arm === "left" || context.arm === "L" ? "left" : "right";
    status.textContent = `${patternCount} possible serve-like ${patternCount === 1 ? "pattern" : "patterns"} to review, using the saved ${side}-hand selection. Times are estimated${context.measuredAlignment ? "." : " using standard video alignment."}`;
    track.hidden = false;
    timeline.hidden = false;
    candidates.forEach((candidate, index) => {
      const segment = el("span", "srv-segment");
      const start = Math.max(0, Math.min(100, (candidate.startTimestampMs / context.durationMs) * 100));
      const end = Math.max(start, Math.min(100, (candidate.endTimestampMs / context.durationMs) * 100));
      segment.style.left = `${start}%`;
      segment.style.width = `${end - start}%`;
      trackSegments.push(segment);
      track.append(segment);

      const item = el("li");
      const button = el("button", "srv-candidate");
      button.type = "button";
      button.setAttribute("aria-controls", detail.id);
      button.setAttribute("aria-pressed", "false");
      button.append(
        el("span", "", `Possible serve ${index + 1}`),
        el("span", "srv-time", `${formatReviewTime(candidate.startTimestampMs)} – ${formatReviewTime(candidate.endTimestampMs)}`),
      );
      const currentGeneration = generation;
      button.addEventListener("click", () => {
        if (currentGeneration === generation && !section.hidden) select(index);
      });
      candidateButtons.push(button);
      item.append(button);
      timeline.append(item);
    });
    select(0);
  }

  clear();
  return { clear, render };
}
