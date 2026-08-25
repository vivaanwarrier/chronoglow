# ChronoGlow

A browser-based system that simulates a smart LED strip whose color follows a
circadian-lighting curve, controllable in real time via webcam hand gestures,
and supervised by 3 cooperating AI agents that coach lighting behavior,
self-tune gesture recognition, and handle fallback/safety.

Architected so a real IR sensor and LED strip can be swapped in later
(Phase 2) without touching the core logic.

**Working name:** ChronoGlow *(placeholder — rename freely)*

## Status

Phase 1 (software-only), in progress:

- [x] Circadian color engine (CCT-over-day curve, Kelvin→RGB) — [src/colorEngine.js](src/colorEngine.js)
- [x] Shared state store — [src/state.js](src/state.js)
- [x] Simulated LED strip renderer with smooth transitions — [src/renderer.js](src/renderer.js)
- [x] Webcam gesture recognition (MediaPipe HandLandmarker) — [src/gestureClassifier.js](src/gestureClassifier.js), [src/handTracking.js](src/handTracking.js)
- [x] Gesture → lighting action mapping — [src/gestureController.js](src/gestureController.js)
- [x] Settings/calibration panel (bounded threshold tuning)
- [ ] `/api/agent` backend + the 3 agents
- [ ] Benchmarking suite

See [DESIGN.md](DESIGN.md) for the full architecture, agent definitions, and
Phase 2 hardware roadmap.

## Live demo

_TBD — Vercel link once deployed._

## Gesture vocabulary

| Gesture | Detection rule (rough) | Action |
|---|---|---|
| Fist | All fingertip landmarks close to palm center | Lights off |
| Open palm | All fingertip landmarks far from palm center | Lights on |
| Swipe left / right | Palm x-position velocity exceeds threshold | Shift color temperature cooler / warmer |
| Pinch (thumb + index close) | Distance between thumb tip and index tip below threshold | Enter brightness-adjust mode; hand height controls brightness |
| Hold open palm 2s | Open palm sustained | Reset to automatic circadian curve (release manual override) |

## Tech stack

- **Frontend:** Vanilla JS, MediaPipe Tasks Vision (HandLandmarker), HTML5 Canvas.
- **Backend:** Thin serverless API (`/api/agent`) that calls the Claude API with server-side tool use.
- **Agents:** Claude tool-use (function calling) — Circadian Coach, Gesture Calibration, System Health/Fallback.
- **Hosting:** Vercel.

## Repo structure

```
/src            → gesture classifier, color engine, renderer, state manager, agent orchestrator (frontend)
/api            → /api/agent.js — serverless endpoint that calls the Claude API
/docs           → DESIGN.md, benchmark results (csv/json + charts)
/assets         → screenshots, gifs for README
```

## Local setup

Currently a static site (vanilla JS, ES modules, no build step):

```bash
npm run dev
# serves the app at http://localhost:3000
```

Once the `/api/agent` backend is added, local dev will switch to `vercel dev`
so the frontend and the serverless function run together; at that point copy
`.env.example` to `.env.local` and fill in `ANTHROPIC_API_KEY`.

## Environment variables

See [.env.example](.env.example). The Anthropic API key is server-only and
must never be exposed to the client.

## License

MIT — see [LICENSE](LICENSE).
