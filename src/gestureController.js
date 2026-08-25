// Maps classified gestures to shared-state actions, per the gesture
// vocabulary table in DESIGN.md. This is the only module allowed to turn
// gesture output into lighting state changes.
import { getState, setState } from "./state.js";
import { logOverride } from "./telemetry.js";

const COLOR_TEMP_MIN = 1500;
const COLOR_TEMP_MAX = 8000;
const SWIPE_STEP_K = 400;
const BRIGHTNESS_MIN = 0.05;
const BRIGHTNESS_MAX = 1;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function enterManualOverride(reason) {
  const prev = getState();
  if (prev.mode !== "manual") {
    logOverride({ type: "override_start", reason, from: prev });
  }
}

/**
 * @param {{pose: string, poseChanged: boolean, event: object|null, features: object|null}} frame
 */
export function applyGestureFrame(frame) {
  const { pose, poseChanged, event, features } = frame;

  if (poseChanged && pose === "fist") {
    enterManualOverride("fist");
    setState({ mode: "manual", brightness: BRIGHTNESS_MIN });
  }

  if (poseChanged && pose === "open_palm") {
    enterManualOverride("open_palm");
    setState({ mode: "manual", brightness: BRIGHTNESS_MAX });
  }

  if (pose === "pinch" && features) {
    enterManualOverride("pinch");
    const brightness = clamp(1 - features.palmCenter.y, BRIGHTNESS_MIN, BRIGHTNESS_MAX);
    setState({ mode: "manual", brightness: Number(brightness.toFixed(3)) });
  }

  if (event?.type === "swipe") {
    enterManualOverride("swipe");
    const current = getState();
    const delta = event.direction === "right" ? -SWIPE_STEP_K : SWIPE_STEP_K;
    const colorTempK = clamp(current.colorTempK + delta, COLOR_TEMP_MIN, COLOR_TEMP_MAX);
    setState({ mode: "manual", colorTempK });
  }

  if (event?.type === "hold_open_palm") {
    const prev = getState();
    if (prev.mode === "manual") {
      logOverride({ type: "override_end", reason: "hold_open_palm", from: prev });
    }
    setState({ mode: "auto" });
  }
}
