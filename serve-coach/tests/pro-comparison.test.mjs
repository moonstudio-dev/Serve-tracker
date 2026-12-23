import assert from "node:assert/strict";
import {test} from "node:test";
import {renderPersonalStyle,styleOptions} from "../js/pro-comparison.js";
import {PRO_STYLE_LIBRARY,PRO_STYLE_DISCLAIMER} from "../js/pro-style-library.js";
class N {
  constructor(tag){this.tag=tag;this.children=[];this._text="";}
  set textContent(x){this._text=String(x);this.children=[];}
  get textContent(){return this._text+this.children.map(x=>x.textContent).join(" ");}
  append(...x){this.children.push(...x);}
  replaceChildren(...x){this._text="";this.children=x;}
}
globalThis.document={createElement:t=>new N(t)};
const WIDTH=1000,HEIGHT=700;
const shapes={
 bent:[[0,0],[100,0],[100,-100]],
 near:[[0,0],[60,-80],[40,-178]],
 peak:[[0,0],[0,-100],[0,-200]],
 down:[[0,0],[40,90],[80,175]]
};
const frames=["bent","bent","near","peak","near","down","down"].map((shape,i)=>{
 const kp=Array(51).fill(0);shapes[shape].forEach(([x,y],j)=>kp.splice([6,8,10][j]*3,3,(500+x)/WIDTH,(300+y)/HEIGHT,.95));return {t:100+i*100,kp};
});
test("personal profile uses saved handedness, camera and timing, no profile fallback",()=>{
 const a=styleOptions({video:{width:WIDTH,height:HEIGHT,durationMs:2000,orientation:"landscape"},camera:{facing:"environment"},side:"deuce",tripodPosition:"side"},{},0);
 assert.equal(a.arm,null);assert.equal(a.recordedHand,false);
 const b=styleOptions({servingArm:"right",video:{width:WIDTH,height:HEIGHT,durationMs:2000,orientation:"landscape"},camera:{facing:"environment"},side:"deuce",tripodPosition:"side"},{},0);
 assert.equal(b.arm,"right");assert.equal(b.recordedHand,true);assert.equal(b.cameraFacing,"environment");assert.equal(b.durationMs,2000);
});
test("actual synthetic detected motion renders timings, not a professional score",()=>{
 const host=new N("div");renderPersonalStyle(host,frames,{width:WIDTH,height:HEIGHT,arm:"right",recordedHand:true,offsetMs:0,durationMs:2000,tripodPosition:"side",side:"deuce",cameraFacing:"environment",orientation:"landscape"});
 assert.match(host.textContent,/1 tracked movement pattern reviewed/);
 assert.match(host.textContent,/Before estimated reach/);
 assert.match(host.textContent,/not a technique grade or professional-player match/);
 assert.doesNotMatch(host.textContent,/\d+% match/);
});
test("poor tracking and missing alignment are explicit; never imply no serve",()=>{
 const host=new N("div");renderPersonalStyle(host,[],{arm:"right",offsetMs:0});
 assert.match(host.textContent,/Record a serve/);
 renderPersonalStyle(host,frames,{arm:"right"});
 assert.match(host.textContent,/align its movement data/);
 renderPersonalStyle(host,frames.map(f=>({...f,kp:Array(51).fill(0)})),{width:WIDTH,height:HEIGHT,arm:"right",offsetMs:0,durationMs:2000});
 assert.match(host.textContent,/not mean you did not serve/);
});
test("all professional studies are sourced and explicitly not measured benchmarks",()=>{
 assert.deepEqual(PRO_STYLE_LIBRARY.map(x=>x.id),["nadal","djokovic","sinner"]);
 for(const entry of PRO_STYLE_LIBRARY){assert.match(entry.sourceUrl,/^https:\/\//);assert.match(entry.referenceStatus,/not available/i);assert.ok(entry.watchFor);assert.equal(entry.score,undefined);}
 assert.match(PRO_STYLE_DISCLAIMER,/no similarity score/i);
});
