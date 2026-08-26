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
- [x] `/api/agent` backend + the 3 agents — [api/agent.js](api/agent.js), [src/agents/](src/agents/) *(code complete; needs an `ANTHROPIC_API_KEY` to actually run — see below)*
- [x] Benchmarking suite — see [Benchmarking](#benchmarking) below

See [DESIGN.md](DESIGN.md) for the full architecture, agent definitions, and
Phase 2 hardware roadmap.

## Live demo

**https://chronoglow.vercel.app** — deployed on Vercel, including the
`/api/agent` backend and all 3 agents (`ANTHROPIC_API_KEY` configured as a
Vercel environment variable). Verified live: the app loads cleanly and the
Health agent produced a real, correct decision when called against the
deployed endpoint.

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

**Frontend only** (color engine, gestures, calibration — no agents):

```bash
npm run dev
# serves the app at http://localhost:3000
```

**Full stack, including the 3 agents** (requires an Anthropic API key and the
Vercel CLI, which `dev:full` fetches via npx):

```bash
cp .env.example .env.local
# fill in ANTHROPIC_API_KEY in .env.local
npm run dev:full
# runs `vercel dev` -- serves the frontend AND /api/agent together
```

The first run of `vercel dev` will prompt you to log in to Vercel and link
the project (or run standalone without linking, using `.env.local` directly).

## Environment variables

See [.env.example](.env.example).

- `ANTHROPIC_API_KEY` — server-only, required to run the agents. Never
  exposed to the client; only read inside [api/agent.js](api/agent.js).
- `CHRONOGLOW_MODEL_ID` — optional, overrides the model used by all 3 agents
  (defaults to `claude-opus-5`).

## Agent backend design

All 3 agents share one endpoint, `POST /api/agent`, with body
`{ agentType: "coach" | "calibration" | "health", context: {...} }`. The
frontend orchestrator ([src/agents/orchestrator.js](src/agents/orchestrator.js))
gathers the relevant state/logs into `context` and calls this endpoint on
each agent's own schedule (Coach: ~90s or on a long override; Calibration:
every ~20 new gesture-log entries; Health: event-triggered on hand-lost/
camera-error, with a cooldown). The backend ([api/agent.js](api/agent.js))
runs a bounded server-side tool-use loop (max 4 iterations) against that
agent's system prompt and tools — `get_*` tools resolve directly against the
provided `context` (no database), and once the model calls its terminal
*action* tool (`propose_lighting_change` / `update_thresholds` /
`revert_to_auto_curve` + `notify_user`), that action is returned to the
frontend to apply. Tool/prompt definitions live in
[src/agents/toolDefinitions.js](src/agents/toolDefinitions.js), shared by
both sides so the action-tool names can't drift.

Verified so far (no real API key available in this environment): the
Anthropic SDK call shape is correct end-to-end (a bogus key reaches
Anthropic's servers and comes back as a real, cleanly-handled
`AuthenticationError`), and the frontend orchestrator degrades gracefully
when the endpoint is unreachable or misconfigured. **Not yet verified: an
actual agent decision with a real key** — that needs you to run `npm run
dev:full` with `ANTHROPIC_API_KEY` set.

## Benchmarking

Per DESIGN.md section 5 / spec section 7:

| Check | How | Status |
|---|---|---|
| Color-science correctness | `node scripts/benchmark-color-science.mjs` — compares `kelvinToRgb()` against an independent CIE-derived reference (Kim et al. 2002 CCT→xy, not the same method as our Tanner Helland fit) | **Run — see [docs/benchmarks/color-science.json](docs/benchmarks/color-science.csv)**: mean error 2.47/255 (~1%) across 12 test temperatures, worst case 4.0/255 at 2200K |
| Gesture recognition accuracy | In-app Benchmarking panel: arm a gesture, perform it, trial is logged; confusion matrix + precision/recall computed live; export CSV/JSON | Tooling built and unit-tested (`node scripts/test-benchmark.mjs`); needs a real camera + hand to collect the ~30-trials-per-gesture data — **run this yourself** |
| Latency | Every classified frame logs `latencyMs`; the Benchmarking panel shows avg/p95/worst | Instrumented; needs the camera running to produce real numbers — **run this yourself** |
| Robustness (lighting) | Re-run the gesture-accuracy recorder under 2-3 lighting conditions, compare exports | Same tooling as above — **run this yourself** |
| Agent decision quality | "Export full session" button dumps the agent decision log (action + stated reason per call) for manual review | **Run (small sample)** — all 3 agents tested live, decisions reviewed and rated sensible: [docs/benchmarks/agent-decisions.md](docs/benchmarks/agent-decisions.md). Full ~20-sample review still needs a real session — **run that yourself** |

Unit tests (pure logic, no camera/API key needed):

```bash
node scripts/test-gesture-classifier.mjs   # 9/9 passing
node scripts/test-benchmark.mjs             # 15/15 passing
node scripts/test-agent-endpoint.mjs        # smoke-tests api/agent.js (no real key needed)
```

## License

MIT — see [LICENSE](LICENSE).
