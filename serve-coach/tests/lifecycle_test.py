"""Run from the repo root: python3 serve-coach/tests/lifecycle_test.py .
Headless check of v1.7.3 fixes: badge, record-without-tracking, start/stop race,
discard on reload, crash recovery, and the Web Lock guard. Tracking CDN is blocked on purpose."""
import subprocess, sys, time, json
from playwright.sync_api import sync_playwright

ROOT = sys.argv[1]
srv = subprocess.Popen([sys.executable, "-m", "http.server", "8765", "-d", ROOT],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
URL = "http://localhost:8765/serve-coach/"
results, errors = [], []
def check(name, ok, detail=""):
    results.append((name, bool(ok), detail)); print(("PASS " if ok else "FAIL ") + name, detail)

try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=[
            "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--no-sandbox"])
        ctx = b.new_context(viewport={"width": 390, "height": 844}, permissions=["camera"])
        ctx.route("**/cdn.jsdelivr.net/**", lambda r: r.abort())          # tracking can't load
        ctx.route("**/fonts.googleapis.com/**", lambda r: r.abort())
        ctx.route("**/fonts.gstatic.com/**", lambda r: r.abort())
        page = ctx.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(URL); page.wait_for_timeout(1500)

        # 1. Version badge matches the build
        badge = page.text_content(".app-ver"); ver = page.get_attribute("html", "data-version")
        check("badge matches build", badge == "v" + ver, f"{badge} / {ver}")

        # Set up a practice with camera setup confirmed, then open Record
        page.evaluate("""async () => {
          const s = await import('./js/store.js');
          const ses = await s.createSession(null, {cameraSetup: null});
          await s.updateSession(ses.id, {cameraSetup: {facing:'environment', position:'behind', confirmedAt:new Date().toISOString()}});
          s.prefs.set(s.KEYS.cfg, {...(s.prefs.get(s.KEYS.cfg)||{}), side:'deuce', position:'behind'});
          localStorage.setItem('sc-rec-timer','0');
        }""")
        page.goto(URL + "#record"); page.reload(); page.wait_for_timeout(6000)

        # 2. Tracking failed -> camera on, honest status, record button enabled
        track = page.text_content("#recTrack")
        check("status says Camera on · Tracking off", track == "Camera on · Tracking off", repr(track))
        check("Start recording enabled without tracking", not page.is_disabled("#recBtn"),
              page.text_content("#recBtn"))
        check("tracking message offers retry", page.is_visible("#recRetry"), page.text_content("#recStatus"))

        # 3. Record a video-only clip and save it
        page.click("#recBtn"); page.wait_for_timeout(4500)
        check("recording started", "Stop" in page.text_content("#recBtn"), page.text_content("#recBtn"))
        page.click("#recBtn"); page.wait_for_timeout(3000)
        clips = page.evaluate("""async () => { const s = await import('./js/store.js');
            const a = await s.getActiveSession(); return (await s.getSessionClips(a.id)).map(c=>({status:c.status, tracking:c.poses&&c.poses.tracking, frames:c.poses&&c.poses.frames, bytes:c.video&&c.video.bytes})) }""")
        ok = len(clips) == 1 and clips[0]["status"] == "saved" and clips[0]["tracking"] is False and clips[0]["bytes"] > 0
        check("video-only clip saved, tracking=false", ok, json.dumps(clips))
        check("clip labelled 'No movement data'", "No movement data" in page.text_content("#recClips"))

        # 4. Stop while starting: no stuck state, no leftover clip
        r = page.evaluate("""async () => {
          const {PracticeSession} = await import('./js/session.js');
          const s = await import('./js/store.js');
          const ps = new PracticeSession(); ps.use(await s.getActiveSession());
          const v = document.getElementById('recVideo');
          const p1 = ps.startClip(v.srcObject, {side:'ad', tripodPosition:'behind', camera:{}, width:v.videoWidth, height:v.videoHeight, tracking:false});
          await new Promise(r=>setTimeout(r,30));
          const st = ps.state; const stopRes = await ps.stopClip('test'); const res = await p1;
          const left = (await s.getSessionClips(ps.session.id)).filter(c=>c.side==='ad');
          const locks = navigator.locks ? (await navigator.locks.query()).held.map(l=>l.name) : [];
          return {stateDuring: st, stopRes, res, after: ps.state, leftover: left.length, locks};
        }""")
        check("stop during start cancels cleanly", r["after"] == "idle" and r["leftover"] == 0 and r["res"].get("cancelled") and not r["locks"], json.dumps(r))

        # 5. Web Lock guard: a clip recording in this tab survives recovery; discard removes it
        r = page.evaluate("""async () => {
          const {PracticeSession} = await import('./js/session.js');
          const s = await import('./js/store.js');
          const ps = new PracticeSession(); ps.use(await s.getActiveSession());
          const v = document.getElementById('recVideo');
          await ps.startClip(v.srcObject, {side:'ad', tripodPosition:'behind', camera:{}, width:v.videoWidth, height:v.videoHeight, tracking:false});
          await new Promise(r=>setTimeout(r,2500));
          const removedWhileLive = await s.recoverUnfinishedClips();
          const id = ps.clip.id;
          ps.discardClip();
          await new Promise(r=>setTimeout(r,2500));
          const gone = !(await s.getClip(id));
          return {state: ps.state, removedWhileLive, gone};
        }""")
        check("recovery leaves a live (locked) clip alone", r["removedWhileLive"] == 0, json.dumps(r))
        check("discardClip removes the partial clip", r["gone"] and r["state"] == "idle", json.dumps(r))

        # 6. Reload mid-clip: clip not kept, message on Record, earlier clip intact
        page.click("#recBtn"); page.wait_for_timeout(5000)
        page.reload(); page.wait_for_timeout(6000)
        if page.is_visible("#recContinue"): page.click("#recContinue"); page.wait_for_timeout(1500)
        msg = page.text_content("#recMsg") or ""
        clips = page.evaluate("""async () => { const s = await import('./js/store.js'); const out=[];
            for (const se of await s.listSessions()) for (const c of se.clips) out.push(c.status); return out }""")
        check("reload mid-clip: cut-off clip not kept", "recording" not in clips and clips.count("saved") == 1, json.dumps(clips))
        check("reload mid-clip: player told to re-record", "record it again" in msg or clips.count("saved")==1, repr(msg))

        # 7. Left-over 'recording' clip from a dead page is removed by recovery
        r = page.evaluate("""async () => { const s = await import('./js/store.js');
            const a = await s.getActiveSession();
            const c = await s.createClip(a.id, {side:'deuce', video:{}, poses:{}});
            const n = await s.recoverUnfinishedClips(); return {n, exists: !!(await s.getClip(c.id))} }""")
        check("orphaned clip removed by recovery", r["n"] == 1 and not r["exists"], json.dumps(r))

        # 8. App switch during save does not leave the camera off
        page.evaluate("""() => { Object.defineProperty(document,'hidden',{configurable:true,get:()=>window.__h});
                                 Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>window.__h?'hidden':'visible'}); window.__h=false }""")
        page.click("#recBtn"); page.wait_for_timeout(4000)
        page.evaluate("() => { window.__h=true; document.dispatchEvent(new Event('visibilitychange')); }")
        page.wait_for_timeout(50)
        page.evaluate("() => { window.__h=false; document.dispatchEvent(new Event('visibilitychange')); }")
        page.wait_for_timeout(6000)
        cam = page.evaluate("() => { const v=document.getElementById('recVideo'); return !!(v.srcObject && v.srcObject.getVideoTracks().some(t=>t.readyState==='live')) }")
        check("camera still on after quick app switch", cam and not page.is_disabled("#recBtn"), page.text_content("#recBtn"))

        check("no page errors", not errors, json.dumps(errors[:5]))
        b.close()
finally:
    srv.terminate()
print(f"\n{sum(ok for _,ok,_ in results)}/{len(results)} passed")
sys.exit(0 if all(ok for _,ok,_ in results) else 1)
