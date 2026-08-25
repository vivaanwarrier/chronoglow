// In-memory telemetry: gesture classification log, manual-override history,
// and rolling system health stats. Read by the benchmarking suite and by
// the agent tool implementations (get_recent_classification_log,
// get_override_history, get_system_telemetry).
const MAX_CLASSIFICATION_LOG = 500;

const classificationLog = [];
const overrideHistory = [];

let systemTelemetry = {
  fps: 0,
  avgLatencyMs: 0,
  handDetected: false,
  lastHandDetectedAt: null,
  cameraError: null,
  avgConfidence: 0,
};

const telemetryListeners = new Set();

function notifyTelemetry() {
  const snapshot = getSystemTelemetry();
  for (const listener of telemetryListeners) listener(snapshot);
}

export function logClassification(entry) {
  classificationLog.push({ ts: Date.now(), ...entry });
  if (classificationLog.length > MAX_CLASSIFICATION_LOG) classificationLog.shift();
}

export function getRecentClassifications(n = 20) {
  return classificationLog.slice(-n);
}

export function getAllClassifications() {
  return [...classificationLog];
}

/**
 * @param {{type: string, from?: object, to?: object, reason?: string}} entry
 */
export function logOverride(entry) {
  overrideHistory.push({ ts: Date.now(), ...entry });
}

export function getOverrideHistory(minutes = 30) {
  const cutoff = Date.now() - minutes * 60 * 1000;
  return overrideHistory.filter((e) => e.ts >= cutoff);
}

export function getAllOverrides() {
  return [...overrideHistory];
}

export function setSystemTelemetry(patch) {
  systemTelemetry = { ...systemTelemetry, ...patch };
  notifyTelemetry();
}

export function getSystemTelemetry() {
  return { ...systemTelemetry };
}

export function subscribeSystemTelemetry(listener) {
  telemetryListeners.add(listener);
  return () => telemetryListeners.delete(listener);
}

export function exportTelemetry() {
  return {
    exportedAt: new Date().toISOString(),
    classificationLog: getAllClassifications(),
    overrideHistory: getAllOverrides(),
  };
}
