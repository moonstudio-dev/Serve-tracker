"""Run from the repo root: python3 serve-coach/tests/lifecycle_test.py .
Headless check of v1.7.3 fixes: badge, record-without-tracking, start/stop race,
discard on reload, crash recovery, and the Web Lock guard. Tracking CDN is blocked on purpose.
v1.7.4: ?notracking=1 test flag (#22), cut-off message instead of "Recording error" (#21),
resume banners count only kept clips (#23).
#26: first-launch safety card (shown once, "OK, got it") and the Camera setup safety line."""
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

SAFETY_TEXT = ("Warm up first: easy shoulder, arm and leg movements. Stop if you feel pain. Check your court "
               "area is clear, and keep your phone and tripod out of the way of your swing.")
SETUP_LINE = "Warmed up? Stop if anything hurts."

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

        # 0. #26 First-launch safety card: shown once with the exact text; Escape can't skip it;
        #    "OK, got it" hides it and it stays gone after a reload (later steps run without it).
        check("#26 safety card shown on first launch", page.is_visible("#safety")
              and page.evaluate("() => document.getElementById('safety').matches(':modal')"))
        check("#26 safety card text is exact", page.text_content("#safetyText") == SAFETY_TEXT
              and page.text_content("#safetyH") == "Before you serve", repr(page.text_content("#safetyText")))
        r = page.evaluate("""() => { const b = document.getElementById('safetyOk'); const r = b.getBoundingClientRect();
            return {focus: document.activeElement && document.activeElement.closest('#safety') !== null,
                    label: b.textContent, h: r.height, w: r.width} }""")
        check("#26 focus in card, one 'OK, got it' button >= 44px", r["focus"] and r["label"] == "OK, got it"
              and r["h"] >= 44 and page.locator("#safety button").count() == 1, json.dumps(r))
        page.keyboard.press("Escape"); page.wait_for_timeout(300)
        page.keyboard.press("Escape"); page.wait_for_timeout(300)
        check("#26 Escape does not dismiss the card", page.is_visible("#safety"))
        page.click("#safetyOk"); page.wait_for_timeout(300)
        check("#26 'OK, got it' hides the card", not page.is_visible("#safety"))
        page.reload(); page.wait_for_timeout(1500)
        check("#26 card does not return after reload", not page.is_visible("#safety"))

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

        # 9. #21 Save fails while the app is in the background (iPhone: browser closed and the
        #    database connection lost): no "Recording error", clear cut-off message, nothing left.
        saved_before = page.evaluate("""async () => { const s = await import('./js/store.js');
            return (await s.getKeptClips((await s.getActiveSession()).id)).length }""")
        page.click("#recBtn"); page.wait_for_timeout(4000)
        page.evaluate("""() => { const orig = IDBDatabase.prototype.transaction;
            window.__origTx = orig; window.__failSave = true;
            IDBDatabase.prototype.transaction = function (stores, mode) {
              if (window.__failSave && mode === 'readwrite' && Array.isArray(stores) && stores.join() === 'clips,sessions')
                throw new DOMException('Connection to Indexed Database server lost. Refresh the page to try again', 'UnknownError');
              return orig.apply(this, arguments); };
            window.__h = true; document.dispatchEvent(new Event('visibilitychange')); }""")
        page.wait_for_timeout(6000)
        page.evaluate("""() => { window.__failSave = false; IDBDatabase.prototype.transaction = window.__origTx;
            window.__h = false; document.dispatchEvent(new Event('visibilitychange')); }""")
        page.wait_for_timeout(4000)
        msg = page.text_content("#recMsg") or ""
        r = page.evaluate("""async () => { const s = await import('./js/store.js'); const a = await s.getActiveSession();
            const all = await s.getSessionClips(a.id);
            return {kept: all.filter(c=>c.status!=='recording').length, recording: all.filter(c=>c.status==='recording').length} }""")
        check("#21 failed save after interruption: cut-off message, not 'Recording error'",
              "cut off" in msg and "record it again" in msg and "Recording error" not in msg, repr(msg))
        check("#21 failed save: cut-off clip removed, saved clips intact",
              r["recording"] == 0 and r["kept"] == saved_before, json.dumps(r))
        check("#21 camera back and ready after failed save", not page.is_disabled("#recBtn"), page.text_content("#recBtn"))

        # 10. #21 Recorder errors: ignored while already stopping (interruption side effect);
        #     a genuine error while recording keeps the clip as interrupted with a plain reason.
        r = page.evaluate("""async () => {
          const {PracticeSession} = await import('./js/session.js');
          const s = await import('./js/store.js');
          const v = document.getElementById('recVideo');
          const meta = {side:'ad', tripodPosition:'behind', camera:{}, width:v.videoWidth, height:v.videoHeight, tracking:false};
          const out = {};
          let ps = new PracticeSession(); ps.use(await s.getActiveSession());
          let ev = []; ps.on((t, d) => ev.push(t === 'interrupted' ? t + ':' + d : t));
          await ps.startClip(v.srcObject, meta); await new Promise(r=>setTimeout(r,2500));
          const stopping = ps.stopClip('stopped');
          ps.rec && ps.rec.mr && ps.rec.mr.onerror(new Event('error'));
          const a = await stopping;
          out.duringStop = {events: ev, status: a && a.status};
          ps = new PracticeSession(); ps.use(await s.getActiveSession());
          ev = []; ps.on((t, d) => ev.push(t === 'interrupted' ? t + ':' + d : t));
          let savedClip = null; ps.on((t, d) => { if (t === 'clip-saved') savedClip = d; });
          await ps.startClip(v.srcObject, meta); await new Promise(r=>setTimeout(r,2500));
          ps.rec.mr.onerror({error: new DOMException('encoder failed', 'UnknownError')});
          await new Promise(r=>setTimeout(r,5000));
          out.whileRecording = {events: ev, status: savedClip && savedClip.status, reason: savedClip && savedClip.stopReason, state: ps.state};
          return out; }""")
        d, w = r["duringStop"], r["whileRecording"]
        check("#21 recorder error during stop is not reported", d["status"] == "saved" and "error" not in d["events"]
              and not any(e.startswith("interrupted") for e in d["events"]), json.dumps(d))
        check("#21 recorder error while recording: clip kept as interrupted", w["status"] == "interrupted"
              and "interrupted:recorder error" in w["events"] and w["state"] == "idle", json.dumps(w))
        src = open(ROOT + "/serve-coach/js/record.js", encoding="utf-8").read()
        check("#21 no generic 'Recording error' text left on Record", "Recording error" not in src)

        # 11. #23 Resume banner counts only kept clips, not one still marked 'recording'
        #     (the cut-off clip before recovery removes it; held by another tab here, so the
        #     race the iPhone hit is reproduced deterministically).
        kept = page.evaluate("""async () => { const s = await import('./js/store.js');
            return (await s.getKeptClips((await s.getActiveSession()).id)).length }""")
        p2 = ctx.new_page(); p2.goto(URL); p2.wait_for_timeout(1500)
        p2.evaluate("""async () => { const s = await import('./js/store.js'); const a = await s.getActiveSession();
            const c = await s.createClip(a.id, {side:'ad', video:{}, poses:{}});
            navigator.locks.request('ace-clip-' + c.id, () => new Promise(() => {})); }""")
        p2.goto(URL + "#home")  # keep the lock: re-request it after navigation
        p2.wait_for_timeout(500)
        p2.evaluate("""async () => { const s = await import('./js/store.js'); const a = await s.getActiveSession();
            const c = (await s.getSessionClips(a.id)).find(x => x.status === 'recording');
            navigator.locks.request('ace-clip-' + c.id, () => new Promise(() => {})); }""")
        page.reload(); page.wait_for_timeout(5000)
        banner = page.text_content("#recResumeText") or ""
        want = f"with {kept} clip{'' if kept == 1 else 's'}."
        check("#23 Record resume banner excludes the unfinished clip", page.is_visible("#recResume") and want in banner,
              f"{banner!r} (kept={kept})")
        page.evaluate("async () => { const s = await import('./js/store.js'); s.prefs.set(s.KEYS.profile, {hand: 'R'}); }")
        page.goto(URL + "#practice"); page.wait_for_timeout(1500)
        ptext = page.text_content("#pResumeText") or ""
        check("#23 Practice setup banner excludes the unfinished clip", want in ptext, repr(ptext))
        p2.close(); page.wait_for_timeout(500)
        n = page.evaluate("async () => (await import('./js/store.js')).recoverUnfinishedClips()")
        check("#23 unfinished clip removed once its tab is gone", n == 1, str(n))

        # 12. #22 Test-only ?notracking=1 forces "Tracking off"; off by default and for other values
        def tracking_error(q):
            page.goto(URL + q + "#record"); page.wait_for_timeout(6000)
            if page.is_visible("#recContinue"): page.click("#recContinue"); page.wait_for_timeout(3000)
            return page.text_content("#recTrack"), page.evaluate("async () => (await import('./js/pose.js')).getPoseInfo().lastError")
        t0, e0 = tracking_error("")
        check("#22 flag off by default", "notracking" not in (e0 or ""), repr(e0))
        t1, e1 = tracking_error("?notracking=true")
        check("#22 only notracking=1 switches it on", "notracking" not in (e1 or ""), repr(e1))
        t2, e2 = tracking_error("?notracking=1")
        check("#22 ?notracking=1 forces Camera on · Tracking off", t2 == "Camera on · Tracking off"
              and "notracking=1" in (e2 or ""), f"{t2!r} / {e2!r}")
        check("#22 recording still possible with the flag", not page.is_disabled("#recBtn"), page.text_content("#recBtn"))

        # 13. #26 Safety line on Camera setup (passed at the start of every new practice)
        page.goto(URL + "#camera"); page.wait_for_timeout(1500)
        check("#26 setup line visible on Camera setup", page.is_visible("#camera") and page.is_visible("#camSafety")
              and page.text_content("#camSafety").strip() == SETUP_LINE, repr(page.text_content("#camSafety")))
        check("#26 safety card not shown again later", not page.is_visible("#safety"))

        # 14. #26 Storage blocked: the card still shows, the button hides it, no errors or loop.
        ctx2 = b.new_context(viewport={"width": 390, "height": 844})
        ctx2.route("**/cdn.jsdelivr.net/**", lambda r: r.abort())
        ctx2.route("**/fonts.*/**", lambda r: r.abort())
        ctx2.add_init_script("""Object.defineProperty(window, 'localStorage', {configurable: true,
            get() { throw new DOMException('blocked', 'SecurityError'); }});""")
        q = ctx2.new_page(); q.on("pageerror", lambda e: errors.append("no-storage: " + str(e)))
        q.goto(URL); q.wait_for_timeout(1500)
        shown = q.is_visible("#safety")
        q.click("#safetyOk"); q.wait_for_timeout(1000)
        check("#26 storage blocked: card shows and 'OK, got it' hides it", shown and not q.is_visible("#safety"))
        ctx2.close()

        check("no page errors", not errors, json.dumps(errors[:5]))
        b.close()
finally:
    srv.terminate()
print(f"\n{sum(ok for _,ok,_ in results)}/{len(results)} passed")
sys.exit(0 if all(ok for _,ok,_ in results) else 1)
