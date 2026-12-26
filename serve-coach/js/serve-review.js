/*
 * Replay review of candidate serve-like movement.
 * Candidate and evidence modules perform analysis; this module presents only supported observations.
 */
import { detectServeCandidates } from "./serve-segmentation.js";
import { reviewCandidate } from "./evidence-review.js";
import { candidatePhaseMetrics } from "./serve-insights.js";
import { clearPoint } from "./serve-phases.js";
import { SKELETON_EDGES } from "./overlay.js";

const OUTCOMES = {target: ["●", "Target", "Target hit (in)"], in: ["✓", "In", "In, off target"], out: ["×", "Out", "Out or net"], unknown: ["?", "Unknown", "Not marked"], retry: ["↺", "Retry", "Toss retry, not a completed serve"]};
export function candidateOutcomeKey(candidate, frames) {
  const start = frames[candidate.startFrameIndex]?.t, end = frames[candidate.endFrameIndex]?.t, reach = frames[candidate.reachFrameIndex]?.t;
  return [candidate.version, candidate.arm, start, reach, end].join(":");
}
export function summarizeOutcomes(candidates, frames, marks = {}) {
  const counts = {target:0, in:0, out:0, unknown:0, retry:0};
  for (const candidate of candidates) {
    const value = marks[candidateOutcomeKey(candidate, frames)];
    counts[Object.hasOwn(OUTCOMES, value) ? value : "unknown"]++;
  }
  return {...counts, known:counts.target+counts.in+counts.out, landedIn:counts.target+counts.in};
}

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
};

/** Exact same-recording image-plane phase frames, without rotation, scaling, score or inference. */
export function ownPhasePair(frames, candidates, current, reference, phase, options) {
  if (!options?.measuredAlignment || !["side","behind"].includes(options.tripodPosition)
      || !options.fixedViewConfirmed || !["toss","trophy","finish"].includes(phase)
      || !(options.width > 0 && options.height > 0)
      || !candidates[current] || !candidates[reference] || current === reference) return null;
  const getFrame = (index) => {
    const phaseMetric = candidatePhaseMetrics(frames, candidates[index], options,
      (candidates[index-1]?.endFrameIndex ?? -1)+1).find(p => p.key === phase);
    if (!Number.isFinite(phaseMetric?.timestampMs)) return null;
    const frame = frames.find(f => Math.abs(f.t - options.offsetMs - phaseMetric.timestampMs) < 0.001);
    const arm = phase === "toss" ? (options.arm === "right" ? [5,7,9] : [6,8,10]) : (options.arm === "right" ? [6,8,10] : [5,7,9]);
    if (![5,6,11,12,...arm].every(j => clearPoint(frame,j))) return null;
    return {frame, timestampMs: phaseMetric.timestampMs};
  };
  const currentFrame=getFrame(current), referenceFrame=getFrame(reference);
  if (!currentFrame || !referenceFrame) return null;
  return {current:currentFrame,reference:referenceFrame};
}

function paintOwnPair(canvas, pair, options) {
  const ctx=canvas.getContext?.("2d");
  if (!ctx) return false;
  canvas.width=480; canvas.height=Math.max(1,Math.round(480*options.height/options.width));
  ctx.fillStyle="#152032";ctx.fillRect(0,0,canvas.width,canvas.height);
  const draw=(frame,color,dashed) => {
    ctx.strokeStyle=color;ctx.lineWidth=3;ctx.setLineDash(dashed?[8,5]:[]);ctx.beginPath();
    for (const [a,b] of SKELETON_EDGES) {
      if (!clearPoint(frame,a)||!clearPoint(frame,b)) continue;
      ctx.moveTo(frame.kp[a*3]*canvas.width,frame.kp[a*3+1]*canvas.height);
      ctx.lineTo(frame.kp[b*3]*canvas.width,frame.kp[b*3+1]*canvas.height);
    }
    ctx.stroke();ctx.setLineDash([]);
  };
  draw(pair.reference.frame,"#66d9ff",true);draw(pair.current.frame,"#a7f36f",false);
  return true;
}

export function formatReviewTime(ms) {
  if (!Number.isFinite(ms)) return "–";
  const tenths = Math.max(0, Math.round(ms / 100));
  const minutes = Math.floor(tenths / 600);
  const seconds = Math.floor((tenths % 600) / 10);
  return `${minutes}:${String(seconds).padStart(2, "0")}.${tenths % 10}`;
}

export function initServeReview({ before, onJump, onMark }) {
  const section = el("section", "serve-review");
  section.id = "rpServeReview";
  section.setAttribute("aria-labelledby", "serveReviewHeading");
  const heading = el("h2", "sec-h", "Serve review");
  heading.id = "serveReviewHeading";
  const status = el("p", "srv-status");
  status.id = "serveReviewStatus";
  status.setAttribute("role", "status");
  const results = el("p", "srv-outcomes");
  results.setAttribute("aria-live", "polite");
  const saveStatus = el("p", "srv-jump-status");
  saveStatus.setAttribute("role", "status");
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
  section.append(heading, results, status, track, timeline, detail, jumpStatus, saveStatus, limits);
  before.before(section);
  const stylesheet = el("link");
  stylesheet.rel = "stylesheet";
  stylesheet.href = new URL("../serve-review.css?v=1.8.1", import.meta.url).href;
  document.head.append(stylesheet);

  let frames = [], candidates = [], options = {}, generation = 0, candidateButtons = [], trackSegments = [], marks = {}, selected = 0, saveQueue = Promise.resolve(), referenceIndex = -1, selectedPhase = "trophy", fixedViewConfirmed = false;

  function clear() {
    frames = [];
    candidates = [];
    options = {};
    generation++;
    candidateButtons = [];
    trackSegments = [];
    status.textContent = "";
    results.textContent = "";
    saveStatus.textContent = "";
    marks = {}; selected = 0; referenceIndex = -1; selectedPhase = "trophy"; fixedViewConfirmed = false;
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

  function outcomeAt(index) {
    const value = marks[candidateOutcomeKey(candidates[index], frames)];
    return Object.hasOwn(OUTCOMES, value) ? value : "unknown";
  }

  function paintOutcomes() {
    const count = summarizeOutcomes(candidates, frames, marks);
    results.textContent = count.known ? `${count.landedIn}/${count.known} in · player-marked` : "Mark your serve outcomes";
    if (count.unknown) results.textContent += ` · ${count.unknown} unknown`;
    if (count.retry) results.textContent += ` · ${count.retry} retries`;
    candidateButtons.forEach((button, i) => {
      const outcome = outcomeAt(i), [icon, , description] = OUTCOMES[outcome];
      const candidate = candidates[i];
      button.replaceChildren(el("span", `srv-outcome-icon srv-${outcome}`, icon), el("span", "", `Possible serve ${i + 1}`), el("span", "srv-time", `${formatReviewTime(candidate.startTimestampMs)} – ${formatReviewTime(candidate.endTimestampMs)}`));
      button.setAttribute("aria-label", `Possible serve ${i+1}: ${description}, open replay`);
    });
  }

  function addOutcomeControls(index) {
    const row = el("div", "srv-mark-row");
    row.setAttribute("role", "group"); row.setAttribute("aria-label", "Mark this moment");
    for (const [value, [icon, label, description]] of Object.entries(OUTCOMES)) {
      const button = el("button", `srv-mark srv-${value}`, icon + " " + label); button.type = "button";
      button.setAttribute("aria-label", description); button.setAttribute("aria-pressed", String(outcomeAt(index) === value));
      const currentGeneration = generation;
      button.addEventListener("click", () => {
        if (generation !== currentGeneration || !onMark) return;
        const key = candidateOutcomeKey(candidates[index], frames);
        marks = {...marks, [key]: value};
        const snapshot = {...marks}, clipId = options.clipId;
        paintOutcomes(); select(selected);
        saveStatus.textContent = "Saving outcome…";
        saveQueue = saveQueue.catch(() => {}).then(() => onMark(clipId, snapshot, key, value)).then(() => {
          if (generation === currentGeneration) saveStatus.textContent = "Outcome saved on this device.";
        }).catch(() => {
          if (generation === currentGeneration) saveStatus.textContent = "Outcome could not be saved. Mark again to retry.";
        });
      });
      button.disabled = !onMark;
      row.append(button);
    }
    detail.append(row);
  }

  function addOwnComparison(index) {
    const panel = el("details", "srv-own-comparison");
    const currentGeneration = generation;
    const active = () => generation === currentGeneration && selected === index && !section.hidden;
    panel.append(el("summary", "", "X-ray: compare my serves"));
    const candidatesForReference = candidates.map((_,i)=>i).filter(i=>i!==index && ["target","in"].includes(outcomeAt(i)));
    const status = el("p", "srv-muted");
    const pro = el("p", "srv-muted", "Pro reference unavailable until verified.");
    if (!candidatesForReference.length) {
      panel.append(el("p", "srv-muted", "Mark another supported serve Target or In to use it as a reference."),pro);
      detail.append(panel); return;
    }
    if (!candidatesForReference.includes(referenceIndex)) referenceIndex=candidatesForReference[0];
    const pick=el("select","srv-reference-select");
    pick.setAttribute("aria-label","Choose your reference serve");
    candidatesForReference.forEach(i=>{const option=el("option","",`Serve ${i+1} · ${OUTCOMES[outcomeAt(i)][1]}`);option.value=String(i);pick.append(option);});
    pick.value=String(referenceIndex);
    const confirmation=el("label","srv-fixed-view");
    const checkbox=el("input");checkbox.type="checkbox";checkbox.checked=fixedViewConfirmed;
    confirmation.append(checkbox,el("span","","Camera stayed fixed; same court side"));
    const phases=el("div","srv-mark-row");phases.setAttribute("aria-label","Comparison phase");phases.setAttribute("role","group");
    const canvas=el("canvas","srv-own-canvas");canvas.hidden=true;
    canvas.setAttribute("role","img");canvas.setAttribute("aria-label","Current serve solid lime, reference serve dashed cyan. Same-camera 2D skeletons.");
    const legend=el("p","srv-legend","Solid: You · Dashed: Reference");
    const videoActions=el("div","srv-mark-row");
    const current=el("button","srv-mark","You: video"),reference=el("button","srv-mark","Reference: video");current.type=reference.type="button";
    videoActions.append(current,reference);
    let pair=null;
    const phaseBtns=[];
    const refresh=()=>{
      if (!active()) return;
      pair=ownPhasePair(frames,candidates,index,referenceIndex,selectedPhase,{...options,fixedViewConfirmed});
      canvas.hidden=!pair;legend.hidden=!pair;videoActions.hidden=!pair;
      phaseBtns.forEach(([p,b])=>b.setAttribute("aria-pressed",String(p===selectedPhase)));
      if (!pair) { status.textContent="Same recorded view, measured video alignment and clear matching phase evidence needed. Video replay remains available.";return; }
      canvas.hidden=!paintOwnPair(canvas,pair,options);
      status.textContent=canvas.hidden?"Comparison display unavailable.":"Same camera-plane positions · visual only";
    };
    for (const phase of ["toss","trophy","finish"]) {
      const button=el("button","srv-mark",phase[0].toUpperCase()+phase.slice(1));button.type="button";
      button.addEventListener("click",()=>{selectedPhase=phase;refresh();});phaseBtns.push([phase,button]);phases.append(button);
    }
    pick.addEventListener("change",()=>{referenceIndex=Number(pick.value);refresh();});
    checkbox.addEventListener("change",()=>{fixedViewConfirmed=checkbox.checked;refresh();});
    current.addEventListener("click",()=>{if(active()&&pair)onJump(pair.current.timestampMs);});
    reference.addEventListener("click",()=>{if(active()&&pair)onJump(pair.reference.timestampMs);});
    panel.append(pick,confirmation,phases,status,canvas,legend,videoActions,pro);
    detail.append(panel);refresh();
  }

  function select(index) {
    if (!candidates[index]) return;
    selected = index;
    candidateButtons.forEach((button, i) => button.setAttribute("aria-pressed", String(i === index)));
    trackSegments.forEach((segment, i) => segment.classList.toggle("is-selected", i === index));
    const candidate = candidates[index];
    detail.replaceChildren();
    jumpStatus.textContent = "";
    detail.append(el("h3", "srv-subheading", `Possible serve ${index + 1}`));
    addOutcomeControls(index);
    const jumps = el("div", "srv-jumps");
    jumps.setAttribute("role", "group");
    jumps.setAttribute("aria-label", `Possible serve ${index + 1} moments`);
    jumps.append(
      jumpButton("Pattern start", candidate.startTimestampMs),
      jumpButton("Estimated overhead reach", candidate.reachTimestampMs),
      jumpButton("Pattern end", candidate.endTimestampMs),
    );
    detail.append(jumps);
    const phaseJumps = el("div", "srv-phase-row");
    for (const phase of candidatePhaseMetrics(frames, candidate, options, (candidates[index-1]?.endFrameIndex ?? -1) + 1)) {
      phaseJumps.append(jumpButton(phase.label, phase.timestampMs));
    }
    detail.append(phaseJumps);
    addOwnComparison(index);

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
    marks = context.outcomes && typeof context.outcomes === "object" ? {...context.outcomes} : {};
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
        if (currentGeneration === generation && !section.hidden) { select(index); onJump(candidate.reachTimestampMs); }
      });
      candidateButtons.push(button);
      item.append(button);
      timeline.append(item);
    });
    paintOutcomes();
    select(0);
  }

  clear();
  return { clear, render };
}
