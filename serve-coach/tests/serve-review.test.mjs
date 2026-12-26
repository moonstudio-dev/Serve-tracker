/**
 * Test the Serve Review panel against synthetic pose samples with the actual
 * segmentation and evidence modules, using a deliberately small DOM fake.
 * This does not validate layout, media seeking on physical devices, screen
 * readers, or detector accuracy on real serves.
 * Run: node --test serve-coach/tests/serve-review.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { initServeReview, formatReviewTime, ownPhasePair } from "../js/serve-review.js";

class FakeNode {
  constructor(tagName) {
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.className = "";
    this.id = "";
    this.hidden = false;
    this.disabled = false;
    this.style = {};
    this.attrs = new Map();
    this.events = new Map();
    this._text = "";
    this.classList = {
      toggle: (name, enabled) => {
        const names = new Set(this.className.split(/\s+/).filter(Boolean));
        if (enabled) names.add(name);
        else names.delete(name);
        this.className = [...names].join(" ");
      },
    };
  }
  set textContent(text) { this._text = String(text); this.children = []; }
  get textContent() { return this._text + this.children.map(n => n.textContent).join(""); }
  append(...nodes) { this.children.push(...nodes); nodes.forEach(n => n.parentNode = this); }
  replaceChildren(...nodes) { this._text = ""; this.children = []; this.append(...nodes); }
  before(node) {
    const siblings = this.parentNode.children;
    siblings.splice(siblings.indexOf(this), 0, node);
    node.parentNode = this.parentNode;
  }
  setAttribute(name, value) { this.attrs.set(name, String(value)); }
  getAttribute(name) { return this.attrs.get(name) ?? null; }
  addEventListener(type, cb) { this.events.set(type, cb); }
  click() { if (!this.disabled) this.events.get("click")?.(); }
}

const all = (node, pred) =>
  [...(pred(node) ? [node] : []), ...node.children.flatMap(child => all(child, pred))];
const byClass = (node, cls) => all(node, n => n.className.split(/\s+/).includes(cls));
const byId = (node, id) => all(node, n => n.id === id)[0];
function setup(onMark) {
  const head = new FakeNode("head"), parent = new FakeNode("main"), before = new FakeNode("section");
  parent.append(before);
  globalThis.document = { head, createElement: tag => new FakeNode(tag) };
  const jumps = [];
  const review = initServeReview({ before, onMark, onJump: time => jumps.push(time) });
  return { review, section: byId(parent, "rpServeReview"), jumps, head };
}

// Synthetic motions matching the segmentation contract, not examples of real serves.
const WIDTH = 1000, HEIGHT = 700;
const shapes = {
  bent: [[0, 0], [100, 0], [100, -100]],
  near: [[0, 0], [60, -80], [40, -178]],
  peak: [[0, 0], [0, -100], [0, -200]],
  lowerPeak: [[0, 0], [40, -100], [80, -195]],
  down: [[0, 0], [40, 90], [80, 175]],
};
const motion = (start, apex = "peak", score = 0.9) =>
  ["bent", "bent", "near", apex, "near", "down", "down"].map((shape, i) => {
    const kp = Array(51).fill(0);
    shapes[shape].forEach(([dx, dy], j) =>
      kp.splice([6, 8, 10][j] * 3, 3, (500 + dx) / WIDTH, (300 + dy) / HEIGHT, score));
    return { t: start + i * 100, kp };
  });
const options = { width: WIDTH, height: HEIGHT, arm: "right", offsetMs: 100, durationMs: 4000, measuredAlignment: false };
const fixtures = [...motion(200), ...motion(3000, "lowerPeak")];

test("renders chronological candidates and video-relative jump actions without inventing performance ratings", () => {
  const { review, section, jumps, head } = setup();
  assert.equal(section.hidden, true);
  assert.match(head.children[0].href, /serve-review.css\?v=1\.8\.1$/);
  review.render(fixtures, options);
  assert.equal(section.hidden, false);
  const status = byId(section, "serveReviewStatus");
  assert.match(status.textContent, /2 possible serve-like patterns/);
  assert.match(status.textContent, /saved right-hand selection/);
  assert.match(status.textContent, /standard video alignment/);
  const choices = byClass(section, "srv-candidate");
  assert.equal(choices.length, 2);
  assert.match(choices[0].textContent, /0:00.1 – 0:00.7/);
  assert.match(choices[1].textContent, /0:02.9 – 0:03.5/);
  assert.equal(choices[0].getAttribute("aria-pressed"), "true");
  assert.equal(choices[1].getAttribute("aria-pressed"), "false");
  assert.equal(jumps.length, 0, "initial candidate selection does not autoplay or seek");
  assert.match(byId(section, "serveReviewDetail").textContent, /7 of 7 sampled frames/);
  assert.match(section.textContent, /What the tracking shows/);
  const buttons = byClass(section, "srv-jump");
  assert.match(buttons[1].getAttribute("aria-label"), /Estimated overhead reach/);
  buttons[1].click();
  assert.deepEqual(jumps, [400], "offset is subtracted exactly once in analysis");
  choices[1].click();
  assert.equal(choices[0].getAttribute("aria-pressed"), "false");
  assert.equal(choices[1].getAttribute("aria-pressed"), "true");
  assert.match(byId(section, "serveReviewDetail").textContent, /Possible serve 2/);
  byClass(section, "srv-jump")[1].click();
  assert.deepEqual(jumps, [400, 3200, 3200]);
  assert.match(section.textContent, /Experimental review of tracked 2D movement/);
  assert.doesNotMatch(section.textContent, /serve score|success rate|ideal angle/i);
});

test("no pose data, unknown saved hand, weak evidence, and no detected pattern are distinct states", () => {
  const { review, section } = setup();
  review.render([], options);
  assert.match(section.textContent, /Movement data is unavailable/);
  assert.equal(byClass(section, "srv-candidate").length, 0);
  review.render(fixtures, { ...options, arm: null });
  assert.match(section.textContent, /No serving hand was saved/);
  assert.equal(byClass(section, "srv-candidate").length, 0);
  review.render(motion(200, "peak", 0.62), options);
  assert.match(section.textContent, /1 possible serve-like pattern/);
  assert.match(section.textContent, /0 of 7 sampled frames/);
  assert.match(section.textContent, /Not enough continuous tracking/);
  assert.equal(byClass(section, "srv-observations").length, 0);
  assert.equal(byClass(section, "srv-cue").length, 0);
  review.render(fixtures.map(f => ({ ...f, kp: Array(51).fill(0) })), options);
  assert.match(section.textContent, /No supported serve-like movement pattern/);
  assert.match(section.textContent, /does not mean you did not serve/);
  assert.equal(byClass(section, "srv-candidate").length, 0);
});

test("release and next recording cannot expose old observations or fire detached candidate jumps", () => {
  const { review, section, jumps } = setup();
  review.render(fixtures, options);
  const oldChoice = byClass(section, "srv-candidate")[1], oldJump = byClass(section, "srv-jump")[1];
  review.clear();
  assert.equal(section.hidden, true);
  assert.equal(byClass(section, "srv-jump").length, 0);
  assert.equal(byId(section, "serveReviewDetail").textContent, "");
  oldJump.click();
  assert.deepEqual(jumps, []);
  review.render(motion(1200), options);
  assert.equal(byClass(section, "srv-candidate").length, 1);
  oldChoice.click();
  oldJump.click();
  assert.deepEqual(jumps, []);
  assert.match(byId(section, "serveReviewDetail").textContent, /Possible serve 1/);
  byClass(section, "srv-jump")[1].click();
  assert.deepEqual(jumps, [1400]);
});

test("estimated times display leading zeros and minute rollover", () => {
  assert.equal(formatReviewTime(0), "0:00.0");
  assert.equal(formatReviewTime(59996), "1:00.0");
  assert.equal(formatReviewTime(62000), "1:02.0");
  assert.equal(formatReviewTime(NaN), "–");
});

test("manual marking is per candidate; unknown and retry are excluded from in denominator", async () => {
  const writes = [];
  const {review, section} = setup(async (id, marks) => writes.push([id, marks]));
  review.render(fixtures, {...options, clipId:"local-clip"});
  assert.match(byClass(section, "srv-outcomes")[0].textContent, /Mark your serve outcomes.*2 unknown/);
  const mark = (value) => byClass(section, "srv-mark").find(n => n.className.includes("srv-"+value)).click();
  mark("target");
  assert.match(byClass(section, "srv-outcomes")[0].textContent, /1\/1 in.*1 unknown/);
  byClass(section, "srv-candidate")[1].click();
  mark("retry");
  assert.match(byClass(section, "srv-outcomes")[0].textContent, /1\/1 in.*1 retries/);
  await new Promise(resolve => setTimeout(resolve,0));
  assert.equal(writes.length, 2);
  assert.equal(writes[1][0], "local-clip");
  review.render(fixtures, {...options, clipId:"local-clip", outcomes:writes[1][1]});
  assert.match(byClass(section,"srv-outcomes")[0].textContent,/1\/1 in.*1 retries/);
  review.render(fixtures, {...options,clipId:"another"});
  assert.match(byClass(section,"srv-outcomes")[0].textContent,/2 unknown/);
});


test("own X-ray pair requires same recording, fixed viewpoint, measured alignment and supported common phases", async () => {
  const {detectServeCandidates}=await import("../js/serve-segmentation.js");
  const withBody = (start) => {
    const seq=motion(start);
    const extra={...seq[0],t:start-100,kp:[...seq[0].kp]};
    return [extra,...seq].map(f=>{
      const kp=[...f.kp];
      for (const [j,x,y] of [[0,.5,.23],[5,.4,300/700],[7,.4,200/700],[9,.4,100/700],[11,.4,.7],[12,.5,.7]]) kp.splice(j*3,3,x,y,.9);
      return {...f,kp};
    });
  };
  const fs=[...withBody(200),...withBody(3000)];
  const config={...options,measuredAlignment:true,tripodPosition:"side",fixedViewConfirmed:true};
  const candidates=detectServeCandidates(fs,config);
  assert.equal(candidates.length,2);
  const pair=ownPhasePair(fs,candidates,0,1,"trophy",config);
  assert.ok(pair,"two supported trophy frames");
  assert.notEqual(pair.current.timestampMs,pair.reference.timestampMs);
  assert.equal(ownPhasePair(fs,candidates,0,0,"trophy",config),null);
  assert.equal(ownPhasePair(fs,candidates,0,1,"trophy",{...config,measuredAlignment:false}),null);
  assert.equal(ownPhasePair(fs,candidates,0,1,"trophy",{...config,fixedViewConfirmed:false}),null);
  assert.equal(ownPhasePair(fs,candidates,0,1,"trophy",{...config,tripodPosition:"unknown"}),null);
  assert.equal(ownPhasePair(fixtures,detectServeCandidates(fixtures,config),0,1,"trophy",config),null);
});
