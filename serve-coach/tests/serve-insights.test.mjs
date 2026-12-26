import assert from "node:assert/strict";
import { test } from "node:test";
import { summarizeServeInsights, eligibleEarlierClips, earlierTimingDifference } from "../js/serve-insights.js";

const options = { width: 1000, height: 700, arm: "right", offsetMs: 0, durationMs: 10000,
  tripodPosition: "side", side: "deuce", cameraFacing: "environment", orientation: "landscape", recordedHand: true };
const shapes = {bent:[[0,0],[100,0],[100,-100]], near:[[0,0],[60,-80],[40,-178]],
  peak:[[0,0],[0,-100],[0,-200]], down:[[0,0],[40,90],[80,175]]};
const motion = (start = 0, pre = 3) =>
  ["bent","bent",...Array(pre).fill("near"),"peak","near","down","down"].map((phase,i) => {
    const kp=Array(51).fill(0);
    shapes[phase].forEach(([x,y],j)=> kp.splice([6,8,10][j]*3,3,(500+x)/1000,(300+y)/700,0.9));
    return {t:start+i*80,kp};
  });
test("unknown tracking remains unavailable; never claims zero serves",() => {
  const result=summarizeServeInsights([],options);
  assert.equal(result.status,"insufficient");
  assert.equal(result.persona,undefined);
  assert.match(result.reason,/No movement tracking/);
  assert.equal(summarizeServeInsights(motion(),options,"forehand").status,"insufficient");
});
test("one actual synthetic movement yields descriptive timing, no persona; three eligible windows can be named",() => {
  const first=summarizeServeInsights(motion(),options);
  assert.equal(first.status,"supported");
  assert.equal(first.persona,null);
  assert.equal(first.profile.describedCount,1);
  assert.equal(first.profile.metrics.preReachMs.median,400);
  assert.ok(first.observation && first.observation.timestampMs >= 0 && first.observation.timestampMs <= options.durationMs);
  const repeated=summarizeServeInsights([...motion(),...motion(2000),...motion(4000)],options);
  assert.equal(repeated.persona,"Preparation-paced");
  assert.equal(repeated.profile.describedCount,3);
  assert.equal(summarizeServeInsights([...motion(),...motion(2000),...motion(4000)],{...options,recordedHand:false}).persona,null);
});
function clip(id, createdAt, overrides={}) { return {id,createdAt,dominantHand:"right",side:"deuce",tripodPosition:"side",
  camera:{facing:"environment"},video:{durationMs:10000,width:1000,height:700,orientation:"landscape"},
  sync:{method:"measured",offsetMs:0},status:"saved",...overrides}; }
test("prior selection excludes future, deleted, upload, unmeasured and mismatched setup",()=>{
  const current=clip("now","2026-12-22T14:00:00Z");
  const earlier=clip("earlier","2026-12-22T13:59:00Z");
  const oldest=clip("oldest","2026-12-21T12:00:00Z");
  const invalid=[
    clip("future","2026-12-22T14:01:00Z"),
    clip("deleted","2026-12-22T13:59:10Z",{deletedAt:"yes"}),
    clip("upload","2026-12-22T13:59:20Z",{source:"upload"}),
    clip("unmeasured","2026-12-22T13:59:30Z",{sync:{method:"default",offsetMs:0}}),
    clip("mismatch","2026-12-22T13:59:40Z",{side:"ad"}),
  ];
  assert.deepEqual(eligibleEarlierClips([{clips:[current,earlier,oldest,...invalid]}],current,options).map(e=>e.clip.id),["earlier","oldest"]);
  assert.deepEqual(eligibleEarlierClips([{clips:[earlier]}],current,{...options,tripodPosition:"unknown"}),[]);
});
test("difference uses prior-to-current medians with transparent sign",()=>{
  const prior=summarizeServeInsights(motion(0,3),options).profile;
  const current=summarizeServeInsights(motion(0,4),options).profile;
  assert.equal(earlierTimingDifference(prior,current).delta,80);
  assert.equal(earlierTimingDifference(prior,null),null);
  assert.equal(earlierTimingDifference(prior,summarizeServeInsights(motion(),{...options,side:"ad"}).profile),null);
});

test("phase cards report only supported toss, trophy, finish measurements from one bounded window",()=>{
  const prior = motion(0,3);
  // Insert an earlier raised non-serving-arm sample; the phase detector may need it
  // before the segmentation window starts. These are synthetic landmarks only.
  const extra = {...prior[0],t:0,kp:[...prior[0].kp]};
  const all = [extra,...prior.map(f=>({...f,t:f.t+80,kp:[...f.kp]}))];
  for(const f of all) {
    f.kp.splice(0,3,.5,.23,.9);
    f.kp.splice(5*3,3,.4,300/700,.9);
    f.kp.splice(7*3,3,.4,200/700,.9);
    f.kp.splice(9*3,3,.4,100/700,.9);
  }
  const snap=summarizeServeInsights(all,options);
  assert.equal(snap.status,"supported");
  assert.deepEqual(snap.phases.map(p=>p.key),["toss","trophy","finish"]);
  assert.ok(snap.phases.some(p=>Number.isFinite(p.timestampMs)));
  assert.ok(snap.phases.filter(p=>Number.isFinite(p.timestampMs)).every(p=>Number.isFinite(p.elbow)||p.wrist));
  const noToss=summarizeServeInsights(motion(),options);
  assert.ok(noToss.phases.every(p=>p.timestampMs===null));
});
