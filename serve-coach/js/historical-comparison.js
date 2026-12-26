/*
 * Side-by-side personal recording review. Video playback and manual alignment
 * work without pose data. Automatic phase anchors and numeric comparisons
 * deliberately abstain where recorded evidence is missing.
 */
import * as store from "./store.js";
import { resolveServingArm } from "./contact-analysis.js";
import { detectServePhases, nearestPhasePose } from "./serve-phases.js";
import { detectServeCandidates } from "./serve-segmentation.js";
import { styleSetup, matchingStyleSetup, describePersonalStyle, compareProfiles } from "./personal-style.js";
import { SkeletonOverlay } from "./overlay.js";
import { waitForVideoMetadata } from "./upload-media.js";
import { tripodName, sideName, orientationName } from "./labels.js";

const time = (s) => Number.isFinite(s) ? `${Math.max(0, s).toFixed(2)} s` : "—";
const playable = (clip) => clip && !clip.deletedAt && !clip.restoredWithoutVideo &&
  !["recording", "interrupted-empty"].includes(clip.status) &&
  clip.video?.durationMs > 0;

function recordedOptions(clip, session) {
  const arm = resolveServingArm(clip, session, null);
  if ((clip.strokeType || session?.strokeType || "serve") !== "serve") return null;
  return {
    arm,
    recordedHand: Boolean(arm),
    tripodPosition: clip.tripodPosition,
    side: clip.side,
    cameraFacing: clip.camera?.facing,
    orientation: clip.video?.orientation,
    width: clip.video?.width,
    height: clip.video?.height,
    source: clip.source,
  };
}

export function comparisonSetup(clip, session) {
  const options = recordedOptions(clip, session);
  return options ? styleSetup(options) : null;
}

// Same setup is a necessary, not sufficient, proxy for comparable perspective.
// Distance/zoom are not recorded, so avoid image-speed deltas altogether.
export function comparisonDifference(a, b) {
  if (!a?.ready || !b?.ready) return { reason: "Open two playable recordings for a comparison." };
  if (!matchingStyleSetup(a.setup, b.setup)) {
    return { reason: "Numeric differences need a matching saved serving hand, camera position, camera direction, court side and image orientation. You can still compare the videos visually." };
  }
  if (!a.aligned || !b.aligned) {
    return { reason: "Numeric differences need measured pose/video alignment in both clips. Open each in Replay to align tracking, or compare visually." };
  }
  const candidates = [a.candidate, b.candidate];
  if (candidates.some(c => !c || c.confidence !== "supported" ||
    !(c.trackingMinScore >= 0.65) || !Number.isFinite(c.reachElbowDegrees))) {
    return { reason: "Choose a possible serve pattern with continuous visible arm tracking in both clips. No supported measurement is available for this pair." };
  }
  const [first, second] = candidates.map(c => c.reachElbowDegrees);
  return { first, second, difference: second - first };
}

export function comparisonTiming(a, b) {
  if (!a?.ready || !b?.ready || !a.aligned || !b.aligned ||
    !matchingStyleSetup(a.setup, b.setup)) return null;
  const profiles = [a, b].map(side => describePersonalStyle(side.frames,
    side.candidate ? [side.candidate] : [], side.styleOptions));
  const result = compareProfiles(...profiles);
  return result.status === "supported" ? result.metrics.filter(metric =>
    metric.kind === "preReachMs" || metric.kind === "postReachMs") : null;
}

export function comparisonEntries(sessions) {
  return sessions.flatMap(session => (session.clips || []).filter(playable)
    .map(clip => ({ clip, session, setup: comparisonSetup(clip, session) })))
    .sort((a, b) => String(b.clip.createdAt).localeCompare(String(a.clip.createdAt)));
}

export function pickComparison(entries, preferred = []) {
  const a = entries.find(item => item.clip.id === preferred[0]) || entries[0];
  if (!a) return ["", ""];
  const others = entries.filter(item => item.clip.id !== a.clip.id);
  const b = others.find(item => item.clip.id === preferred[1])
    || others.find(item => matchingStyleSetup(a.setup, item.setup))
    || others[0];
  return [a.clip.id, b?.clip.id || ""];
}

export function candidateMoments(frames, clip, candidate, arm, offset) {
  if (!candidate) return null;
  const start = candidate.startFrameIndex;
  // The phase estimator receives the exact candidate's reach frame, not a
  // clip-wide maximum that might belong to a different possible serve.
  const segment = frames.slice(start, candidate.endFrameIndex + 1);
  const phases = detectServePhases(segment,
    { ...clip, servingArm: arm, dominantHand: arm }, offset,
    { contactFrameIndex: candidate.reachFrameIndex - start });
  return {
    prep: candidate.startTimestampMs / 1000,
    trophy: phases.trophy?.videoTimestampMs / 1000,
    reach: candidate.reachTimestampMs / 1000,
    finish: candidate.endTimestampMs / 1000,
  };
}

export function initHistoricalComparison(host, { openClip } = {}) {
  const panel = document.createElement("section");
  panel.id = "historicalComparison";
  panel.className = "block historical";
  panel.setAttribute("aria-labelledby", "historicalHeading");
  panel.innerHTML = `<h2 class="sec-h" id="historicalHeading" tabindex="-1">Compare your serves</h2>
    <p class="historical-intro">Choose two saved recordings and watch your own movement side by side.</p>
    <p role="status" data-status></p>
    <a class="btn btn-court" data-record href="#practice">Record a serve</a>
    <div data-pair-tools hidden>
      <div class="historical-pair">${["A", "B"].map(label => `
        <section aria-labelledby="historicalClip${label}">
          <h3 id="historicalClip${label}">Clip ${label}</h3>
          <label class="historical-label">Recording ${label}<select class="input" data-clip></select></label>
          <p class="historical-meta" data-meta></p>
          <div class="historical-player"><video playsinline muted preload="metadata" aria-label="Clip ${label} video"></video><canvas aria-hidden="true"></canvas></div>
          <div class="historical-controls" data-solo hidden>
            <button class="btn btn-quiet" type="button" data-solo-play>Play ${label}</button>
            <input type="range" min="0" max="0" step="0.01" aria-label="Scrub clip ${label}">
            <output data-solo-time>0.00 s</output>
            <label class="historical-label">Speed <select class="input" data-solo-rate><option value="1">1×</option><option value="0.5">0.5×</option><option value="0.25">0.25×</option></select></label>
          </div>
          <label class="historical-label" data-pattern-label hidden>Possible serve pattern <select class="input" data-pattern></select></label>
          <button type="button" class="btn btn-quiet" data-open>Open ${label} in Replay</button>
          <p class="historical-meta" data-issue role="status"></p>
        </section>`).join("")}</div>
      <button class="btn btn-quiet" type="button" data-stack aria-pressed="false">Larger, stacked videos</button>
      <div class="historical-sync">
        <label class="historical-label">Playback alignment
          <select class="input" data-mode>
            <option value="independent">Independent</option>
            <option value="start">Sync from video start</option>
            <option value="manual">Align current frames (manual)</option>
            <option value="prep">Align estimated pattern start</option>
            <option value="trophy">Align estimated trophy position</option>
            <option value="reach">Align estimated overhead reach</option>
            <option value="finish">Align estimated pattern end</option>
          </select>
        </label>
        <p class="historical-meta" data-sync-status role="status"></p>
        <div class="historical-controls" data-joint hidden>
          <button class="btn btn-court" type="button" data-play>Play both</button>
          <label class="historical-label">Position relative to alignment
            <input type="range" min="0" max="0" step="0.01" aria-label="Scrub both clips">
          </label>
          <output data-joint-time>0.00 s</output>
          <button class="btn btn-quiet" type="button" data-anchor>Return to alignment</button>
          <label class="historical-label">Speed <select class="input" data-rate><option value="1">1×</option><option value="0.5">0.5×</option><option value="0.25">0.25×</option></select></label>
        </div>
        <button class="btn btn-quiet" type="button" data-skeleton aria-pressed="false">Show tracked skeletons</button>
      </div>
      <div data-metrics class="historical-metrics"></div>
      <p class="historical-meta">Film from the same position and distance. Estimated phase times may be wrong; image-plane angles are not measurements of 3D technique, skill or ball contact.</p>
    </div>`;
  host.before(panel);
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = new URL("../historical-comparison.css?v=1.8.1", import.meta.url).href;
  document.head.append(link);
  const q = (s) => panel.querySelector(s);
  const pair = q(".historical-pair"), tools = q("[data-pair-tools]"), status = q("[data-status]"),
    syncStatus = q("[data-sync-status]"), mode = q("[data-mode]"), play = q("[data-play]"),
    controls = q("[data-joint]"), seek = controls.querySelector("input"), rate = q("[data-rate]"),
    stack = q("[data-stack]"), skel = q("[data-skeleton]");
  const sides = [...pair.querySelectorAll("section")].map((el, i) => {
    const video = el.querySelector("video"), solo = el.querySelector("[data-solo]");
    return {
      label: "AB"[i], video, solo,
      soloPlay: solo.querySelector("button"), soloSeek: solo.querySelector("input"),
      soloRate: solo.querySelector("select"), soloTime: solo.querySelector("output"),
      overlay: new SkeletonOverlay(el.querySelector("canvas"), video),
      select: el.querySelector("[data-clip]"), pattern: el.querySelector("[data-pattern]"),
      patternLabel: el.querySelector("[data-pattern-label]"), meta: el.querySelector("[data-meta]"),
      open: el.querySelector("[data-open]"), issue: el.querySelector("[data-issue]"),
    };
  });
  let generation = 0, playback = 0, anchors = null, start = 0, end = 0,
    playing = false, entries = [], controller, preferred = [], focusPending = false;
  function stop() {
    playback++;
    playing = false;
    play.textContent = "Play both";
    for (const { video } of sides) video.pause();
  }
  function clear() {
    generation++;
    controller?.abort();
    stop();
    anchors = null;
    controls.hidden = true;
    syncStatus.textContent = "";
    tools.hidden = true;
    status.textContent = "";
    for (const side of sides) {
      if (side.url) {
        side.video.removeAttribute("src");
        side.video.load();
        URL.revokeObjectURL(side.url);
      }
      Object.assign(side, { url: null, ready: false, frames: [], candidates: [], candidate: null,
        setup: null, styleOptions: null, aligned: false, moments: null, clip: null, offset: null, duration: 0 });
      side.overlay.clear();
      side.solo.hidden = true;
      side.patternLabel.hidden = true;
      side.pattern.replaceChildren();
      side.issue.textContent = "";
      side.meta.textContent = "";
      side.open.disabled = true;
    }
    q("[data-metrics]").replaceChildren();
  }
  function draw(side, mediaTime = side.video.currentTime) {
    const { video } = side;
    if (!side.ready) return;
    const frame = side.aligned && skel.getAttribute("aria-pressed") === "true"
      ? nearestPhasePose(side.frames, mediaTime * 1000, side.offset) : null;
    const points = frame?.kp ? Array.from({ length: 17 }, (_, i) => ({
      x: frame.kp[i * 3] * video.videoWidth,
      y: frame.kp[i * 3 + 1] * video.videoHeight,
      score: frame.kp[i * 3 + 2],
    })) : null;
    side.overlay.draw(points, 0.6);
    side.soloSeek.value = video.currentTime;
    side.soloTime.textContent = time(video.currentTime);
  }
  function updateSeek(t) {
    seek.value = t;
    q("[data-joint-time]").textContent = `${t.toFixed(2)} s`;
  }
  function setTime(t) {
    if (!anchors || !Number.isFinite(t)) return;
    t = Math.max(start, Math.min(end, t));
    for (const [i, side] of sides.entries())
      side.video.currentTime = Math.max(0, Math.min(side.duration, anchors[i] + t));
    updateSeek(t);
  }
  function sync() {
    stop();
    anchors = null;
    controls.hidden = true;
    syncStatus.textContent = "";
    for (const side of sides) {
      side.solo.hidden = !side.ready;
      if (side.ready) side.video.playbackRate = Number(side.soloRate.value);
    }
    if (mode.value === "independent") {
      syncStatus.textContent = "Scrub either clip to the moment you want, then choose manual alignment to watch them together.";
      return;
    }
    if (sides.some(side => !side.ready)) {
      syncStatus.textContent = "Synchronized playback requires two playable videos.";
      return;
    }
    const requested = mode.value;
    const points = sides.map(side => requested === "start" ? 0 : requested === "manual"
      ? side.video.currentTime : side.moments?.[requested]);
    if (points.some((p, i) => !Number.isFinite(p) || p < 0 || p >= sides[i].duration)) {
      syncStatus.textContent = "This phase needs measured alignment and a supported moment in both selected patterns. Use Sync from video start, or choose Independent and position both clips manually.";
      mode.value = "independent";
      return;
    }
    anchors = points;
    start = -Math.min(...anchors);
    end = Math.min(...sides.map((side, i) => side.duration - anchors[i]));
    seek.min = start;
    seek.max = end;
    controls.hidden = false;
    sides.forEach(side => { side.solo.hidden = true; side.video.playbackRate = Number(rate.value); });
    setTime(0);
    syncStatus.textContent = requested === "manual" ? "Aligned at the frames you selected."
      : requested === "start" ? "Aligned at the beginning of both videos."
      : "Aligned at experimental pose-based moments, not verified tennis phases.";
  }
  function showMetrics() {
    const target = q("[data-metrics]");
    target.replaceChildren();
    const h = document.createElement("h3");
    h.textContent = "Personal comparison";
    target.append(h);
    const result = comparisonDifference(...sides);
    const p = document.createElement("p");
    p.className = "historical-meta";
    if (result.reason) {
      p.textContent = result.reason;
      target.append(p);
      return;
    }
    p.textContent = "Estimated projected elbow angle at the selected overhead reach. Similar saved setup does not confirm identical distance, zoom or camera angle.";
    target.append(p);
    const table = document.createElement("table");
    table.innerHTML = '<thead><tr><th scope="col">Clip A</th><th scope="col">Clip B</th><th scope="col">B − A</th></tr></thead>';
    const row = table.createTBody().insertRow();
    // Round the individual displayed values, then subtract those same values.
    const a = Math.round(result.first), b = Math.round(result.second), difference = b - a;
    row.insertCell().textContent = `~${a}°`;
    row.insertCell().textContent = `~${b}°`;
    row.insertCell().textContent = `${difference > 0 ? "+" : ""}${difference}°`;
    target.append(table);
    const timing = comparisonTiming(...sides);
    if (timing?.length) {
      const timingHeading = document.createElement("h4");
      timingHeading.textContent = "Estimated pattern timing";
      const timingNote = document.createElement("p");
      timingNote.className = "historical-meta";
      timingNote.textContent = "Each value describes the selected possible-serve window, not measured total serve duration. Sample counts below are detected movement windows.";
      const timingTable = document.createElement("table");
      timingTable.className = "historical-timing";
      timingTable.innerHTML = '<thead><tr><th scope="col">Interval</th><th scope="col">Clip A</th><th scope="col">Clip B</th><th scope="col">B − A</th></tr></thead>';
      const body = timingTable.createTBody();
      const seconds = ms => (Math.round(ms / 10) / 100).toFixed(2) + " s";
      timing.forEach(metric => {
        const row = body.insertRow();
        const header = document.createElement("th");
        header.scope = "row";
        header.textContent = metric.kind === "preReachMs" ? "Start → reach" : "Reach → end";
        row.append(header);
        row.insertCell().textContent = `${seconds(metric.a)} (n=${metric.countA})`;
        row.insertCell().textContent = `${seconds(metric.b)} (n=${metric.countB})`;
        row.insertCell().textContent = `${metric.delta > 0 ? "+" : ""}${seconds(metric.delta)}`;
      });
      target.append(timingHeading, timingNote, timingTable);
    }
  }
  function selectPattern(side, index) {
    side.candidate = side.candidates[index] || null;
    side.moments = side.candidate ? candidateMoments(side.frames, side.clip, side.candidate,
      side.arm, side.offset) : null;
  }
  function restrictDuplicate() {
    sides.forEach((side, i) => [...side.select.options].forEach(option => {
      option.disabled = option.value === sides[1 - i].select.value;
    }));
  }
  async function load() {
    clear();
    const current = generation;
    const { signal } = (controller = new AbortController());
    const ids = sides.map(side => side.select.value);
    preferred = ids;
    restrictDuplicate();
    const selected = ids.map(id => entries.find(item => item.clip.id === id));
    if (!selected.every(Boolean) || ids[0] === ids[1]) {
      status.textContent = "Choose two different saved recordings.";
      return;
    }
    tools.hidden = false;
    status.textContent = "Opening saved videos…";
    await Promise.all(sides.map(async (side, i) => {
      const { clip, session, setup } = selected[i];
      side.clip = clip;
      side.setup = setup;
      const view = clip.camera?.facing === "user" ? "Front camera" : clip.camera?.facing === "environment" ? "Rear camera" : "Camera unknown";
      const savedHand = resolveServingArm(clip, session, null);
      side.meta.textContent = `${sideName(clip.side)} · Tripod ${tripodName(clip.tripodPosition)} · ${view} · ${orientationName(clip.video?.orientation)} · ${savedHand ? savedHand + " hand" : "Hand unknown"}`;
      side.open.disabled = !openClip;
      try {
        const [frames, media] = await Promise.all([
          store.getClipPoses(clip.id).catch(() => []),
          store.getClipVideo(clip, { playback: true }),
        ]);
        if (current !== generation) return;
        if (!media.blob.size) throw new Error("empty video");
        side.url = URL.createObjectURL(media.blob);
        side.video.src = side.url;
        side.video.load();
        await waitForVideoMetadata(side.video, { signal });
        if (current !== generation) return;
        side.duration = Number.isFinite(side.video.duration) && side.video.duration > 0
          ? side.video.duration : clip.video.durationMs / 1000;
        if (!(side.duration > 0)) throw new Error("missing duration");
        side.ready = true;
        side.soloSeek.max = side.duration;
        side.frames = frames;
        side.arm = resolveServingArm(clip, session, null);
        side.offset = clip.sync?.offsetMs;
        const loadedClip = { ...clip, video: { ...clip.video, width: side.video.videoWidth,
          height: side.video.videoHeight, durationMs: side.duration * 1000 } };
        side.clip = loadedClip;
        const loadedSetup = comparisonSetup(loadedClip, session);
        side.setup = matchingStyleSetup(setup, loadedSetup) ? loadedSetup : null;
        side.styleOptions = { ...recordedOptions(loadedClip, session), offsetMs: side.offset,
          durationMs: side.duration * 1000 };
        side.aligned = clip.sync?.method === "measured" && Number.isFinite(side.offset);
        side.candidates = side.aligned && (clip.strokeType || session?.strokeType || "serve") === "serve"
          ? detectServeCandidates(frames, { arm: side.arm, width: side.video.videoWidth,
              height: side.video.videoHeight, offsetMs: side.offset, durationMs: side.duration * 1000 })
          : [];
        side.pattern.replaceChildren(...side.candidates.map((c, n) =>
          new Option(`Pattern ${n + 1} · ${time(c.reachTimestampMs / 1000)} reach`, String(n))));
        side.patternLabel.hidden = !side.candidates.length;
        selectPattern(side, 0);
        side.issue.textContent = !frames.length ? "No movement tracking; visual playback still works."
          : !side.aligned ? "Open in Replay to attempt skeleton alignment. Visual playback still works."
          : !side.candidates.length ? "No supported serve-like pattern found. Visual playback still works." : "";
        draw(side);
      } catch {
        if (current !== generation) return;
        side.ready = false;
        side.issue.textContent = "Couldn’t open this video. Try another saved recording.";
      }
    }));
    if (current !== generation) return;
    status.textContent = sides.every(side => side.ready) ? "" : "One or more recordings could not be opened.";
    // Default to the most widely available synchronized mode on each new pair.
    mode.value = sides.every(side => side.ready) ? "start" : "independent";
    sync();
    showMetrics();
  }
  for (const side of sides) {
    const { video } = side;
    side.select.addEventListener("change", load);
    side.pattern.addEventListener("change", () => { selectPattern(side, Number(side.pattern.value)); sync(); showMetrics(); });
    side.open.addEventListener("click", () => { if (side.clip) openClip?.(side.clip.id); });
    video.addEventListener("error", () => {
      if (!side.url || !side.ready || !video.error) return;
      side.ready = false;
      side.issue.textContent = "This video could not be played.";
      sync();
      showMetrics();
    });
    for (const event of ["loadeddata", "seeked", "timeupdate"]) video.addEventListener(event, () => draw(side));
    let drawGeneration = 0;
    video.addEventListener("play", () => {
      side.soloPlay.textContent = `Pause ${side.label}`;
      const current = ++drawGeneration;
      const schedule = video.requestVideoFrameCallback
        ? frame => video.requestVideoFrameCallback(frame) : frame => requestAnimationFrame(frame);
      const frame = (_now, metadata) => {
        if (current !== drawGeneration || !side.ready || video.paused || video.ended) return;
        draw(side, metadata?.mediaTime);
        schedule(frame);
      };
      schedule(frame);
    });
    for (const event of ["pause", "ended"]) video.addEventListener(event, () => {
      drawGeneration++;
      side.soloPlay.textContent = `Play ${side.label}`;
    });
    side.soloPlay.addEventListener("click", () => {
      if (!side.ready) return;
      if (!video.paused) video.pause();
      else {
        const current = generation;
        video.play().catch(() => {
          if (current === generation) side.issue.textContent = "Playback could not start.";
        });
      }
    });
    side.soloSeek.addEventListener("input", () => { if (side.ready) video.currentTime = Number(side.soloSeek.value); });
    side.soloRate.addEventListener("change", () => { video.playbackRate = Number(side.soloRate.value); });
  }
  window.addEventListener("resize", () => sides.forEach(side => draw(side)));
  stack.addEventListener("click", () => {
    const active = stack.getAttribute("aria-pressed") !== "true";
    stack.setAttribute("aria-pressed", String(active));
    stack.textContent = active ? "Side-by-side videos" : "Larger, stacked videos";
    pair.classList.toggle("historical-stacked", active);
    requestAnimationFrame(() => sides.forEach(side => { side.overlay.dirty = true; draw(side); }));
  });
  skel.addEventListener("click", () => {
    const active = skel.getAttribute("aria-pressed") !== "true";
    skel.setAttribute("aria-pressed", String(active));
    skel.textContent = active ? "Hide tracked skeletons" : "Show tracked skeletons";
    sides.forEach(side => draw(side));
  });
  mode.addEventListener("change", sync);
  seek.addEventListener("input", () => { stop(); setTime(Number(seek.value)); });
  q("[data-anchor]").addEventListener("click", () => { stop(); setTime(0); });
  rate.addEventListener("change", () => sides.forEach(({ video }) => { video.playbackRate = Number(rate.value); }));
  play.addEventListener("click", () => {
    if (playing) { stop(); return; }
    if (!anchors) return;
    if (Number(seek.value) >= end - 0.02) setTime(start);
    playing = true;
    const current = ++playback;
    play.textContent = "Pause both";
    Promise.all(sides.map(({ video }) => {
      video.playbackRate = Number(rate.value);
      return video.play();
    })).catch(() => {
      if (current === playback) { stop(); syncStatus.textContent = "Playback could not start. Try Independent."; }
    });
    const tick = () => {
      if (!playing || current !== playback || !anchors) return;
      const t = sides[0].video.currentTime - anchors[0];
      if (t >= end - 0.015 || sides.some(side => side.video.ended)) {
        stop(); setTime(end); return;
      }
      const follower = sides[1].video;
      const target = Math.max(0, Math.min(sides[1].duration, anchors[1] + t));
      if (Math.abs(follower.currentTime - target) > 0.12 && !follower.seeking) follower.currentTime = target;
      updateSeek(t);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  function requestClip(id, priorId = null) {
    preferred = [id, priorId];
    focusPending = true;
  }
  async function render(sessions) {
    clear();
    const current = generation;
    status.textContent = "Loading saved recordings…";
    tools.hidden = true;
    q("[data-record]").hidden = true;
    try {
      entries = comparisonEntries(sessions || await store.listSessions());
      if (current !== generation) return;
      preferred = pickComparison(entries, preferred);
      for (const [i, side] of sides.entries()) {
        side.select.replaceChildren(...entries.map(({ clip }) => new Option(
          `${new Date(clip.createdAt).toLocaleString()} · Clip ${clip.seq}`, clip.id)));
        side.select.value = preferred[i];
      }
      if (entries.length < 2) {
        status.textContent = entries.length ? "Save one more video to compare two recordings here."
          : "No playable saved recordings yet. Save two videos to compare them.";
        q("[data-record]").hidden = false;
      } else {
        tools.hidden = false;
        // Focus the requested destination immediately, not after long media decode.
        {
          const loadTask = load();
          if (focusPending) {
            focusPending = false;
            q("#historicalHeading").focus({ preventScroll: true });
            panel.scrollIntoView({ block: "start" });
          }
          await loadTask;
        }
      }
      if (focusPending && current === generation) {
        focusPending = false;
        panel.scrollIntoView({ block: "start" });
        q("#historicalHeading").focus({ preventScroll: true });
      }
    } catch {
      if (current === generation) {
        status.textContent = "Couldn’t list saved recordings. Reopen Progress to retry.";
        q("[data-record]").hidden = false;
      }
    }
  }
  window.addEventListener("pagehide", clear);
  return { render, clear, requestClip };
}
