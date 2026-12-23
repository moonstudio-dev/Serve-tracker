import assert from "node:assert/strict";
import test from "node:test";
import { reviewCandidate, reviewServeCandidates } from "../js/evidence-review.js";
import { detectServeCandidates } from "../js/serve-segmentation.js";

const high = [.65,.65,.65,.5,.25,.25,.25,.25,.5,.65,.65,.65,.65,.65];
function frame(t, y, otherY = .3, arm = "right", score = .95, otherScore = .95) {
  const kp = Array(51).fill(0);
  const [s, w, os, ow] = arm === "left" ? [5,9,6,10] : [6,10,5,9];
  const put = (i, x, y, c) => kp.splice(i * 3, 3, x, y, c);
  put(s, .55, .5, score); put(w, .55, y, score);
  put(os, .45, .5, otherScore); put(ow, .45, otherY, otherScore);
  return { t, kp };
}
function framesFor(ys = high, arm = "right", offset = 0, delta = 100) {
  return ys.map((y,i) => frame(offset + i * delta, y, .3, arm));
}
function candidate(frames, { start = 0, reach = 6, end = frames.length - 1, offset = 0, arm = "right" } = {}) {
  return {
    startFrameIndex:start, reachFrameIndex:reach, endFrameIndex:end,
    startTimestampMs:frames[start].t-offset, reachTimestampMs:frames[reach].t-offset,
    endTimestampMs:frames[end].t-offset, arm, confidence:"supported", trackingMinScore:.95,
  };
}
function kinds(result) { return result.observations.map(x => x.kind); }

test("only conservative projected observations, actual video timestamp, no performance grading", () => {
  const frames = framesFor(high, "right", 400);
  const c = candidate(frames, { offset:400, arm:"R" });
  const result = reviewCandidate(frames, c, { offsetMs:400, durationMs:1300 });
  assert.equal(result.status, "supported");
  assert.deepEqual(new Set(kinds(result)), new Set([
    "selected-wrist-higher", "other-wrist-higher", "selected-wrist-rises", "selected-wrist-lowers",
  ]));
  assert.equal(result.quality.coverage, 1);
  assert.equal(result.quality.trackedFrames, frames.length);
  assert.match(result.limitations.join(" "), /Ball, racket and impact are not tracked/);
  assert.match(result.practiceCue.detail, /general practice, not a correction/);
  assert.equal(result.comparison, null);
  for (const o of result.observations) {
    assert.ok(o.startTimestampMs <= o.timestampMs && o.timestampMs <= o.endTimestampMs);
    assert.ok(o.endTimestampMs <= c.endTimestampMs && o.startTimestampMs >= c.startTimestampMs);
    assert.ok(frames.some(f => f.t - 400 === o.timestampMs));
    assert.ok(o.frameCount >= 3);
    assert.doesNotMatch(o.label, /contact|perfect|angle|potential|score|toss/i);
  }
});

test("left side is explicit, not guessed from other arm", () => {
  const frames = framesFor(high, "left");
  const result = reviewCandidate(frames, candidate(frames, { arm:"L" }));
  assert.equal(result.status, "supported");
  assert.ok(kinds(result).includes("selected-wrist-lowers"));
  assert.equal(reviewCandidate(frames, candidate(frames,{arm:"unknown"})).status,"insufficient");
});

test("missing and low-score selected-side points abstain even if other arm is tracked", () => {
  const frames = high.map((y,i) => i === 2 ? {t:i*100,kp:null} : frame(i*100,y,.1,"right",.3));
  const r = reviewCandidate(frames, candidate(frames));
  assert.equal(r.status,"insufficient");
  assert.equal(r.quality.trackedFrames,0);
  assert.equal(r.quality.totalFrames,high.length);
  assert.equal(r.practiceCue,null);
  assert.deepEqual(r.observations,[]);
});

test("isolated raised wrist and absent opposite-arm data are not sustained evidence", () => {
  const ys = [.6,.6,.6,.6,.25,.6,.6,.6,.6,.6,.6,.6,.6,.6];
  const frames = ys.map((y,i)=>frame(i*100,y,.1,"right",.95,.3));
  const r = reviewCandidate(frames,candidate(frames));
  assert.equal(r.status,"insufficient");
  assert.deepEqual(r.observations,[]);
  assert.equal(r.quality.coverage,1); // tracking availability isn't correctness
});

test("no interpolation across low-score frames or large timing gaps", () => {
  const low = Array.from({length:9},(_,i)=>frame(i*100,.2,.2,"right",i%2===0?.95:.2));
  const r = reviewCandidate(low,candidate(low,{reach:4}));
  assert.equal(r.status,"insufficient");
  assert.equal(r.quality.trackedFrames,5);
  assert.equal(r.quality.coverage,5/9);
  const sparse = framesFor(high,"right",0,250);
  assert.equal(reviewCandidate(sparse,candidate(sparse)).status,"insufficient");
});

test("malformed/out-of-range points and repeated timestamps cannot inflate sustained coverage", () => {
  const frames=framesFor(high);
  frames[1].kp[32]=2; // bad confidence
  frames[2].kp[31]=-1; // bad y
  frames[3].t=frames[2].t; // repeated timestamp
  frames[4].kp[30]=NaN; // bad x
  frames[5].kp[30]=Infinity;
  const r=reviewCandidate(frames,candidate(frames));
  assert.equal(r.quality.totalFrames,frames.length);
  assert.equal(r.quality.trackedFrames,frames.length-5);
});

test("rejects mismatched timeline, invalid frame window and unsupported candidate", () => {
  const frames=framesFor(high,"right",400);
  const c=candidate(frames,{offset:400});
  for (const [bad,opts] of [
    [c,{offsetMs:0}],
    [c,{offsetMs:400,durationMs:1000}],
    [{...c,reachFrameIndex:99},{offsetMs:400}],
    [{...c,confidence:"tentative"},{offsetMs:400}],
    [{...c,startTimestampMs:10},{offsetMs:400}],
    [null,{offsetMs:400}],
  ]) assert.equal(reviewCandidate(frames,bad,opts).status,"insufficient");
});

test("each candidate uses only its own frame window; no borrowed observations or comparison", () => {
  const first=framesFor(high);
  const second=Array.from({length:high.length},(_,i)=>frame((first.length+i)*100,.65,.65));
  const frames=[...first,...second];
  const a=candidate(frames,{start:0,reach:6,end:13});
  const b=candidate(frames,{start:14,reach:20,end:27});
  const rs=reviewServeCandidates(frames,[a,b]);
  assert.equal(rs.length,2);
  assert.equal(rs[0].status,"supported");
  assert.equal(rs[1].status,"insufficient");
  assert.ok(rs[0].observations.every(o=>o.endTimestampMs<=1300));
  assert.ok(rs.every(r=>r.comparison===null));
  assert.deepEqual(reviewServeCandidates(frames,undefined),[]);
});

test("actual detector candidates and their evidence seek positions share the video timeline", () => {
  const options = { width:1000, height:700, arm:"R", offsetMs:100, durationMs:2000 };
  const shapes = [
    [[0,0],[100,0],[100,-100]], [[0,0],[100,0],[100,-100]],
    [[0,0],[60,-80],[40,-178]], [[0,0],[0,-100],[0,-200]],
    [[0,0],[60,-80],[40,-178]], [[0,0],[40,90],[80,175]],
    [[0,0],[40,90],[80,175]],
  ];
  const frames = shapes.map((shape,i) => {
    const kp = Array(51).fill(0);
    shape.forEach(([x,y],j)=>kp.splice([6,8,10][j]*3,3,(x+500)/1000,(y+300)/700,.95));
    return {t:200+i*100,kp};
  });
  const candidates=detectServeCandidates(frames,options);
  assert.equal(candidates.length,1);
  const [r]=reviewServeCandidates(frames,candidates,options);
  assert.equal(r.status,"supported");
  const high=r.observations.find(o=>o.kind==="selected-wrist-higher");
  assert.ok(high);
  assert.ok(high.timestampMs>=candidates[0].startTimestampMs);
  assert.ok(high.endTimestampMs<=candidates[0].endTimestampMs);
  assert.ok(frames.some(f=>f.t-options.offsetMs===high.timestampMs));
  assert.ok(!kinds(r).includes("other-wrist-higher"));
});
