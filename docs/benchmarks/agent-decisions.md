# Agent decision quality — reviewed sample

Per DESIGN.md section 5 / spec section 7: 3 real calls (one per agent), run
against a live `ANTHROPIC_API_KEY` via `node scripts/test-agent-real.mjs`,
using scenarios drawn from DESIGN.md's own worked examples. Full raw
output: [agent-decisions-raw.txt](agent-decisions-raw.txt).

This is a small sample (1 per agent, not the ~20 the spec calls out for a
full session) — it exists to prove the tool-use loop actually works
end-to-end and produces sensible decisions, not to stand in for the full
~20-sample review, which needs a live session under real gesture/coach
activity.

## 1. Circadian Coach

**Scenario:** manual override active 4h32m, 6200K / 100% brightness, at
04:30 local time (auto curve would have been ~3200K / 0.55 at that hour).

**Decision:** proposed 4200K / 65%, reasoning that the override had run
far past the 15-minute threshold and 6200K-at-4:30am is close to the worst
possible fit for the time of day, but kept the suggestion a gentle nudge
rather than jumping straight to the night-mode extreme.

**Rating: sensible.** Matches the exact behavior the spec's own example
describes — correctly reasoned about override duration *and* time-of-day
fit, and honored the "gentle nudge, not the extreme" guideline in the
system prompt.

## 2. Gesture Calibration

**Scenario:** a deliberately synthetic classification log — 12 entries
alternating `fist`/`open_palm`, identical confidence (0.42) and latency
(38ms) on every row, timestamps exactly 1000ms apart, no events ever
firing.

**Decision:** declined to change any threshold. Explicitly identified the
log as implausible for a live camera feed (zero variance across two
different poses isn't physically realistic) and reasoned that loosening
thresholds against a stalled/mock feed would silently make real-world
recognition worse once the feed recovered.

**Rating: sensible, and notably robust.** The test scenario was meant to
simulate "the log looks like a recognition problem," but the fabricated
data was distinguishable from a real one, and the agent caught that
rather than pattern-matching on "no events fired → loosen thresholds." It
also correctly named which other thresholds it had zero evidence for
(pinch, swipe, hold duration) rather than touching them speculatively.
This is a stronger result than a clean "yes, adjust" — it's evidence the
agent won't overfit to noise, which is the actual risk `update_thresholds`
exists to guard against.

## 3. System Health / Fallback

**Scenario:** manual mode, 90% / 5800K, telemetry showing 0 fps, 0
confidence, no hand detected for 40s, `cameraError: null`.

**Decision:** called `revert_to_auto_curve` and `notify_user` together in
one turn, reasoning that a pipeline producing zero frames means gesture
input can't be trusted even without an explicit camera error, and that the
user had no working way to release a stuck bright/cool override.

**Rating: sensible.** Correctly treated "0 fps with no explicit error" as
still unsafe (didn't require `cameraError` to be non-null to act), called
both of its tools in the same turn as intended, and the stated reason is
concrete and specific to the telemetry values it was given rather than
generic.

## Notes on running this yourself

- `node scripts/test-agent-real.mjs` reads `ANTHROPIC_API_KEY` from
  `.env.local` and never prints it; safe to re-run any time you want fresh
  samples or want to try adversarial scenarios.
- For the full ~20-sample review the spec describes, the natural source is
  the in-app agent log (Benchmarking panel → "Export full session") after a
  real session with the camera and `npm run dev:full` running for a while.
