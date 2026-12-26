"""Isolated synthetic browser journey: real local browser video + synthetic poses, not player validation."""
import os, pathlib, socket, subprocess, sys, time
from playwright.sync_api import sync_playwright
ROOT=str(pathlib.Path(__file__).resolve().parents[2])
with socket.socket() as s:
    s.bind(("127.0.0.1",0)); port=s.getsockname()[1]
server=subprocess.Popen([sys.executable,"-m","http.server",str(port),"--bind","127.0.0.1","-d",ROOT],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
url=f"http://127.0.0.1:{port}/serve-coach/"
time.sleep(0.7)
try:
    with sync_playwright() as p:
        launch={"args":["--no-sandbox","--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream"]}
        if os.environ.get("CHROMIUM_EXECUTABLE"): launch["executable_path"]=os.environ["CHROMIUM_EXECUTABLE"]
        browser=p.chromium.launch(**launch)
        ctx=browser.new_context(viewport={"width":390,"height":844},permissions=["camera"])
        ctx.route("**/cdn.jsdelivr.net/**",lambda r:r.abort())
        ctx.route("**/fonts.*/**",lambda r:r.abort())
        page=ctx.new_page(); errors=[]
        page.on("pageerror",lambda err:errors.append(str(err)))
        page.goto(url); page.click("#safetyOk")
        assert page.locator(".app-ver").text_content()=="v1.8.1"
        ids=page.evaluate("""async () => {
          const s=await import('./js/store.js');
          const ses=await s.createSession(null,{dominantHand:'right'});
          const canvas=document.createElement('canvas'); canvas.width=1000;canvas.height=700;
          const c=canvas.getContext('2d'); let tick=0;
          const draw=()=>{c.fillStyle=tick++%2?'#667788':'#778899';c.fillRect(0,0,1000,700);};
          draw();const stream=canvas.captureStream(24);
          const recorder=new MediaRecorder(stream,{mimeType:'video/webm'});
          const chunks=[];recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
          const done=new Promise(resolve=>recorder.onstop=resolve);
          recorder.start();const timer=setInterval(draw,40);
          await new Promise(resolve=>setTimeout(resolve,4900));recorder.stop();await done;clearInterval(timer);
          stream.getTracks().forEach(t=>t.stop());
          const video={mime:'video/webm',durationMs:4800,width:1000,height:700,orientation:'landscape',chunks:1,bytes:chunks.reduce((n,x)=>n+x.size,0)};
          const blob=new Blob(chunks,{type:'video/webm'});
          const shapes={bent:[[0,0],[100,0],[100,-100]],near:[[0,0],[60,-80],[40,-178]],peak:[[0,0],[0,-100],[0,-200]],down:[[0,0],[40,90],[80,175]]};
          const motion=(start,pre=3)=>['bent','bent',...Array(pre).fill('near'),'peak','near','down','down'].map((phase,i)=>{
            const kp=Array(51).fill(0);shapes[phase].forEach(([x,y],j)=>kp.splice([6,8,10][j]*3,3,(500+x)/1000,(300+y)/700,.9));
            [[0,.5,.23],[5,.4,300/700],[7,.4,200/700],[9,.4,100/700],[11,.4,.7],[12,.5,.7]].forEach(([j,x,y])=>kp.splice(j*3,3,x,y,.9));return {t:start+i*80,kp};
          });
          const add=async(createdAt,frames,sync)=>{
            const clip=await s.createClip(ses.id,{createdAt,dominantHand:'right',camera:{facing:'environment'},
              side:'deuce',tripodPosition:'side',status:'saved',video,sync,poses:{tracking:!!frames.length,frames:frames.length}});
            await s.putChunk(clip.id,0,blob);
            if(frames.length)await s.putPoses(clip.id,0,frames);
            return clip.id;
          };
          const aligned={method:'measured',offsetMs:0};
          return [await add('2026-12-21T10:00:00Z',motion(100),aligned),
                  await add('2026-12-22T10:00:00Z',[...motion(100,4),...motion(1600,4),...motion(3100,4)],aligned),
                  await add('2026-12-23T10:00:00Z',[],{offsetMs:null,method:null})];
        }""")
        page.goto(url+"#progress");page.wait_for_function("() => document.querySelectorAll('.lib-clip').length === 3")
        page.locator(".lib-clip").filter(has_text="Clip 2").click()
        page.get_by_text("Serve Insights (recording overview)",exact=True).wait_for()
        page.get_by_text("Your movement profile: Preparation-paced",exact=True).wait_for()
        # Synthetic recording: manual outcomes are candidate-specific, not inferred from pose.
        review=page.locator("#rpServeReview")
        assert review.locator(".srv-candidate").count()==3
        assert "3 unknown" in review.locator(".srv-outcomes").inner_text()
        review.get_by_role("button",name="Target hit (in)",exact=True).click()
        review.get_by_text("Outcome saved on this device.",exact=True).wait_for()
        assert "1/1 in" in review.locator(".srv-outcomes").inner_text() and "2 unknown" in review.locator(".srv-outcomes").inner_text()
        review.locator(".srv-candidate").nth(1).click()
        review.get_by_role("button",name="Out or net",exact=True).click()
        review.get_by_text("Outcome saved on this device.",exact=True).wait_for()
        assert "1/2 in" in review.locator(".srv-outcomes").inner_text()
        comparison=review.locator(".srv-own-comparison")
        comparison.locator("summary").click()
        assert not comparison.locator("canvas").is_visible()
        comparison.get_by_role("checkbox",name="Camera stayed fixed; same court side").check()
        comparison.locator("canvas").wait_for(state="visible")
        assert comparison.get_by_text("Solid: You · Dashed: Reference",exact=True).is_visible()
        assert comparison.get_by_text("Pro reference unavailable until verified.",exact=True).is_visible()
        page.goto(url+"#progress");page.wait_for_function("() => document.querySelectorAll('.lib-clip').length === 3")
        page.locator(".lib-clip").filter(has_text="Clip 2").click()
        review.get_by_text("1/2 in · player-marked · 1 unknown",exact=True).wait_for()
        page.get_by_text("Compared with your earlier recording",exact=True).wait_for()
        card=page.locator("section.style-profile").filter(has=page.get_by_text("Serve Insights (recording overview)",exact=True))
        assert "Clip 1" in card.inner_text() and "+0.08 s" in card.inner_text(), card.inner_text()
        button=card.get_by_role("button",name="View tracked moment",exact=False)
        button.click();page.wait_for_function("() => document.getElementById('rpVideo').currentTime > 0")
        card.get_by_role("button",name="Compare these two recordings").click()
        page.locator("#historicalComparison").wait_for()
        selects=page.locator("#historicalComparison [data-clip]")
        page.wait_for_function("""ids=>{const s=[...document.querySelectorAll('#historicalComparison [data-clip]')];return s.length===2&&s[0].value===ids[1]&&s[1].value===ids[0];}""",arg=ids)
        page.locator(".lib-clip").filter(has_text="Clip 3").click()
        page.get_by_text("Serve Insights (recording overview)",exact=True).wait_for()
        card=page.locator("section.style-profile").filter(has=page.get_by_text("Serve Insights (recording overview)",exact=True))
        assert "No movement tracking was saved" in card.inner_text()
        assert "Preparation-paced" not in card.inner_text() and "Compared with your earlier recording" not in card.inner_text()
        assert page.locator("#rpDelete").is_enabled()
        assert not errors, errors
        print("PASS: saved clip opens Serve Insights; three-window profile; matching earlier timing; evidence seek; exact comparison pairing; next video-only clip clears stale data.")
        browser.close()
finally:
    server.terminate();server.wait(timeout=5)
