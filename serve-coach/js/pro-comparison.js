/* Local visual comparison: no professional benchmark footage, remote calls or scoring. */
import * as store from "./store.js";
import { resolveServingArm } from "./contact-analysis.js";
import { detectServeCandidates } from "./serve-segmentation.js";
import { describePersonalStyle } from "./personal-style.js";
import { PRO_STYLE_LIBRARY, PRO_STYLE_DISCLAIMER } from "./pro-style-library.js";

const el = (tag, cls, text) => { const node = document.createElement(tag); if (cls) node.className = cls; if (text != null) node.textContent = text; return node; };
const button = (text, handler, cls="btn btn-quiet") => { const b = el("button",cls,text); b.type = "button"; b.addEventListener("click",handler); return b; };
const fmt = ms => Number.isFinite(ms) ? (ms / 1000).toFixed(2) + " s" : "—";

export function styleOptions(clip, session, offsetMs, width, height, durationMs) {
  const arm = resolveServingArm(clip, session, null);
  return {width: width ?? clip.video?.width, height: height ?? clip.video?.height, arm, recordedHand: Boolean(arm),
    offsetMs, durationMs: durationMs ?? clip.video?.durationMs, tripodPosition: clip.tripodPosition, side: clip.side,
    cameraFacing: clip.camera?.facing, orientation: clip.video?.orientation, source: clip.source || "recorded"};
}

export function renderPersonalStyle(host, frames, options, strokeType = "serve") {
  host.replaceChildren();
  if (strokeType !== "serve") {host.append(el("p","kicker","Serve style is available for serve recordings only."));return;}
  if (frames?.length && options?.arm && !Number.isFinite(options?.offsetMs)) {host.append(el("p","kicker","Open this recording in Replay to align its movement data before creating your style profile."));return;}
  if (!frames?.length || !Number.isFinite(options?.offsetMs) || !options.arm) {
    host.append(el("p","kicker","Record a serve with visible body tracking and saved handedness to unlock your movement profile."));return;
  }
  try {
    const candidates = detectServeCandidates(frames,options);
    const profile = describePersonalStyle(frames,candidates,options);
    if (profile.status !== "supported") {
      host.append(el("p","kicker","Not enough continuous tracking to describe this serve. Try filming with your whole body visible. This does not mean you did not serve."));
      return;
    }
    const count=profile.describedCount;
    host.append(el("p","style-count",`${count} tracked movement ${count===1?"pattern":"patterns"} reviewed`));
    const grid=el("div","style-stat-grid");
    for(const [title,key] of [["Before estimated reach","preReachMs"],["After estimated reach","postReachMs"]]){
      const stat=el("div","style-stat");
      stat.append(el("span","kicker",title),el("strong","",fmt(profile.metrics?.[key]?.median)));
      grid.append(stat);
    }
    host.append(grid);
    for(const obs of profile.observations||[]){
      const card=el("div","style-observation");
      card.append(el("strong","",obs.label),el("p","",obs.detail));host.append(card);
    }
    host.append(el("p","kicker","Experimental camera-view timing and movement, not a technique grade or professional-player match. Pattern starts and ends are estimates."));
  } catch {host.append(el("p","kicker","Movement profile unavailable. You can still review your video manually."));}
}

export function initProComparison(host) {
  const section=el("details","block pro-compare");section.id="proComparison";
  const heading=el("summary","sec-h","Optional: compare with a reference video");
  const intro=el("p","", "Choose a saved recording and a reference video for a private side-by-side review.");
  const pickLabel=el("label","field-label","Your recording");
  const pick=el("select","input");pick.id="proClip";pickLabel.htmlFor=pick.id;
  const profile=el("div","style-profile");
  const gallery=el("div","pro-gallery");gallery.setAttribute("role","group");gallery.setAttribute("aria-label","Professional players to explore");
  const desc=el("div","pro-detail");
  const status=el("p","kicker");status.setAttribute("role","status");
  const media=el("div","pro-media");
  const your=el("video","pro-video"); your.controls=true;your.playsInline=true;your.muted=true;your.preload="metadata";your.setAttribute("aria-label","Your recorded serve");
  const ref=el("video","pro-video");ref.controls=true;ref.playsInline=true;ref.muted=true;ref.preload="metadata";ref.setAttribute("aria-label","Your supplied reference video");
  const a=el("div","pro-player"),b=el("div","pro-player");
  a.append(el("strong","","Your serve"),your); b.append(el("strong","","Reference you provide"),ref);media.append(a,b);
  const fileLabel=el("label","field-label","Add a reference video from your device");const file=el("input","input");file.type="file";file.accept="video/*";file.id="proReferenceFile";fileLabel.htmlFor=file.id;
  const privacy=el("p","kicker","Use footage you have permission to use. The reference stays in this browser session and is never uploaded or saved. No built-in pro footage or measured pro benchmarks are available.");
  const controls=el("div","pro-controls");controls.hidden=true;
  const alignStatus=el("p","kicker","Pause each video at a similar serve moment, then align.");
  const anchor=button("Align at current frames",()=>{
    if(!ready())return;your.pause();ref.pause();anchors=[your.currentTime,ref.currentTime];
    scrub.min=String(-Math.min(...anchors));scrub.max=String(Math.min(your.duration-anchors[0],ref.duration-anchors[1]));scrub.value="0";scrub.disabled=false;
    alignStatus.textContent="Aligned to your chosen moments. Scrub both videos together.";
  });
  const scrub=el("input","");scrub.type="range";scrub.step=".033";scrub.min="0";scrub.max="0";scrub.value="0";scrub.disabled=true;scrub.setAttribute("aria-label","Scrub both videos from aligned moments");
  scrub.addEventListener("input",()=>{if(!anchors||!ready())return;your.pause();ref.pause();[your,ref].forEach((v,i)=>{v.currentTime=Math.max(0,Math.min(v.duration,anchors[i]+Number(scrub.value)));});});
  const rate=el("select","input");rate.setAttribute("aria-label","Playback speed for both videos");for(const [val,label] of [[1,"Normal speed"],[.5,"Half speed"],[.25,"Quarter speed"]]){const opt=el("option","",label);opt.value=val;rate.append(opt);}
  rate.addEventListener("change",()=>{your.playbackRate=ref.playbackRate=Number(rate.value);});
  controls.append(alignStatus,anchor,scrub,rate);
  const studies=el("details","pro-studies");
  studies.append(el("summary","","Professional player study notes (optional)"),gallery,desc);
  section.append(heading,intro,pickLabel,pick,profile,fileLabel,file,privacy,status,media,controls,studies);
  host.before(section);
  const link=el("link");link.rel="stylesheet";link.href=new URL("../pro-comparison.css?v=1.8.1",import.meta.url).href;document.head.append(link);
  let entries=[], selected=null, preferred=null, generation=0, yourUrl=null, refUrl=null, anchors=null, player=PRO_STYLE_LIBRARY[0];
  function ready(){return Boolean(yourUrl&&refUrl&&Number.isFinite(your.duration)&&your.duration>0&&Number.isFinite(ref.duration)&&ref.duration>0);}
  function resetAlignment(){media.hidden=!yourUrl&&!refUrl;anchors=null;scrub.disabled=true;scrub.value="0";controls.hidden=!ready();alignStatus.textContent="Pause each video at a similar serve moment, then align.";}
  function clearVideo(v,url){v.pause();v.removeAttribute("src");v.load();if(url)URL.revokeObjectURL(url);}
  function showPlayer(item){player=item;gallery.querySelectorAll("button").forEach(x=>x.setAttribute("aria-pressed",String(x.dataset.player===item.id)));desc.replaceChildren();
    desc.append(el("div","pro-player-name",item.name),el("p","kicker",item.hand),el("p","",item.description),el("strong","","Look for"),el("p","",item.watchFor));
    const source=el("a","",item.sourceLabel||"Read the source");source.href=item.sourceUrl;source.target="_blank";source.rel="noopener noreferrer";desc.append(source);for(const citation of item.sources||[]){if(citation.url===item.sourceUrl)continue;const link=el("a","",citation.label);link.href=citation.url;link.target="_blank";link.rel="noopener noreferrer";desc.append(link);}
    desc.append(el("p","kicker",PRO_STYLE_DISCLAIMER));
    // Never keep a reference silently associated with a different named player.
    clearVideo(ref,refUrl);refUrl=null;file.value="";resetAlignment();
  }
  for(const item of PRO_STYLE_LIBRARY){const btn=button(item.name,()=>showPlayer(item),"pro-card");btn.dataset.player=item.id;gallery.append(btn);}
  if(player)showPlayer(player);
  for(const v of [your,ref]){v.addEventListener("loadedmetadata",()=>{resetAlignment();v.playbackRate=Number(rate.value);});v.addEventListener("error",()=>{resetAlignment();status.textContent=v===ref?"This reference video cannot be played. Try MP4 or another local video.":"This saved clip cannot be played.";});}
  file.addEventListener("change",()=>{clearVideo(ref,refUrl);refUrl=null;resetAlignment();const f=file.files?.[0];if(!f)return;if(f.type&&!f.type.startsWith("video/")){status.textContent="Choose a local video file.";return;}refUrl=URL.createObjectURL(f);ref.src=refUrl;resetAlignment();status.textContent=`Reference selected for ${player?.name||"study"}. Its identity and camera setup are not verified. Compare visually, not as a similarity score.`;});
  async function load(id){
    const token=++generation;selected=id;clearVideo(your,yourUrl);yourUrl=null;resetAlignment();profile.replaceChildren();status.textContent="";
    const entry=entries.find(e=>e.clip.id===id);if(!entry){profile.append(el("p","kicker","Record a serve to see your movement profile."));return;}
    try{const [frames,media]=await Promise.all([store.getClipPoses(id),store.getClipVideo(entry.clip,{playback:true})]);if(token!==generation)return;
      if(!media?.blob?.size){status.textContent="Saved video unavailable on this device.";return;}
      yourUrl=URL.createObjectURL(media.blob);your.src=yourUrl;resetAlignment();
      const options=styleOptions(entry.clip,entry.session,entry.clip.sync?.offsetMs);
      renderPersonalStyle(profile,frames,options,entry.clip.strokeType||entry.session?.strokeType||"serve");
    }catch{if(token===generation)status.textContent="This recording could not be opened.";}
  }
  pick.addEventListener("change",()=>load(pick.value));
  async function render(){if(!section.open&&!preferred)return;const token=++generation;profile.replaceChildren();profile.append(el("p","kicker","Loading your recordings…"));try{
    const sessions=await store.listSessions();if(token!==generation)return;entries=sessions.flatMap(session=>session.clips.map(clip=>({session,clip}))).filter(({clip})=>!clip.deletedAt&&clip.status!=="recording"&&clip.status!=="interrupted-empty"&&!clip.restoredWithoutVideo).sort((x,y)=>String(y.clip.createdAt).localeCompare(String(x.clip.createdAt)));
    pick.replaceChildren();if(!entries.length){const o=el("option","","No saved recordings");o.value="";pick.append(o);pick.disabled=true;await load("");return;}
    for(const {clip} of entries){const o=el("option","",`${new Date(clip.createdAt).toLocaleString()} · Clip ${clip.seq}`);o.value=clip.id;pick.append(o);}
    pick.disabled=false;pick.value=entries.some(e=>e.clip.id===(preferred||selected))?(preferred||selected):entries[0].clip.id;
    const focus=Boolean(preferred);preferred=null;await load(pick.value);if(focus&&section.isConnected)section.scrollIntoView({block:"start"});
  }catch{if(token===generation){profile.replaceChildren(el("p","kicker","Recordings unavailable."));}}}
  function stop(){generation++;clearVideo(your,yourUrl);clearVideo(ref,refUrl);yourUrl=refUrl=null;file.value="";resetAlignment();}
  section.addEventListener("toggle",()=>{if(section.open && location.hash==="#progress")render();else if(!section.open)stop();});
  window.addEventListener("pagehide",stop);
  return {render,stop,selectClip(id){preferred=id;section.open=true;}};
}
