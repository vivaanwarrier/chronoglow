# ChronoGlow — Design Document

## 1. Problem statement & motivation

Circadian (human-centric) lighting research shows that color temperature and
brightness affect alertness and sleep onset — cool, bright light in the
evening delays melatonin release, while warm, dim light supports winding
down. Smart bulbs that auto-schedule this exist, but the everyday control
surface is still an app or a voice assistant, which is a poor fit for a room
where you're already mid-task (cooking, working out, falling asleep) and
don't want to touch a phone.

ChronoGlow explores a hands-free alternative: an automatic circadian curve
that you can nudge with a small, deliberate gesture vocabulary, without ever
picking up a device. Phase 1 builds and validates the whole system —
gesture recognition, the color engine, and the agent layer — entirely in
the browser, against a simulated LED strip, so the gesture-to-action logic
and agent architecture can be validated before any hardware is involved.
Phase 2 (section 6) swaps only the input/output ends for a real sensor and
LED strip.

## 2. Architecture

```
[Webcam] → [MediaPipe HandLandmarker] → [Gesture Classifier] ─┐
                                                                 ├──> [Shared State: {hue, brightness, colorTempK, mode}]
[System Clock] → [Circadian Color Engine] ────────────────────┘                    │
                                                                                      ▼
                                                          [Canvas Renderer: simulated LED strip]
[Event/Interval Triggers] → [Agent Orchestrator] → calls → [/api/agent backend] → [Claude API + tool use]
        │                          │
        │                          ├─ Circadian Coach Agent   → proposes state changes
        │                          ├─ Gesture Calibration Agent → updates threshold config
        │                          └─ System Health Agent      → can force shared state to safe fallback
        └─ reads: shared state, gesture log, telemetry log
```

## 3. Agents and arbitration rule

- **Circadian Coach Agent** — behavioral advisor for lighting/sleep health. Proposes only; user accepts via gesture.
- **Gesture Calibration Agent** — tunes recognition thresholds from the session's own classification log. Writes only to threshold config.
- **System Health / Fallback Agent** — supervises robustness; can force a revert to the automatic curve.

**Arbitration rule:** System Health Agent fallback actions always override Circadian Coach suggestions (safety beats preference). Gesture Calibration Agent only ever writes to the threshold config, never to the lighting shared state, so it can't conflict with the other two agents.

## 4. Key design decisions

- **A thin backend only for the agents, nothing else.** Gesture recognition, the color engine, and rendering are all cheap, latency-sensitive, and stay entirely client-side — routing them through a server would add network latency for no benefit. Only the agent LLM calls need a server, because the Anthropic API key can't live in browser code. `/api/agent` is a pass-through, not an app backend: no database, no session state, no auth.
- **Shared-state separation, single writer per concern.** `state.js` is the one place `{hue, brightness, colorTempK, mode}` lives. `gestureController.js` is the only module allowed to turn a classified gesture into a state change; `orchestrator.js` is the only module allowed to apply an agent's decision. This mirrors the arbitration rule (section 3) in code, not just in the prompt text — the Gesture Calibration Agent's tool set literally has no state-mutating tool, so it can't touch lighting even if it tried.
- **The backend runs its own bounded tool-use loop per request, server-side.** The frontend gathers `context` (current state, override history, classification log, thresholds, telemetry) once and sends it with the request. The backend's `get_*` tools resolve directly against that `context` object — no live round-trip back to the browser mid-loop, and no persistence between requests. This keeps the endpoint genuinely stateless while still giving each agent a real perceive-tool-decide loop (capped at 4 iterations) rather than a single forced tool call.
- **Defense-in-depth on threshold bounds.** `update_thresholds` inputs are clamped twice: once in the backend (before the action is even returned to the frontend) and again in `thresholds.js` when the frontend applies it. Both clamps share the same `BOUNDS`/`clampThresholdPatch` source of truth, so there's no drift between them — a hallucinated or out-of-range value from the model can't degrade gesture recognition below a usable floor.
- **Pure-logic modules are unit-tested without a browser.** `gestureClassifier.js` (landmarks → gesture) and `benchmark.js` (trials → confusion matrix / precision-recall) take no DOM/MediaPipe dependency, so they run and are verified under plain Node (`scripts/test-*.mjs`) — the parts of the system most worth getting exactly right are also the cheapest to test.

## 5. Benchmark methodology & results

See spec section 7 for the full plan. Methodology and status per check:

| Check | Method | Result |
|---|---|---|
| **Color-science correctness** | `kelvinToRgb()` (Tanner Helland RGB-space fit) compared against an independently-derived reference: Kim et al. 2002 CCT→CIE-xy Planckian-locus approximation → CIE XYZ → linear sRGB → gamma-encoded sRGB, at 12 temperatures spanning the engine's 2000K-6500K range. | **Run.** Mean |Δ| = 2.47/255 (~1%) across all 12 temperatures; worst case 4.0/255 at 2200K. Full table: [docs/benchmarks/color-science.csv](docs/benchmarks/color-science.csv) / `.json`. Reproduce with `node scripts/benchmark-color-science.mjs`. |
| **Gesture recognition accuracy** | In-app Benchmarking panel: arm a gesture, perform it in front of the camera, the next classified pose/swipe is logged as a trial (predicted vs. intended). Confusion matrix and per-gesture precision/recall computed live; export to CSV/JSON. Target ~30 trials/gesture per spec. | Tooling built (`src/benchmark.js`) and unit-tested against synthetic trials (`node scripts/test-benchmark.mjs`, 15/15 passing) — the confusion-matrix math is verified, but real trial data requires a live camera and a hand, which this build environment doesn't have. **Not yet run with real data.** |
| **Latency** | Every classified frame logs `latencyMs` (detection call to classification result) to the telemetry log; the Benchmarking panel reports avg/p95/worst. | Instrumented end-to-end (`src/handTracking.js` → `src/telemetry.js`) but has no samples without a live camera. **Not yet run with real data.** |
| **Robustness (lighting)** | Re-run the gesture-accuracy recorder under 2-3 lighting conditions; compare per-gesture accuracy deltas across exports. | Same tooling as accuracy above. **Not yet run.** |
| **Agent decision quality** | Every agent call logs its action(s) and stated reason (`src/agents/orchestrator.js`); "Export full session" dumps this log for manual review (~20 Coach, ~20 Calibration samples per spec). | **Run (small sample).** All 3 agents tested live via `node scripts/test-agent-real.mjs` against realistic scenarios; reviewed and rated in [docs/benchmarks/agent-decisions.md](docs/benchmarks/agent-decisions.md). All 3 decisions were sensible -- notably, the Calibration Agent correctly identified a deliberately-synthetic classification log as implausible and declined to tune against it rather than overfitting to noise. This is a 1-per-agent smoke sample, not the full ~20-per-agent review the spec describes -- that still needs a real session. |

**What's been verified end-to-end:** all 3 agents have run for real against
a live `ANTHROPIC_API_KEY` and produced sensible, correctly-reasoned
decisions (see the table above and
[docs/benchmarks/agent-decisions.md](docs/benchmarks/agent-decisions.md)).
Before a key was available, `api/agent.js`'s Anthropic SDK call shape was
already confirmed correct end-to-end — a syntactically valid but invalid
API key reaches Anthropic's servers for real and comes back as a
cleanly-handled `AuthenticationError` (`node scripts/test-agent-endpoint.mjs`).

**What's still not verified with a real camera:** the MediaPipe
HandLandmarker model loads and runs successfully in-browser (confirmed via
its own console output), but this build environment's browser sandbox
blocks camera access, so no real landmarks have been classified yet. The
`gestureClassifier.js` state machine itself (fist / open palm / pinch /
swipe left-right / hold-to-reset, plus the swipe-cooldown bug described in
the repo's commit history) is fully verified against synthetic landmark
sequences (`node scripts/test-gesture-classifier.mjs`, 9/9 passing) --
real-camera testing is the one gap that needs you, not more code.

## 6. Phase 2 hardware roadmap

- Swap webcam + MediaPipe for a real IR proximity/reflectance sensor wired to an Arduino.
- Swap the on-screen canvas renderer for a real WS2812B addressable LED strip driven by the Arduino.
- Communication via the Web Serial API or a small Python bridge script.
- The color engine, gesture-to-action mapping, and agent logic do not change — only the input/output ends are replaced. The System Health Agent is designed to supervise real sensor telemetry later using the same tool interface it uses for webcam telemetry now.
