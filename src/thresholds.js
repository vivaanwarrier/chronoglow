// Gesture recognition threshold config. Bounded min/max so an automated
// caller (the Gesture Calibration Agent) can tune detection without being
// able to break it entirely.
const DEFAULTS = {
  fistMaxDistance: 0.55,
  openPalmMinDistance: 1.05,
  pinchMaxDistance: 0.35,
  swipeVelocityThreshold: 0.9,
  holdOpenPalmMs: 2000,
};

const BOUNDS = {
  fistMaxDistance: [0.3, 0.75],
  openPalmMinDistance: [0.8, 1.4],
  pinchMaxDistance: [0.15, 0.5],
  swipeVelocityThreshold: [0.4, 2.0],
  holdOpenPalmMs: [1000, 4000],
};

let thresholds = { ...DEFAULTS };
const listeners = new Set();

function notify() {
  const snapshot = getThresholds();
  for (const listener of listeners) listener(snapshot);
}

export function getThresholds() {
  return { ...thresholds };
}

export function getThresholdBounds() {
  return Object.fromEntries(Object.entries(BOUNDS).map(([k, v]) => [k, [...v]]));
}

export function getDefaultThresholds() {
  return { ...DEFAULTS };
}

/**
 * Clamps any known threshold keys in `patch` to BOUNDS; unknown keys and
 * non-numeric values pass through untouched. Pure -- does not mutate the
 * live threshold store. Shared by updateThresholds() and the backend agent
 * endpoint (defense-in-depth clamp on the Gesture Calibration Agent's
 * update_thresholds tool output).
 */
export function clampThresholdPatch(patch) {
  const result = { ...patch };
  for (const [key, value] of Object.entries(patch)) {
    if (key in BOUNDS && typeof value === "number" && !Number.isNaN(value)) {
      const [min, max] = BOUNDS[key];
      result[key] = Math.min(max, Math.max(min, value));
    }
  }
  return result;
}

/** Applies a partial threshold update, clamped to BOUNDS. Returns the new snapshot. */
export function updateThresholds(patch) {
  const clamped = clampThresholdPatch(patch);
  const applied = {};
  for (const key of Object.keys(BOUNDS)) {
    if (key in clamped && typeof clamped[key] === "number" && !Number.isNaN(clamped[key])) {
      applied[key] = clamped[key];
    }
  }
  thresholds = { ...thresholds, ...applied };
  notify();
  return getThresholds();
}

export function resetThresholds() {
  thresholds = { ...DEFAULTS };
  notify();
  return getThresholds();
}

export function subscribeThresholds(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
