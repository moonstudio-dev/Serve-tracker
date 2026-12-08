# Serve Check 🎾

**An AI tennis serve coach that runs in your phone's browser.** Set your phone on a tripod, serve, and Serve Check tracks your body in real time, calls out cues by voice, and tells you the one thing to fix next.

**[▶ Try the live demo](https://moonstudio-dev.github.io/Serve-tracker/serve-coach/)** (best on a phone)

<img src="docs/screenshot.png" alt="Serve Check coach view: one fix to work on, with status for toss, shoulders and front knee" width="300">

## What it does
- **Guided camera setup (5 steps):** right- or left-handed, deuce or ad side, tripod placement side-on at hip height, a picture check (full body in frame, room above the toss, no backlight, phone level), and saving the spot so every session is filmed the same way.
- **Live serving:** on-device pose tracking scores each serve and speaks short voice cues while you play.
- **Coach view:** what went well, the single fix to work on (for example *"keep your front knee over your ankle"*), side-by-side frames of you and a coach at the toss, trophy and finish, and a drill to practise.
- **Progress:** compares your latest session with your first (better / same / next to fix), shows your session history, and keeps your practice notes.

## How it works
| Piece | Tech |
|---|---|
| Pose detection | TensorFlow.js + MoveNet (SinglePose Lightning), WebGL backend, runs entirely on the device |
| Camera | `getUserMedia` in the browser, no install needed |
| Voice cues | Web Speech API (`speechSynthesis`) |
| Storage | `localStorage`, so no account is needed and video stays on your phone |

Single-file web app (`new-app/index.html`), mobile-first, with light and dark mode and reduced-motion support.

## Run it locally
The camera needs `https` or `localhost`:
```bash
cd new-app
python3 -m http.server 8000
# open http://localhost:8000 on your computer, or use the live demo link on your phone
```

## Project status
Prototype in active testing. Some parts of the demo are simulated (in the demo, a button marks each serve instead of automatic detection, and the "Ask your coach" answers are examples).

## Built with an AI product team
Development is run with a team of Claude Code agents (`.claude/agents/`): a team lead who approves releases, an engineer, a designer, a tennis coach who checks the technique advice, and a UAT tester who acts as a real player.

## About
Built by **Maria S. Ho** · [LinkedIn](https://www.linkedin.com/in/maria-sini-ho)
