/** Local integration regressions of comparison selection, real candidate/profile
 * logic, metadata gating and Progress wiring. Not a browser playback test.
 * Run: node --test serve-coach/tests/historical-comparison.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import {
  comparisonEntries, comparisonSetup, pickComparison, comparisonDifference,
  comparisonTiming, candidateMoments,
} from "../js/historical-comparison.js";
import { detectServeCandidates } from "../js/serve-segmentation.js";

const make = (id, when, extra = {}) => ({
  id, seq: Number(id.replace(/\D/g, "")) || 1, status: "saved", createdAt: when,
  servingArm: "right", side: "deuce", tripodPosition: "side",
  camera: { facing: "environment" },
  video: { width: 1000, height: 700, orientation: "landscape", durationMs: 4000 },
  sync: { method: "measured", offsetMs: 100 }, ...extra,
});
const earlier = make("clip1", "2026-12-01"), nearest = make("clip2", "2026-12-21", { side: "ad" });
const latest = make("clip3", "2026-12-22");
const session = { clips: [earlier, nearest, latest] };

test("defaults to recent current and matching earlier clip; respects independently chosen pair", () => {
  const entries = comparisonEntries([session]);
  assert.deepEqual(entries.map(x=>x.clip.id), ["clip3","clip2","clip1"]);
  assert.deepEqual(pickComparison(entries), ["clip3", "clip1"]);
  assert.deepEqual(pickComparison(entries, ["clip3", "clip2"]), ["clip3", "clip2"]);
  assert.deepEqual(pickComparison(entries, ["clip2", "clip2"]), ["clip2", "clip3"]);
  assert.deepEqual(pickComparison(entries, ["clip1"]), ["clip1", "clip3"]);
  assert.deepEqual(pickComparison([], []), ["",""]);
});

test("empty, interrupted-empty, recording, deleted and metadata-only backup clips are not offered", () => {
  const entries = comparisonEntries([{ clips: [
    make("clip1", "2026-12-01", { restoredWithoutVideo: true }),
    make("clip2", "2026-12-02", { status: "recording" }),
    make("clip3", "2026-12-03", { status: "interrupted-empty" }),
    make("clip4", "2026-12-04", { deletedAt: "2026-12-05" }),
    make("clip5", "2026-12-05", { status: "interrupted" }),
  ] }]);
  assert.deepEqual(entries.map(x=>x.clip.id), ["clip5"]);
  assert.deepEqual(pickComparison(entries), ["clip5",""]);
});

test("numeric comparison requires recorded setup, measured alignment, continuous tracked candidate", () => {
  const setup = comparisonSetup(latest, session);
  assert.ok(setup);
  const candidate = { confidence: "supported", trackingMinScore: 0.9, reachElbowDegrees: 165 };
  const side = { setup, candidate, aligned: true, ready: true };
  const other = { ...side, candidate: { ...candidate, reachElbowDegrees: 158 }};
  assert.deepEqual(comparisonDifference(side, other), { first: 165, second: 158, difference: -7 });
  for (const mismatch of [
    { setup: comparisonSetup(nearest, session) },
    { setup: comparisonSetup({ ...latest, tripodPosition: "unknown" }, session) },
    { setup: comparisonSetup({ ...latest, servingArm: null }, {}) },
    { setup: comparisonSetup({ ...latest, source: "upload" }, session) },
    { setup: comparisonSetup({ ...latest, camera: { facing: "user" } }, session) },
    { setup: comparisonSetup({ ...latest, video: { ...latest.video, orientation: "portrait" } }, session) },
    { aligned: false }, { ready: false },
    { candidate: null },
    { candidate: { ...candidate, trackingMinScore: 0.64 } },
  ]) assert.ok(comparisonDifference(side, { ...other, ...mismatch }).reason);
});

const shapes = {
  bent: [[0, 0], [100, 0], [100, -100]],
  near: [[0, 0], [60, -80], [40, -178]],
  peak: [[0, 0], [0, -100], [0, -200]],
  down: [[0, 0], [40, 90], [80, 175]],
};
function fixture(start, step = 100) {
  return ["bent","bent","near","peak","near","down","down"].map((shape,i)=>{
    const kp=Array(51).fill(0);
    shapes[shape].forEach(([x,y],j)=>kp.splice([6,8,10][j]*3,3,(500+x)/1000,(300+y)/700,.9));
    return { t:start+i*step, kp };
  });
}
const options = {
  width:1000,height:700,arm:"right",offsetMs:100,durationMs:4000,
  recordedHand:true,tripodPosition:"side",side:"deuce",cameraFacing:"environment",orientation:"landscape",
};
test("candidate-specific alignment and measured profile comparison use video time and correct sample counts", () => {
  const aFrames = fixture(200,100), bFrames = [...fixture(200), ...fixture(2000,120)];
  const [aCandidate] = detectServeCandidates(aFrames, options);
  const candidates = detectServeCandidates(bFrames, options);
  assert.equal(candidates.length, 2);
  const bCandidate = candidates[1];
  const moments = candidateMoments(bFrames, latest, bCandidate, "right", 100);
  assert.equal(moments.reach, bCandidate.reachTimestampMs/1000);
  assert.ok(moments.prep < moments.reach && moments.finish > moments.reach);
  assert.ok(Number.isNaN(moments.trophy), "no unsupported trophy inferred");
  const setup = comparisonSetup(latest,session);
  const a = { ready:true, aligned:true, setup, frames:aFrames, candidate:aCandidate, styleOptions:options };
  const b = { ...a, frames:bFrames, candidate:bCandidate };
  const rows = comparisonTiming(a,b);
  assert.equal(rows.length,2);
  for (const row of rows) {
    assert.equal(row.countA,1);
    assert.equal(row.countB,1);
    assert.equal(row.delta,60);
  }
  assert.equal(comparisonTiming(a,{ ...b, aligned:false }),null);
  assert.equal(comparisonTiming(a,{ ...b, setup:null }),null);
  assert.equal(comparisonTiming(a,{ ...b, candidate:null }),null);
});

test("Progress mounts an open section, refreshes with saved sessions, and releases on navigation", async () => {
  const [historical, coaching] = await Promise.all(
    ["historical-comparison.js","progress-coaching.js"].map(name =>
      readFile(new URL("../js/"+name, import.meta.url),"utf8")));
  assert.match(historical, /createElement\("section"\)/);
  assert.match(historical, /panel.id = "historicalComparison"/);
  assert.match(historical, /host.before\(panel\)/);
  assert.match(coaching,/initHistoricalComparison\(host,/);
  assert.match(coaching,/historical.render\(sessions\)/);
  assert.match(coaching,/function stop\(\)\s*\{[^}]*historical.clear\(\)/);
  assert.match(coaching,/compareRecording: \(id, priorId\) => historical.requestClip\(id, priorId\)/);
});
