// Shared state store: {hue, brightness, colorTempK, mode}. Single source of
// truth read by the renderer and agents, written by the color engine,
// gesture classifier, and agent actions.
const listeners = new Set();

const state = {
  hue: 0,
  brightness: 0.5,
  colorTempK: 2700,
  mode: "auto", // "auto" | "manual"
};

export function getState() {
  return { ...state };
}

export function setState(patch) {
  Object.assign(state, patch);
  const snapshot = getState();
  for (const listener of listeners) listener(snapshot);
}

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
