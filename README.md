# Ace.Tennis 🎾

**A tennis serve practice app that runs in your phone's browser.** Put your phone on a tripod, record your serves, and replay them with your body's movement tracked on screen, so you can see what your serve is really doing.

**[▶ Try the live demo](https://moonstudio-dev.github.io/Serve-tracker/serve-coach/)** (best on a phone)

<img src="docs/screenshot.png" alt="Ace.Tennis home screen: Ready to serve? Start a practice, with the five steps from setup to recording" width="300">

## What it does
1. **Practice setup:** choose your serving hand and court side.
2. **Camera setup:** a guided tripod and phone placement, so every session is filmed the same way.
3. **Readiness check:** checks the picture before you start recording.
4. **Record your serves:** with live pose tracking (a skeleton overlay) and a countdown timer.
5. **Replay and Progress:** slow-motion replay (½ and ¼ speed) with the tracked skeleton, side-by-side toss, trophy and finish positions next to a coach reference, coaching insights, practice history and notes.

## Privacy by design
- **No account and no cloud.** Recordings and practice data are stored only on the phone that made them (IndexedDB and localStorage).
- Nobody else, including the developer, can see a user's sessions.
- Users can save their videos and back up their practice data themselves.

## How it works
| Piece | Tech |
|---|---|
| Pose tracking | TensorFlow.js + MoveNet, run on the device (WebGL, with WASM fallback on some Android phones) |
| Camera and recording | `getUserMedia` + `MediaRecorder` in the browser, no install needed |
| Storage | IndexedDB for video, localStorage for settings and notes |
| App | Plain HTML, CSS and JavaScript modules, with no framework and no build step |

Tested on iPhone (Safari), Android (Chrome) and desktop Chrome.

## Project status
Working MVP in user testing. The analysis features (serve phases, angles, wrist-speed estimate) use provisional thresholds that haven't yet been validated against annotated real serves, and the coach Q&A gives pre-written general advice. See [`serve-coach/KNOWN-LIMITATIONS.md`](https://github.com/moonstudio-dev/Serve-tracker/blob/integration/serve-coach/serve-coach/KNOWN-LIMITATIONS.md).

## How it was built
Built with AI-assisted development (Claude Code). The work is run with a team of AI agents (`.claude/agents/`): a team lead who approves releases, an engineer, a designer, a tennis coach who checks the technique advice, and a UAT tester who acts as a real player.

## About
Built by **Maria S. Ho** · [LinkedIn](https://www.linkedin.com/in/maria-sini-ho)
