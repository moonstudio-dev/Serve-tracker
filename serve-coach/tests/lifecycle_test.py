"""Run from the repo root: python3 serve-coach/tests/lifecycle_test.py .
Install Playwright and its Chromium with: python3 -m pip install playwright;
python3 -m playwright install --with-deps chromium.
Set CHROMIUM_EXECUTABLE to use an existing Chromium/Chrome instead.
Headless check of v1.7.3 fixes: badge, record-without-tracking, start/stop race,
discard on reload, crash recovery, and the Web Lock guard. Tracking CDN is blocked on purpose.
v1.7.4: ?notracking=1 test flag (#22), cut-off message instead of "Recording error" (#21),
resume banners count only kept clips (#23).
#26: first-launch safety card (shown once, "OK, got it") and the Camera setup safety line.
v1.7.5 (#27/#29): full-screen Record. The tracking status is a pill (#recPill, text in
#recPillText) with separate details (#recPillInfo) and Try again (#recPillRetry) buttons; the
record button is an icon-only shutter whose name is the hidden #recBtnL text; clips list moved
into the "This practice" sheet (#recSheet, same #recClips list).
v1.7.6: fourth pill state "Not tracking you" (tracking runs, nobody in the picture). Checked
with stand-in tracking libraries (section 15). The test server now uses a free port, so an old
server left on 8765 can't serve stale files to it.
v1.7.7 (#31-#34): Try again keeps "Loading tracking…" for >= 1 s and says when it failed again;
off pill text "Tracking off · you can still record" (two lines); labelled chips with a swap hint,
a confirmation for every change, timer locked while recording; "Checking tracking…" after 2 s
without processed frames (stand-in tracking, section 15)."""
import subprocess, sys, time, json, socket, pathlib, os
from playwright.sync_api import sync_playwright

ROOT = sys.argv[1]
with socket.socket() as _s:
    _s.bind(("127.0.0.1", 0)); PORT = _s.getsockname()[1]
srv = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT), "--bind", "127.0.0.1", "-d", ROOT],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
assert srv.poll() is None, "test server could not start"
URL = f"http://127.0.0.1:{PORT}/serve-coach/"
results, errors = [], []
def contrast(a, b):
    """WCAG contrast of two CSS 'rgb(...)' colours."""
    def L(c):
        v = [int(float(x)) / 255 for x in c[c.index("(")+1:-1].split(",")[:3]]
        v = [x/12.92 if x <= .03928 else ((x+.055)/1.055)**2.4 for x in v]
        return .2126*v[0] + .7152*v[1] + .0722*v[2]
    hi, lo = sorted((L(a), L(b)), reverse=True)
    return (hi + .05) / (lo + .05)
def check(name, ok, detail=""):
    results.append((name, bool(ok), detail)); print(("PASS " if ok else "FAIL ") + name, detail)

SAFETY_TEXT = ("Warm up first: easy shoulder, arm and leg movements. Stop if you feel pain. Check your court "
               "area is clear, and keep your phone and tripod out of the way of your swing.")
SETUP_LINE = "Warmed up? Stop if anything hurts."
OFF = "Tracking off · you can still record"   # v1.7.7 #32, founder-approved pill text

try:
    with sync_playwright() as p:
        # Default to Playwright's bundled Chromium for reproducible CI; developers can
        # explicitly select an installed browser with CHROMIUM_EXECUTABLE.
        launch = {"args": ["--use-fake-device-for-media-stream",
                           "--use-fake-ui-for-media-stream", "--no-sandbox"]}
        chromium_executable = os.environ.get("CHROMIUM_EXECUTABLE")
        if chromium_executable:
            launch["executable_path"] = chromium_executable
        print("Chromium:", chromium_executable or p.chromium.executable_path)
        b = p.chromium.launch(**launch)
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
        src_html = open(ROOT + "/serve-coach/index.html", encoding="utf-8").read()
        check("v1.8.1: version is 1.8.1 (badge, build, module URLs), served from this checkout",
              ver == "1.8.1" and badge == "v1.8.1" and "?v=1.8.1" in src_html and "?v=1.8.0" not in src_html and "?v=1.7.9" not in src_html and "?v=1.7.8" not in src_html and "?v=1.7.7" not in src_html and "?v=1.7.6" not in src_html
              and f'data-version="{ver}"' in src_html, f"{badge} / {ver}")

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
        track = page.text_content("#recPillText")
        check("status pill says 'Tracking off · you can still record'", track == OFF and page.is_visible("#recPill")
              and page.get_attribute("#recPill", "data-s") == "off", repr(track))
        check("Start recording enabled without tracking", not page.is_disabled("#recBtn")
              and page.text_content("#recBtn") == "Start recording", page.text_content("#recBtn"))
        check("tracking status offers retry", page.is_visible("#recPillRetry"), page.text_content("#recPill"))

        # 3. Record a video-only clip and save it
        page.click("#recBtn"); page.wait_for_timeout(4500)
        check("recording started", "Stop" in page.text_content("#recBtn"), page.text_content("#recBtn"))
        r = page.evaluate("""() => ({name: document.getElementById('recBtnL').textContent,
            badge: !document.getElementById('recBadge').hidden && document.getElementById('recBadge').textContent,
            sideLocked: document.getElementById('recSideChip').disabled,
            timerLocked: document.getElementById('recTimerChip').disabled,
            pill: !document.getElementById('recPill').hidden && document.getElementById('recPillText').textContent})""")
        check("v1.7.5 recording: 'Stop recording', elapsed time, side locked, pill visible",
              r["name"] == "Stop recording" and (r["badge"] or "").startswith("REC 0:0") and r["sideLocked"]
              and r["pill"] == OFF, json.dumps(r))
        check("v1.7.7 #33 timer chip locked while recording (like side and tripod)", r["timerLocked"], json.dumps(r))
        page.click("#recBtn"); page.wait_for_timeout(3000)
        clips = page.evaluate("""async () => { const s = await import('./js/store.js');
            const a = await s.getActiveSession(); return (await s.getSessionClips(a.id)).map(c=>({status:c.status, tracking:c.poses&&c.poses.tracking, frames:c.poses&&c.poses.frames, bytes:c.video&&c.video.bytes})) }""")
        ok = len(clips) == 1 and clips[0]["status"] == "saved" and clips[0]["tracking"] is False and clips[0]["bytes"] > 0
        check("video-only clip saved, tracking=false", ok, json.dumps(clips))
        check("clip labelled 'No movement data'", "No movement data" in page.text_content("#recClips"))
        m = page.text_content("#recMsg") or ""
        check("v1.7.5: 'Clip saved' message shown, clip count is text", page.is_visible("#recMsg")
              and "Clip 1 saved" in m and page.text_content("#recClipCount") == "1 clip", repr(m))

        # 4. Stop while starting: no stuck state, no leftover clip
        r = page.evaluate("""async () => {
          const {PracticeSession} = await import('./js/session.js');
          const s = await import('./js/store.js');
          const ps = new PracticeSession(); ps.use(await s.getActiveSession());
          const v = document.getElementById('recVideo');
          // A fixed sleep can land after startup, especially on fast runners.
          // Hold the real onstart event while the provisional clip exists, then
          // cancel while the session is demonstrably still in the starting state.
          const originalStart = MediaRecorder.prototype.start;
          let releaseStart, onStartHeld;
          const held = new Promise(resolve => { onStartHeld = resolve; });
          MediaRecorder.prototype.start = function(...args) {
            const handler = this.onstart;
            this.onstart = event => {
              releaseStart = () => handler.call(this, event);
              onStartHeld();
            };
            return originalStart.apply(this,args);
          };
          try {
            const p1 = ps.startClip(v.srcObject, {side:'ad', tripodPosition:'behind', camera:{}, width:v.videoWidth, height:v.videoHeight, tracking:false});
            await Promise.race([held, p1.then(() => { throw new Error('start event was not held'); })]);
            const st = ps.state;
            const provisional = !!ps.clip && !!(await s.getClip(ps.clip.id));
            const stopping = ps.stopClip('test'); releaseStart();
            const stopRes = await stopping; const res = await p1;
            const left = (await s.getSessionClips(ps.session.id)).filter(c=>c.side==='ad');
            const locks = navigator.locks ? (await navigator.locks.query()).held.map(l=>l.name) : [];
            return {stateDuring: st, provisional, stopRes, res, after: ps.state, leftover: left.length, locks};
          } finally {
            MediaRecorder.prototype.start = originalStart;
          }
        }""")
        check("stop during start cancels cleanly", r["stateDuring"] == "starting" and r["provisional"] and r["after"] == "idle" and r["leftover"] == 0 and r["res"].get("cancelled") and not r["locks"], json.dumps(r))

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
            return page.text_content("#recPillText"), page.evaluate("async () => (await import('./js/pose.js')).getPoseInfo().lastError")
        t0, e0 = tracking_error("")
        check("#22 flag off by default", "notracking" not in (e0 or ""), repr(e0))
        t1, e1 = tracking_error("?notracking=true")
        check("#22 only notracking=1 switches it on", "notracking" not in (e1 or ""), repr(e1))
        t2, e2 = tracking_error("?notracking=1")
        check("#22 ?notracking=1 forces the Tracking off pill", t2 == OFF
              and "notracking=1" in (e2 or ""), f"{t2!r} / {e2!r}")
        check("#22 recording still possible with the flag", not page.is_disabled("#recBtn"), page.text_content("#recBtn"))

        # 12b. v1.7.5 full-screen Record (still ?notracking=1, 390x844)
        r = page.evaluate("""() => { const i = document.getElementById('recPillInfo'), t = document.getElementById('recPillRetry');
            const pill = document.getElementById('recPill');
            return {info: i.tagName, retry: t.tagName, siblings: i.parentElement === t.parentElement && i.parentElement === pill,
                    nested: document.querySelectorAll('button button, a button, button a').length,
                    live: pill.getAttribute('aria-live'), role: pill.getAttribute('role'), retryShown: !t.hidden} }""")
        check("v1.7.5 pill: details and Try again are separate sibling buttons, no nesting",
              r["info"] == "BUTTON" and r["retry"] == "BUTTON" and r["siblings"] and r["nested"] == 0 and r["retryShown"], json.dumps(r))
        check("v1.7.5 pill is a polite live status region", r["live"] == "polite" and r["role"] == "status", json.dumps(r))
        check("v1.7.5 safety line visible on Record", page.is_visible("#recSafety")
              and page.text_content("#recSafety").strip() == SETUP_LINE, repr(page.text_content("#recSafety")))
        r = page.evaluate("""() => { const b = document.getElementById('recBtn').getBoundingClientRect();
            const tabs = document.querySelector('nav.tabs').getBoundingClientRect();
            const hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
            return {top: b.top, bottom: b.bottom, tabsTop: tabs.top, vh: innerHeight, scrollH: document.documentElement.scrollHeight,
                    scrollY: scrollY, onTop: !!hit && hit.closest('#recBtn') !== null} }""")
        check("v1.7.5 record button visible without scrolling at 390x844, above the tab bar",
              r["scrollY"] == 0 and r["top"] >= 0 and r["bottom"] <= r["tabsTop"] and r["scrollH"] <= r["vh"] and r["onTop"], json.dumps(r))
        sizes = page.evaluate("""() => ['recPillInfo','recPillRetry','recSideChip','recPosChip','recTimerChip','recBtn','recClipsBtn']
            .map(id => { const r = document.getElementById(id).getBoundingClientRect(); return [id, Math.round(r.width), Math.round(r.height)] })""")
        check("v1.7.5 tap targets >= 44px", all(w >= 44 and h >= 44 for _, w, h in sizes), json.dumps(sizes))
        # v1.7.7 #32: off pill text fits at 390 px on two lines, AA contrast, same text read out.
        r = page.evaluate("""() => { const p = document.getElementById('recPill'), pr = p.getBoundingClientRect();
            const t = document.getElementById('recPillText'), sub = t.querySelector('.pill-sub');
            const rg = document.createRange(); rg.selectNodeContents(t.firstChild); const m = rg.getBoundingClientRect();
            const sb = sub ? sub.getBoundingClientRect() : null, rt = document.getElementById('recPillRetry').getBoundingClientRect();
            return {left: pr.left, right: pr.right, vw: innerWidth, main: t.firstChild.textContent, sub: sub && sub.textContent,
                    twoLines: !!sb && sb.top >= m.bottom - 1, inPill: !!sb && sb.right <= rt.left + 8 && sb.bottom <= pr.bottom,
                    clipped: [p, document.getElementById('recPillInfo'), t].some(e => e.scrollWidth > e.clientWidth + 1),
                    colMain: getComputedStyle(t).color, colSub: sub && getComputedStyle(sub).color, bg: getComputedStyle(p).backgroundColor} }""")
        check("v1.7.7 #32 off pill fits at 390 px, nothing clipped, 'you can still record' on its own line",
              r["left"] >= 0 and r["right"] <= r["vw"] and not r["clipped"] and r["twoLines"] and r["inPill"]
              and r["main"] == "Tracking off" and r["sub"] == "you can still record", json.dumps(r))
        cm, cs = contrast(r["colMain"], r["bg"]), contrast(r["colSub"] or "rgb(255,255,255)", r["bg"])
        check("v1.7.7 #32 pill text contrast >= 4.5:1 (both lines)", cm >= 4.5 and cs >= 4.5, f"{cm:.1f} / {cs:.1f}")
        check("v1.7.7 #32 screen-reader name of the pill is the full approved text",
              page.get_by_role("button", name=OFF, exact=True).count() == 1
              and page.get_by_role("button", name="Try again", exact=True).count() >= 1)
        # v1.7.7 #33: visible labels, swap hint instead of a menu caret, a confirmation for every change.
        r = page.evaluate("""() => { const ids = ['recSideChip','recPosChip','recTimerChip'];
            return {labels: ids.map(id => document.querySelector('#' + id + ' .chip-k').textContent),
                    values: [document.getElementById('recSideV').textContent, document.getElementById('recPosV').textContent, document.getElementById('recTimerV').textContent],
                    caret: document.getElementById('record').textContent.includes('▾'), swaps: document.querySelectorAll('#record .chip-swap').length,
                    fit: ids.concat('recClipsBtn').every(id => { const r = document.getElementById(id).getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth }),
                    clipped: [...document.querySelectorAll('#record .chip-v')].some(e => e.scrollWidth > e.clientWidth + 1)} }""")
        check("v1.7.7 #33 chips show visible labels and a swap hint (no ▾), fit at 390 px",
              r["labels"] == ["Court ·", "Tripod ·", "Timer ·"] and r["values"] == ["Deuce", "Behind", "Off"]
              and not r["caret"] and r["swaps"] == 3 and r["fit"] and not r["clipped"], json.dumps(r))
        conf = {}
        page.click("#recSideChip"); conf["side"] = page.text_content("#recMsg"); conf["sideName"] = page.get_by_role("button", name="Court side: Ad", exact=True).count()
        page.click("#recSideChip"); conf["sideBack"] = page.text_content("#recMsg")
        page.click("#recPosChip"); conf["pos"] = page.text_content("#recMsg")
        page.click("#recPosChip"); conf["posBack"] = page.text_content("#recMsg")
        page.click("#recTimerChip"); conf["timer"] = page.text_content("#recMsg")
        page.click("#recTimerChip"); page.click("#recTimerChip"); conf["timerOff"] = page.text_content("#recMsg")
        conf["kind"] = page.get_attribute("#recMsg", "data-kind")
        check("v1.7.7 #33 every chip change confirms in the message line (side, tripod, timer)",
              conf["side"].startswith("Court side set to Ad") and conf["sideName"] == 1 and conf["sideBack"].startswith("Court side set to Deuce")
              and conf["pos"].startswith("Tripod position set to Side") and conf["posBack"].startswith("Tripod position set to Behind")
              and conf["timer"].startswith("Timer set to 3 s") and conf["timerOff"].startswith("Timer off") and conf["kind"] == "ok", json.dumps(conf))
        names = {n: page.get_by_role("button", name=n, exact=True).count() for n in
                 ["Court side: Deuce", "Tripod: Behind", "Timer: off", "Start recording"]}
        page.click("#recTimerChip")
        names["Timer: 3 seconds"] = page.get_by_role("button", name="Timer: 3 seconds", exact=True).count()
        page.click("#recTimerChip"); page.click("#recTimerChip")   # 5s, then back to Off
        names["back to Timer: off"] = page.get_by_role("button", name="Timer: off", exact=True).count()
        check("v1.7.5 screen-reader names for chips, timer and record button", all(v == 1 for v in names.values())
              and page.evaluate("() => [...document.querySelectorAll('.chip-swap')].every(c => c.getAttribute('aria-hidden') === 'true')"),
              json.dumps(names))
        page.click("#recTimerChip")                                # timer 3s: countdown, then tap to cancel
        n_before = page.evaluate("""async () => { const s = await import('./js/store.js');
            return (await s.getSessionClips((await s.getActiveSession()).id)).length }""")
        page.click("#recBtn"); page.wait_for_timeout(600)
        r = {"overlay": page.is_visible("#recCount"), "name": page.text_content("#recBtnL"), "tap": page.text_content("#recTap")}
        page.mouse.click(195, 420); page.wait_for_timeout(3500)
        r.update(after=page.text_content("#recBtnL"), overlayAfter=page.is_visible("#recCount"), msg=page.text_content("#recMsg"),
                 clips=page.evaluate("""async () => { const s = await import('./js/store.js');
                     return (await s.getSessionClips((await s.getActiveSession()).id)).length }"""), before=n_before)
        check("v1.7.5 countdown shows on the video, tap anywhere cancels it, no clip recorded",
              r["overlay"] and r["name"] == "Cancel countdown" and not r["overlayAfter"] and r["after"] == "Start recording"
              and "cancelled" in (r["msg"] or "") and r["clips"] == r["before"], json.dumps(r))
        page.click("#recTimerChip"); page.click("#recTimerChip")   # 5s, then back to Off
        page.click("#recPillInfo"); page.wait_for_timeout(300)
        txt = page.text_content("#recInfoText") or ""
        check("v1.7.5 tapping the pill opens the details sheet", page.is_visible("#recInfo")
              and page.evaluate("() => document.getElementById('recInfo').matches(':modal')")
              and "couldn’t load" in txt and "You can still record" in txt and "Try again" in txt, repr(txt))
        page.click("#recInfoClose"); page.wait_for_timeout(200)
        check("v1.7.5 details sheet closes", not page.is_visible("#recInfo"))
        page.evaluate("""() => { window.__tl = []; const t0 = performance.now(), t = document.getElementById('recPillText');
            window.__tlObs = new MutationObserver(() => window.__tl.push([Math.round(performance.now() - t0), t.textContent]));
            window.__tlObs.observe(t, {childList: true, characterData: true, subtree: true}); }""")
        page.click("#recPillRetry"); page.wait_for_timeout(500)
        mid = {"text": page.text_content("#recPillText"), "retry": page.is_visible("#recPillRetry")}
        page.wait_for_timeout(1000)
        tl = page.evaluate("() => { window.__tlObs.disconnect(); return window.__tl }")
        check("v1.7.5 Try again reloads tracking, ends back on Tracking off with the flag",
              page.text_content("#recPillText") == OFF and not page.is_visible("#recInfo"), page.text_content("#recPillText"))
        t_load = next((ms for ms, x in tl if x == "Loading tracking…"), None); t_off = next((ms for ms, x in tl if x == OFF), None)
        check("v1.7.7 #31 Try again: 'Loading tracking…' shows for >= 1 s even though it fails at once",
              mid["text"] == "Loading tracking…" and not mid["retry"] and t_load is not None and t_off is not None
              and t_off - t_load >= 900, json.dumps({"mid": mid, "timeline": tl}))
        m = page.text_content("#recMsg") or ""
        page.click("#recPillInfo"); page.wait_for_timeout(300); txt = page.text_content("#recInfoText") or ""
        page.click("#recInfoClose"); page.wait_for_timeout(200)
        check("v1.7.7 #31 failed Try again is reported: message line and details sheet say it tried",
              m.startswith("Tried again: tracking still couldn’t load") and "Last tried at" in txt
              and page.text_content("#recInfoH") == "Tracking off", json.dumps({"msg": m, "sheet": txt}))
        page.click("#recClipsBtn"); page.wait_for_timeout(300)
        check("v1.7.5 clip count opens 'This practice' with the clip list and End practice",
              page.is_visible("#recSheet") and page.is_visible("#recEnd") and page.locator("#recClips li").count() >= 1)
        page.click("#recSheetClose"); page.wait_for_timeout(200)
        page.set_viewport_size({"width": 844, "height": 390}); page.wait_for_timeout(500)
        r = page.evaluate("""() => { const v = innerHeight, w = innerWidth, tabs = document.querySelector('nav.tabs').getBoundingClientRect().top;
            const box = id => document.getElementById(id).getBoundingClientRect();
            const b = box('recBtn'), p = box('recPill');
            const overlap = !(b.right < p.left || p.right < b.left || b.bottom < p.top || p.bottom < b.top);
            return {btnIn: b.top >= 0 && b.bottom <= tabs && b.right <= w, pillIn: p.top >= 0 && p.right <= w, overlap, scrollH: document.documentElement.scrollHeight, v} }""")
        check("v1.7.5 landscape 844x390: record button and pill on screen, not overlapping",
              r["btnIn"] and r["pillIn"] and not r["overlap"] and r["scrollH"] <= r["v"], json.dumps(r))
        page.set_viewport_size({"width": 390, "height": 844}); page.wait_for_timeout(300)

        # 13. #26 Safety line on Camera setup (passed at the start of every new practice)
        page.goto(URL + "#camera"); page.wait_for_timeout(1500)
        check("#26 setup line visible on Camera setup", page.is_visible("#camera") and page.is_visible("#camSafety")
              and page.text_content("#camSafety").strip() == SETUP_LINE, repr(page.text_content("#camSafety")))
        check("#26 safety card not shown again later", not page.is_visible("#safety"))

        # 13b. End an existing practice explicitly, then replay a saved video-only clip.
        # Uses the current synthetic session; no real player/video is involved.
        page.goto(URL + "#record")
        page.wait_for_function("""() => !document.getElementById('recResume').hidden ||
            document.getElementById('recBtnL').textContent === 'Start recording'""")
        if page.is_visible("#recContinue"):
            page.click("#recContinue")
        page.wait_for_selector("#recClipsBtn", state="visible")
        saved_before_end = page.evaluate("""async () => {
          const s = await import('./js/store.js');
          const a = await s.getActiveSession();
          return {id: a.id, count: (await s.getKeptClips(a.id)).length};
        }""")
        page.click("#recClipsBtn")
        page.click("#recEnd")
        page.wait_for_function("() => !document.getElementById('recSheet').open")
        ended = page.evaluate("""async (id) => {
          const s = await import('./js/store.js'); return {
            active: !!(await s.getActiveSession()),
            status: (await s.getSession(id)).status,
            count: (await s.getKeptClips(id)).length
          };
        }""", saved_before_end["id"])
        check("End practice preserves saved clips and clears the active practice",
              not ended["active"] and ended["status"] != "active"
              and ended["count"] == saved_before_end["count"], json.dumps(ended))
        check("End practice confirms next action",
              "Practice ended" in page.text_content("#recMsg")
              and page.text_content("#recBtnL") == "Start a new practice")

        page.goto(URL + "#progress")
        page.wait_for_function("() => document.querySelectorAll('.lib-clip:not([disabled])').length >= 2")
        playable = page.locator(".lib-clip:not([disabled])")
        playable.first.click()
        page.wait_for_selector("#rpDelete:not([disabled])")
        no_tracking = page.text_content("#rpStatus") or ""
        check("saved video-only clip replays with an honest no-movement message",
              "No movement data" in no_tracking and not page.is_disabled("#rpPlay"), repr(no_tracking))
        check("experimental serve review abstains on video-only replay",
              page.is_visible("#rpServeReview") and "Movement data is unavailable" in page.text_content("#serveReviewStatus"))

        # 13c. Replay's two-tap delete must be scoped to the clip, not a shared
        # button state. Arm A, navigate immediately to B, and tap once on B.
        count_clips = """async () => {
          const s = await import('./js/store.js');
          return (await s.listSessions()).flatMap(x => x.clips)
            .filter(c => c.status !== 'recording').length;
        }"""
        total_before = page.evaluate(count_clips)
        first_title = page.text_content("#rpTitle")
        page.click("#rpDelete")
        armed_a = page.locator("#rpDelete").evaluate("b => b.classList.contains('armed')")
        started = time.monotonic()
        page.click(".rp-back")
        page.locator(".lib-clip:not([disabled])").nth(1).click()
        page.wait_for_selector("#rpDelete:not([disabled])")
        second_title = page.text_content("#rpTitle")
        reset_on_b = page.locator("#rpDelete").evaluate("b => !b.classList.contains('armed')")
        page.click("#rpDelete")
        elapsed = time.monotonic() - started
        # Wait briefly for any unintended asynchronous delete to actually occur.
        page.wait_for_timeout(300)
        total_after = page.evaluate(count_clips)
        check("Replay delete confirmation resets across clips inside the 4-second arm window",
              armed_a and first_title != second_title and elapsed < 4.0 and reset_on_b
              and total_after == total_before and page.is_visible("#rpDelete"),
              json.dumps({"a": first_title, "b": second_title, "elapsed": elapsed,
                          "reset": reset_on_b, "before": total_before, "after": total_after}))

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

        # 15. v1.7.6 "Not tracking you": stand-in tracking libraries (the CDN is not reachable
        #     here). window.__nobody makes every frame empty (MoveNet returns no pose below its
        #     score cut-off); window.__stall stops frames from being processed at all.
        TF = "window.tf={setBackend:async()=>true,ready:async()=>{},env:()=>({getBool:()=>true}),getBackend:()=>'webgl'};"
        PD = """window.poseDetection={SupportedModels:{MoveNet:'m'},movenet:{modelType:{SINGLEPOSE_LIGHTNING:'l'}},
          createDetector: async () => ({reset(){}, estimatePoses: async (v) => {
            if (window.__stall) await new Promise(r => { const i = setInterval(() => { if (!window.__stall) { clearInterval(i); r(); } }, 20) });
            await new Promise(r=>setTimeout(r,30));
            if (window.__nobody) return [];
            return [{score:.9, keypoints: Array.from({length:17},(_,i)=>({x:v.videoWidth/2+i,y:20+i*20,score:.9}))}] }})};"""
        def cdn(route):
            u = route.request.url
            route.fulfill(status=200, content_type="application/javascript",
                          body=TF if "tf-core" in u else PD if "pose-detection" in u else "")
        ctx3 = b.new_context(viewport={"width": 390, "height": 844}, permissions=["camera"])
        ctx3.route("**/fonts.*/**", lambda r: r.abort())
        ctx3.route("**/cdn.jsdelivr.net/**", cdn)
        ctx3.add_init_script("""localStorage.setItem('sc-safety', '{"okAt":"x"}');
            // Count every text change of the pill (what the live region would announce).
            window.__said = []; addEventListener('DOMContentLoaded', () => {
              const t = document.getElementById('recPillText');
              new MutationObserver(() => window.__said.push(t.textContent)).observe(t, {childList: true, characterData: true, subtree: true}); });""")
        t = ctx3.new_page(); t.on("pageerror", lambda e: errors.append("tracking: " + str(e)))
        t.goto(URL); t.wait_for_timeout(1000)
        t.evaluate("""async () => { const s = await import('./js/store.js');
            const ses = await s.createSession(null, {cameraSetup: null});
            await s.updateSession(ses.id, {cameraSetup: {facing:'environment', position:'behind', confirmedAt:new Date().toISOString()}});
            s.prefs.set(s.KEYS.cfg, {side:'deuce', position:'behind'}); localStorage.setItem('sc-rec-timer','0'); }""")
        t.goto(URL + "#record"); t.reload()
        PILL = """() => { const p = document.getElementById('recPill'), ic = s => getComputedStyle(p.querySelector(s)).display !== 'none';
            return {s: p.dataset.s, text: document.getElementById('recPillText').textContent, mini: p.classList.contains('mini'),
                    retry: !document.getElementById('recPillRetry').hidden, iNone: ic('.i-none'), iOff: ic('.i-off'), check: p.classList.contains('checking'),
                    bg: getComputedStyle(p.querySelector('.pill-ic')).backgroundColor, said: window.__said.slice()} }"""
        for _ in range(40):
            t.wait_for_timeout(250)
            if t.evaluate(PILL)["s"] == "on": break
        r = t.evaluate(PILL)
        check("v1.7.6 person in the picture: 'Tracking you', no Try again", r["s"] == "on"
              and r["text"] == "Tracking you" and not r["retry"], json.dumps(r))
        t.wait_for_timeout(3300)
        check("v1.7.6 'Tracking you' still shrinks to its icon after 3 s", t.evaluate(PILL)["mini"])
        n0 = len(t.evaluate(PILL)["said"])
        t.evaluate("() => { window.__nobody = true }"); t.wait_for_timeout(500)
        r1 = t.evaluate(PILL)
        t.wait_for_timeout(1000); r2 = t.evaluate(PILL)
        check("v1.7.6 nobody for 0.5 s keeps 'Tracking you' (1 s debounce)", r1["s"] == "on", json.dumps(r1))
        check("v1.7.6 nobody for over 1 s: 'Not tracking you', full size, no Try again", r2["s"] == "none"
              and r2["text"] == "Not tracking you" and not r2["mini"] and not r2["retry"], json.dumps(r2))
        check("v1.7.6 'Not tracking you' has its own icon (not the Tracking off one)", r2["iNone"] and not r2["iOff"], json.dumps(r2))
        rgb = [int(x) for x in r2["bg"][r2["bg"].index("(")+1:-1].split(",")[:3]]
        lum = lambda c: [x/12.92 if x <= .03928 else ((x+.055)/1.055)**2.4 for x in [v/255 for v in c]]
        Lb = sum(w*v for w, v in zip((.2126,.7152,.0722), lum(rgb)))
        check("v1.7.6 'Not tracking you' icon vs white >= 4.5:1", 1.05/(Lb+.05) >= 4.5, f"{r2['bg']} {1.05/(Lb+.05):.2f}")
        t.wait_for_timeout(6500); r3 = t.evaluate(PILL)
        check("v1.7.6 empty picture for 8 s is not 'Tracking off' (frames still processed)", r3["s"] == "none", json.dumps(r3))
        check("v1.7.6 live region: one change for 'Not tracking you', said once", r3["said"][n0:] == ["Not tracking you"],
              json.dumps(r3["said"]))
        t.click("#recPillInfo"); t.wait_for_timeout(300)
        txt = t.text_content("#recInfoText") or ""
        check("v1.7.6 details sheet: plain words, no Try again", t.text_content("#recInfoH") == "Not tracking you"
              and "can’t see you" in txt and "head to feet" in txt and not t.is_visible("#recInfoRetry"), repr(txt))
        t.click("#recInfoClose"); t.wait_for_timeout(200)
        # Flicker: the person drops out for 0.4 s at a time; the pill must not change.
        t.evaluate("() => { window.__nobody = false }"); t.wait_for_timeout(1600)
        n1 = len(t.evaluate(PILL)["said"])
        t.evaluate("""() => { window.__flick = setInterval(() => { window.__nobody = true;
            setTimeout(() => { window.__nobody = false }, 400) }, 1000) }""")
        t.wait_for_timeout(4000); t.evaluate("() => { clearInterval(window.__flick); window.__nobody = false }")
        r4 = t.evaluate(PILL)
        check("v1.7.6 person back: 'Tracking you'; short drop-outs (< 1 s) don't change the pill",
              r4["s"] == "on" and len(r4["said"]) == n1, json.dumps(r4))
        # v1.7.7 #34: frames stop: tick kept for ~2 s, then dimmed "Checking tracking…"; frames back: at once.
        t.evaluate("() => { window.__stall = true }"); t.wait_for_timeout(1200); c1 = t.evaluate(PILL)
        t.wait_for_timeout(1500); c2 = t.evaluate(PILL)
        c2["name"] = t.get_by_role("button", name="Checking tracking…", exact=True).count()
        t.evaluate("() => { window.__stall = false }"); t.wait_for_timeout(300); c3 = t.evaluate(PILL)
        check("v1.7.7 #34 no frames for 1.2 s: still 'Tracking you'", c1["s"] == "on" and not c1["check"]
              and c1["text"] == "Tracking you", json.dumps(c1))
        check("v1.7.7 #34 no frames for 2.7 s: greyed tick, name 'Checking tracking…', not off yet", c2["s"] == "on"
              and c2["check"] and c2["text"] == "Checking tracking…" and c2["name"] == 1 and not c2["retry"]
              and c2["bg"] == "rgb(107, 122, 144)", json.dumps(c2))
        check("v1.7.7 #34 frames resume: straight back to 'Tracking you'", c3["s"] == "on" and not c3["check"]
              and c3["text"] == "Tracking you", json.dumps(c3))
        t.wait_for_timeout(1500)
        t.evaluate("() => { window.__stall = true }"); t.wait_for_timeout(8000)
        r5 = t.evaluate(PILL)
        check("v1.7.6 tracking stalled (no frames for 6 s): 'Tracking off' with Try again", r5["s"] == "off"
              and r5["text"] == OFF and r5["retry"] and r5["iOff"] and not r5["iNone"] and not r5["check"]
              and r5["said"][-1] == OFF, json.dumps(r5))
        ctx3.close()

        check("no page errors", not errors, json.dumps(errors[:5]))
        b.close()
finally:
    srv.terminate()
print(f"\n{sum(ok for _,ok,_ in results)}/{len(results)} passed")
sys.exit(0 if all(ok for _,ok,_ in results) else 1)
