// Gesture-accuracy recording, confusion matrix / precision-recall, latency
// stats, and CSV/JSON export -- the benchmarking suite from DESIGN.md
// section 5 (excluding color-science correctness, which is a standalone
// script since it needs no browser/camera: scripts/benchmark-color-science.mjs).
import { getAllClassifications } from "./telemetry.js";

export const GESTURES = ["fist", "open_palm", "pinch", "swipe_left", "swipe_right"];

let trials = [];
let armed = null; // { intended, startedAt }
const listeners = new Set();

function notify() {
  const snapshot = [...trials];
  for (const listener of listeners) listener(snapshot);
}

export function subscribeTrials(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getTrials() {
  return [...trials];
}

export function clearTrials() {
  trials = [];
  notify();
}

export function armTrial(intended) {
  armed = { intended, startedAt: performance.now() };
}

export function disarm() {
  armed = null;
}

export function isArmed() {
  return armed !== null;
}

export function armedGesture() {
  return armed?.intended ?? null;
}

/**
 * Call this from the gesture-frame handler. If a trial is armed and this
 * frame maps to one of GESTURES, records it as a trial (predicted vs
 * intended) and disarms. No-op otherwise.
 */
export function recordIfArmed(predicted, confidence, latencyMs) {
  if (!armed || !predicted) return;
  trials.push({
    ts: Date.now(),
    intended: armed.intended,
    predicted,
    correct: predicted === armed.intended,
    confidence: confidence ?? null,
    latencyMs: latencyMs ?? null,
  });
  armed = null;
  notify();
}

export function computeConfusionMatrix() {
  const labels = [...GESTURES, "none"];
  const matrix = Object.fromEntries(labels.map((a) => [a, Object.fromEntries(labels.map((b) => [b, 0]))]));
  for (const t of trials) {
    const predicted = labels.includes(t.predicted) ? t.predicted : "none";
    matrix[t.intended][predicted] += 1;
  }
  return matrix;
}

export function computePrecisionRecall() {
  const matrix = computeConfusionMatrix();
  const labels = Object.keys(matrix);
  const result = {};
  for (const label of labels) {
    const tp = matrix[label][label] ?? 0;
    const fn = Object.values(matrix[label]).reduce((a, b) => a + b, 0) - tp;
    const fp = labels.reduce((sum, other) => sum + (other === label ? 0 : (matrix[other][label] ?? 0)), 0);
    result[label] = {
      tp,
      fp,
      fn,
      precision: tp + fp > 0 ? Number((tp / (tp + fp)).toFixed(3)) : null,
      recall: tp + fn > 0 ? Number((tp / (tp + fn)).toFixed(3)) : null,
    };
  }
  return result;
}

/** Latency (frame-capture-to-classification) stats from the session's classification log. */
export function computeLatencyStats() {
  const entries = getAllClassifications().filter((e) => typeof e.latencyMs === "number");
  if (entries.length === 0) return { count: 0, avgMs: null, p95Ms: null, worstMs: null };
  const sorted = [...entries].map((e) => e.latencyMs).sort((a, b) => a - b);
  const avg = sorted.reduce((sum, v) => sum + v, 0) / sorted.length;
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
  const worst = sorted[sorted.length - 1];
  return { count: sorted.length, avgMs: Number(avg.toFixed(2)), p95Ms: p95, worstMs: worst };
}

export function exportTrialsCsv() {
  const header = "ts,intended,predicted,correct,confidence,latencyMs";
  const lines = trials.map(
    (t) => `${t.ts},${t.intended},${t.predicted ?? ""},${t.correct},${t.confidence ?? ""},${t.latencyMs ?? ""}`
  );
  return [header, ...lines].join("\n");
}

export function exportTrialsJson() {
  return JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      trials,
      confusionMatrix: computeConfusionMatrix(),
      precisionRecall: computePrecisionRecall(),
      latency: computeLatencyStats(),
    },
    null,
    2
  );
}

export function downloadTextFile(filename, text, mimeType = "application/json") {
  const blob = new Blob([text], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
