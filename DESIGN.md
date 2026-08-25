# ChronoGlow — Design Document

Status: draft scaffold — to be filled in as Phase 1 is implemented.

## 1. Problem statement & motivation

TBD.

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

TBD — e.g. why a thin backend only for agents, why shared-state separation.

## 5. Benchmark methodology & results

TBD — see spec section 7 for the plan (gesture accuracy, latency, robustness, color-science correctness, agent decision quality).

## 6. Phase 2 hardware roadmap

- Swap webcam + MediaPipe for a real IR proximity/reflectance sensor wired to an Arduino.
- Swap the on-screen canvas renderer for a real WS2812B addressable LED strip driven by the Arduino.
- Communication via the Web Serial API or a small Python bridge script.
- The color engine, gesture-to-action mapping, and agent logic do not change — only the input/output ends are replaced. The System Health Agent is designed to supervise real sensor telemetry later using the same tool interface it uses for webcam telemetry now.
