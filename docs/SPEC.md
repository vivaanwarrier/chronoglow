# Project Spec: Multi-Agent Gesture-Controlled Circadian Lighting System (Phase 1 — Software Only)

**Working name:** ChronoGlow *(placeholder — rename freely)*
**One-liner:** A browser-based system that simulates a smart LED strip whose color follows a circadian-lighting curve, controllable in real time via webcam hand gestures, and supervised by 3 cooperating AI agents that coach lighting behavior, self-tune gesture recognition, and handle fallback/safety — architected so a real IR sensor and LED strip can be swapped in later without touching the core logic.

---

## 1. Scope

### Phase 1 (build now — software only)

- Webcam-based hand gesture recognition running in-browser
- A circadian color-temperature engine that auto-advances lighting color/brightness based on time of day
- Gestures override/nudge the automatic curve in real time
- A simulated LED strip rendered on-screen (smooth animated color transitions, not instant snapping)
- 3 AI agents (defined in detail in Section 5) that observe system state and act on it
- A settings/calibration panel
- A benchmarking suite that evaluates gesture recognition accuracy, latency, color-science correctness, and agent decision quality
- Full documentation: README, design doc

### Phase 2 (explicitly NOT built now — documented as future work only)

- Swap webcam+MediaPipe for a real IR proximity/reflectance sensor wired to an Arduino
- Swap the on-screen canvas renderer for a real WS2812B addressable LED strip driven by the Arduino
- Communication either via Web Serial API (browser talks directly to the Arduino over USB) or a small Python bridge script
- **Nothing about the color engine, gesture-to-action mapping, or agent logic changes in Phase 2** — only the input and output ends of the system are replaced. The System Health Agent (Section 5.3) is specifically designed so it can supervise real sensor telemetry later using the same tool interface it uses for webcam telemetry now.

---

## 2. Tech stack

- **Frontend:** Vanilla JS web app. Hand tracking via MediaPipe Tasks Vision (HandLandmarker, JS/WASM, pretrained, client-side). Rendering via HTML5 Canvas. Same as before.
- **Backend (new — required for the agents):** A thin, stateless serverless API (e.g., Vercel Functions or a small Node/Express server) with one endpoint like `/api/agent`. Its only job is to securely call the Claude API (Anthropic) with server-side tool use, since an LLM API key can't be safely embedded in browser code. The frontend sends the agent type + relevant state/logs; the backend calls Claude with that agent's tool definitions and returns the tool call(s) the model chose; the frontend executes the resulting action locally. No database — the backend is a secure pass-through, not a persistence layer.
- **Agent framework:** Claude's tool-use (function calling) via the Anthropic API. Each of the 3 agents is a distinct system prompt + tool set, not a fine-tuned model — this keeps it buildable quickly.
- **Hosting:** Vercel (serves the static frontend and the serverless function together in one deploy — GitHub Pages alone won't work anymore since it can't run the API route).
- **Secrets:** Anthropic API key stored as a server-side environment variable, never committed, never sent to the client.

---

## 3. System architecture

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

- Gesture Classifier and Circadian Color Engine work exactly as before — the agents sit on top, observing state/logs and periodically acting on them through their own tool calls, not on every frame.
- **Arbitration rule (keep this simple, define it once, don't improvise it later):** System Health Agent fallback actions always override Circadian Coach suggestions (safety beats preference). Gesture Calibration Agent only ever writes to the threshold config, never to the lighting shared state, so it can't conflict with the other two agents.

---

## 4. Gesture vocabulary

| Gesture | Detection rule (rough) | Action |
|---|---|---|
| Fist | All fingertip landmarks close to palm center | Lights off |
| Open palm | All fingertip landmarks far from palm center | Lights on |
| Swipe left / right | Palm x-position velocity exceeds threshold | Shift color temperature cooler / warmer |
| Pinch (thumb + index close) | Distance between thumb tip and index tip below threshold | Enter brightness-adjust mode; hand height controls brightness |
| Hold open palm 2s | Open palm sustained | Reset to automatic circadian curve (release manual override) |

Keep the vocabulary small (4–5 gestures) — a tight, reliable set beats a large, flaky one, and it keeps the Calibration Agent's job tractable.

---

## 5. AI Agents (3 required)

Each agent is an LLM call (Claude, via the backend) equipped with a specific, bounded tool set — the standard perceive → reason → act agent loop, not a single one-off prompt. None of them run every frame; they're triggered periodically or on specific events, which keeps latency and API cost reasonable.

### 5.1 Circadian Coach Agent

- **Role:** Behavioral advisor for lighting/sleep health.
- **Trigger:** Every 60–120s, or when a manual override has been active longer than N minutes.
- **Tools:** `get_current_state()`, `get_override_history(minutes)`, `propose_lighting_change(colorTempK, brightness, reason)` — proposes only; doesn't force-apply. Shown in the UI, user can accept it (e.g., via the hold-open-palm gesture).
- **Example output:** "It's past 9pm and you've held a cool 6000K override for 25 minutes — this can delay sleep onset. Ease back toward 2700K over the next 10 minutes?"
- **Why it's a real agent:** ongoing goal (protect circadian health), observes state over time, decides *whether and when* to intervene rather than reacting to a single input.

### 5.2 Gesture Calibration Agent

- **Role:** Improves gesture recognition reliability over a session.
- **Trigger:** After every ~20 classified gestures, or when misclassification/low-confidence events cluster.
- **Tools:** `get_recent_classification_log(n)`, `get_current_thresholds()`, `update_thresholds({...})` (bounded to safe min/max ranges so the agent can't break detection entirely).
- **Example output:** "Widened open-palm distance threshold by 8% after 4 consecutive misclassifications as fist in low light."
- **Why it's a real agent:** closes a feedback loop using the system's own performance data (the confusion-matrix data from Section 6) to reason about a parameter change, rather than applying a fixed rule.

### 5.3 System Health / Fallback Agent

- **Role:** Supervises overall system robustness; decides recovery behavior when something's degraded.
- **Trigger:** Lightweight continuous check (every few seconds) or event-triggered (no hand detected for 30s+ in manual mode, latency spike, low detection confidence).
- **Tools:** `get_system_telemetry()`, `revert_to_auto_curve(reason)`, `notify_user(message)`.
- **Example output:** Falls back to the automatic circadian curve if gesture input becomes unreliable, logs why.
- **Why it's a real agent, and why it matters for Phase 2:** it's the one agent explicitly designed to keep working unchanged once real hardware exists — swap "webcam confidence" for "sensor signal quality" as its telemetry input later, same tools, same decision logic.

---

## 6. Circadian color engine — specifics

- Compute a target correlated color temperature (CCT) in Kelvin as a function of time of day, based on real circadian-lighting research (e.g., curves similar to the Kruithof curve or standard human-centric-lighting CCT-over-day models), not an arbitrary gradient.
- Roughly: cool/bright midday (~5000–6500K), warm/dim evening (~2000–2700K), smooth transition, not a step function.
- Convert Kelvin → RGB using a standard approximation (e.g., Tanner Helland's algorithm).
- Optional: anchor the curve to real sunrise/sunset time instead of a fixed clock schedule.

---

## 7. Benchmarking plan

- **Gesture recognition accuracy:** record each gesture ~30 times, log predicted vs. intended, build a confusion matrix, report per-gesture precision/recall.
- **Latency:** frame-capture-to-action-applied time, average and worst-case, in milliseconds.
- **Robustness:** re-run accuracy tests under 2–3 lighting conditions, report the accuracy delta.
- **Color-science correctness:** for target Kelvin values, compare computed RGB against reference values.
- **Agent decision quality:** log every agent action with its stated reason; manually review a sample (e.g., 20 Coach suggestions, 20 Calibration adjustments) and rate whether the action was sensible — this is your evaluation methodology for the agent layer specifically.
- Export everything to CSV/JSON for the design doc.

---

## 8. Deliverables / repo structure

1. **Working deployed web app** (Vercel link)
2. **GitHub repo**, structured roughly as:
   ```
   /src            → gesture classifier, color engine, renderer, state manager, agent orchestrator (frontend)
   /api            → /api/agent.js — serverless endpoint that calls the Claude API
   /docs           → DESIGN.md, benchmark results (csv/json + charts)
   /assets         → screenshots, gifs for README
   README.md       → what it is, live demo link, gif, how to run locally, gesture vocab table, .env setup
   DESIGN.md       → architecture diagram, design decisions/tradeoffs, agent definitions, benchmark methodology + results, Phase 2 hardware roadmap
   .env.example    → ANTHROPIC_API_KEY=
   LICENSE
   ```
3. **DESIGN.md** covering: problem statement & motivation, architecture (the diagram above), the 3 agents and their arbitration rule, key design decisions (why a thin backend only for agents, why shared-state separation), benchmark methodology and results, explicit Phase 2 hardware plan.
