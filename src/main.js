import { getCircadianTarget } from "./colorEngine.js";
import { getState, setState, subscribe } from "./state.js";
import { createRenderer } from "./renderer.js";
import { createHandTracker } from "./handTracking.js";
import { applyGestureFrame } from "./gestureController.js";
import {
  getThresholds,
  getThresholdBounds,
  updateThresholds,
  resetThresholds,
} from "./thresholds.js";
import { getSystemTelemetry, subscribeSystemTelemetry } from "./telemetry.js";
import { createAgentOrchestrator, subscribeAgentLog, exportAgentLog } from "./agents/orchestrator.js";
import {
  GESTURES,
  armTrial,
  disarm,
  isArmed,
  armedGesture,
  recordIfArmed,
  getTrials,
  subscribeTrials,
  clearTrials,
  computePrecisionRecall,
  computeLatencyStats,
  exportTrialsCsv,
  exportTrialsJson,
  downloadTextFile,
} from "./benchmark.js";

const canvas = document.getElementById("led-strip");
const renderer = createRenderer(canvas);

const hudTemp = document.getElementById("hud-temp");
const hudBrightness = document.getElementById("hud-brightness");
const hudMode = document.getElementById("hud-mode");
const hudClock = document.getElementById("hud-clock");

const simToggle = document.getElementById("sim-toggle");
const simSlider = document.getElementById("sim-slider");
const simLabel = document.getElementById("sim-label");

function resizeCanvas() {
  const rect = canvas.getBoundingClientRect();
  const width = Math.max(1, Math.round(rect.width * devicePixelRatio));
  const height = Math.max(1, Math.round(rect.height * devicePixelRatio));
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
}
new ResizeObserver(resizeCanvas).observe(canvas);

function currentReferenceDate() {
  if (simToggle.checked) {
    const hour = Number(simSlider.value);
    const d = new Date();
    d.setHours(Math.floor(hour), Math.round((hour % 1) * 60), 0, 0);
    return d;
  }
  return new Date();
}

function formatHour(hour) {
  const h = Math.floor(hour);
  const m = Math.round((hour % 1) * 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function tickAuto() {
  const refDate = currentReferenceDate();
  hudClock.textContent = refDate.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  const s = getState();
  if (s.mode === "auto") {
    const { colorTempK, brightness } = getCircadianTarget(refDate);
    setState({ colorTempK, brightness });
  }
}

subscribe((s) => {
  renderer.setTarget(s.colorTempK, s.brightness);
  hudTemp.textContent = `${s.colorTempK}K`;
  hudBrightness.textContent = `${Math.round(s.brightness * 100)}%`;
  hudMode.textContent = s.mode;
});

simToggle.addEventListener("change", () => {
  simSlider.disabled = !simToggle.checked;
  tickAuto();
});

simSlider.addEventListener("input", () => {
  simLabel.textContent = formatHour(Number(simSlider.value));
  if (simToggle.checked) tickAuto();
});

tickAuto();
renderer.start();
setInterval(tickAuto, simToggle.checked ? 200 : 5000);

// --- Gesture control -------------------------------------------------

const cameraToggleBtn = document.getElementById("camera-toggle");
const cameraStatusEl = document.getElementById("camera-status");
const cameraErrorEl = document.getElementById("camera-error");
const videoEl = document.getElementById("camera-video");
const poseLabelEl = document.getElementById("pose-label");
const telemetryFpsEl = document.getElementById("telemetry-fps");
const telemetryLatencyEl = document.getElementById("telemetry-latency");
const telemetryConfidenceEl = document.getElementById("telemetry-confidence");
const telemetryHandEl = document.getElementById("telemetry-hand");

let tracker = null;
let cameraOn = false;

const POSE_LABELS = {
  none: "No hand detected",
  neutral: "Hand detected",
  fist: "Fist (lights off)",
  open_palm: "Open palm (lights on)",
  pinch: "Pinch (brightness adjust)",
};

function handleFrame(frame) {
  poseLabelEl.textContent = POSE_LABELS[frame.pose] ?? frame.pose;
  applyGestureFrame(frame);

  if (isArmed()) {
    let predicted = null;
    if (frame.poseChanged && ["fist", "open_palm", "pinch"].includes(frame.pose)) {
      predicted = frame.pose;
    } else if (frame.event?.type === "swipe") {
      predicted = frame.event.direction === "left" ? "swipe_left" : "swipe_right";
    }
    if (predicted) recordIfArmed(predicted, frame.confidence, frame.latencyMs);
  }
}

async function toggleCamera() {
  if (cameraOn) {
    tracker?.stop();
    tracker = null;
    cameraOn = false;
    cameraToggleBtn.textContent = "Enable camera";
    cameraStatusEl.textContent = "Off";
    poseLabelEl.textContent = "—";
    return;
  }

  cameraToggleBtn.disabled = true;
  cameraStatusEl.textContent = "Starting…";
  cameraErrorEl.hidden = true;

  tracker = createHandTracker({
    videoEl,
    onFrame: handleFrame,
    onError: (err) => {
      cameraErrorEl.hidden = false;
      cameraErrorEl.textContent = `Camera/model error: ${err?.message || err}`;
      cameraStatusEl.textContent = "Error";
      cameraToggleBtn.disabled = false;
      cameraToggleBtn.textContent = "Enable camera";
    },
  });

  const ok = await tracker.start();
  cameraToggleBtn.disabled = false;

  if (ok) {
    cameraOn = true;
    cameraToggleBtn.textContent = "Disable camera";
    cameraStatusEl.textContent = "Live";
  } else {
    tracker = null;
    cameraToggleBtn.textContent = "Enable camera";
  }
}

cameraToggleBtn.addEventListener("click", toggleCamera);

subscribeSystemTelemetry((t) => {
  telemetryFpsEl.textContent = String(t.fps);
  telemetryLatencyEl.textContent = `${t.avgLatencyMs} ms`;
  telemetryConfidenceEl.textContent = t.avgConfidence ? `${Math.round(t.avgConfidence * 100)}%` : "—";
  telemetryHandEl.textContent = t.handDetected ? "Yes" : "No";
  if (t.cameraError) {
    cameraErrorEl.hidden = false;
    cameraErrorEl.textContent = `Camera/model error: ${t.cameraError}`;
  }
});

// initialize telemetry HUD with current (idle) values
{
  const t = getSystemTelemetry();
  telemetryFpsEl.textContent = String(t.fps);
  telemetryLatencyEl.textContent = `${t.avgLatencyMs} ms`;
  telemetryConfidenceEl.textContent = "—";
  telemetryHandEl.textContent = "No";
}

// --- Calibration panel -------------------------------------------------

const THRESHOLD_META = {
  fistMaxDistance: { label: "Fist max distance", step: 0.01 },
  openPalmMinDistance: { label: "Open palm min distance", step: 0.01 },
  pinchMaxDistance: { label: "Pinch max distance", step: 0.01 },
  swipeVelocityThreshold: { label: "Swipe velocity threshold", step: 0.05 },
  holdOpenPalmMs: { label: "Hold-to-reset duration (ms)", step: 50 },
};

const calibrationForm = document.getElementById("calibration-form");
const resetThresholdsBtn = document.getElementById("reset-thresholds");
const bounds = getThresholdBounds();
const sliderRefs = {};

function buildCalibrationForm() {
  const current = getThresholds();
  for (const [key, meta] of Object.entries(THRESHOLD_META)) {
    const [min, max] = bounds[key];
    const row = document.createElement("div");
    row.className = "sim-row";

    const label = document.createElement("label");
    label.textContent = meta.label;
    label.style.minWidth = "220px";
    label.htmlFor = `threshold-${key}`;

    const slider = document.createElement("input");
    slider.type = "range";
    slider.id = `threshold-${key}`;
    slider.min = String(min);
    slider.max = String(max);
    slider.step = String(meta.step);
    slider.value = String(current[key]);

    const valueLabel = document.createElement("span");
    valueLabel.id = `threshold-${key}-value`;
    valueLabel.textContent = String(current[key]);
    valueLabel.style.minWidth = "56px";
    valueLabel.style.display = "inline-block";
    valueLabel.style.color = "var(--accent)";

    slider.addEventListener("input", () => {
      const value = Number(slider.value);
      valueLabel.textContent = String(value);
      updateThresholds({ [key]: value });
    });

    row.append(label, slider, valueLabel);
    calibrationForm.appendChild(row);
    sliderRefs[key] = { slider, valueLabel };
  }
}

resetThresholdsBtn.addEventListener("click", () => {
  const defaults = resetThresholds();
  for (const [key, value] of Object.entries(defaults)) {
    if (sliderRefs[key]) {
      sliderRefs[key].slider.value = String(value);
      sliderRefs[key].valueLabel.textContent = String(value);
    }
  }
});

buildCalibrationForm();

// --- Agents -------------------------------------------------------------

const agentStatusEl = document.getElementById("agent-status");
const agentLogEl = document.getElementById("agent-log");
const proposalBanner = document.getElementById("proposal-banner");
const proposalText = document.getElementById("proposal-text");
const proposalAccept = document.getElementById("proposal-accept");
const proposalDismiss = document.getElementById("proposal-dismiss");
const notifyBanner = document.getElementById("notify-banner");
const runCoachBtn = document.getElementById("run-coach");
const runCalibrationBtn = document.getElementById("run-calibration");
const runHealthBtn = document.getElementById("run-health");

const orchestrator = createAgentOrchestrator({
  onCoachProposal: (proposal) => {
    proposalBanner.hidden = false;
    proposalText.textContent = `${proposal.reason} (→ ${proposal.colorTempK}K, ${Math.round(proposal.brightness * 100)}%)`;
  },
  onNotify: (message) => {
    notifyBanner.hidden = false;
    notifyBanner.textContent = message;
    setTimeout(() => {
      notifyBanner.hidden = true;
    }, 8000);
  },
});

proposalAccept.addEventListener("click", () => {
  orchestrator.acceptProposal();
  proposalBanner.hidden = true;
});
proposalDismiss.addEventListener("click", () => {
  orchestrator.dismissProposal();
  proposalBanner.hidden = true;
});

function setRunButtonsDisabled(disabled) {
  runCoachBtn.disabled = disabled;
  runCalibrationBtn.disabled = disabled;
  runHealthBtn.disabled = disabled;
}

async function runAndRefresh(fn) {
  setRunButtonsDisabled(true);
  try {
    await fn();
  } finally {
    setRunButtonsDisabled(orchestrator.isDisabled());
  }
}

runCoachBtn.addEventListener("click", () => runAndRefresh(orchestrator.runCoach));
runCalibrationBtn.addEventListener("click", () => runAndRefresh(orchestrator.runCalibration));
runHealthBtn.addEventListener("click", () => runAndRefresh(orchestrator.runHealth));

subscribeAgentLog((log) => {
  agentLogEl.innerHTML = "";
  for (const entry of log.slice(-25).reverse()) {
    const row = document.createElement("div");
    row.className = "agent-log-row";
    const time = new Date(entry.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const actionsText = entry.actions?.length
      ? entry.actions.map((a) => a.tool).join(", ")
      : entry.error
        ? `error: ${entry.error}`
        : entry.disabled
          ? "disabled"
          : "no action";
    row.textContent = `[${time}] ${entry.agentType}: ${actionsText}${entry.reasoning ? ` — ${entry.reasoning}` : ""}`;
    agentLogEl.appendChild(row);
  }

  if (orchestrator.isDisabled()) {
    agentStatusEl.textContent = "Disabled (see log)";
    setRunButtonsDisabled(true);
  } else {
    agentStatusEl.textContent = "Enabled";
  }
});

orchestrator.start();

// --- Benchmarking ---------------------------------------------------------

const benchGestureSelect = document.getElementById("bench-gesture");
const armTrialBtn = document.getElementById("bench-arm");
const benchStatusEl = document.getElementById("bench-status");
const benchCountsEl = document.getElementById("bench-counts");
const benchLatencyEl = document.getElementById("bench-latency");
const exportCsvBtn = document.getElementById("bench-export-csv");
const exportJsonBtn = document.getElementById("bench-export-json");
const exportSessionBtn = document.getElementById("bench-export-session");
const clearTrialsBtn = document.getElementById("bench-clear");

for (const g of GESTURES) {
  const opt = document.createElement("option");
  opt.value = g;
  opt.textContent = g;
  benchGestureSelect.appendChild(opt);
}

function refreshBenchmarkPanel() {
  const trials = getTrials();
  const pr = computePrecisionRecall();
  benchCountsEl.innerHTML = "";
  for (const g of GESTURES) {
    const n = trials.filter((t) => t.intended === g).length;
    const precision = pr[g]?.precision;
    const recall = pr[g]?.recall;
    const row = document.createElement("div");
    row.textContent = `${g}: ${n} trials${precision !== null && precision !== undefined ? ` — precision ${precision}, recall ${recall}` : ""}`;
    benchCountsEl.appendChild(row);
  }

  const latency = computeLatencyStats();
  benchLatencyEl.textContent = latency.count
    ? `avg ${latency.avgMs}ms · p95 ${latency.p95Ms}ms · worst ${latency.worstMs}ms (n=${latency.count})`
    : "No latency samples yet (enable the camera and perform gestures).";

  benchStatusEl.textContent = isArmed() ? `Waiting for: ${armedGesture()}…` : "Idle";
}

armTrialBtn.addEventListener("click", () => {
  if (isArmed()) {
    disarm();
  } else {
    armTrial(benchGestureSelect.value);
  }
  refreshBenchmarkPanel();
});

exportCsvBtn.addEventListener("click", () => downloadTextFile("chronoglow-gesture-trials.csv", exportTrialsCsv(), "text/csv"));
exportJsonBtn.addEventListener("click", () => downloadTextFile("chronoglow-gesture-trials.json", exportTrialsJson()));
exportSessionBtn.addEventListener("click", () =>
  downloadTextFile("chronoglow-session-export.json", JSON.stringify(exportAgentLog(), null, 2))
);
clearTrialsBtn.addEventListener("click", () => {
  clearTrials();
  refreshBenchmarkPanel();
});

subscribeTrials(refreshBenchmarkPanel);
setInterval(refreshBenchmarkPanel, 2000);
refreshBenchmarkPanel();
