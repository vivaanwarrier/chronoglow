import { getCircadianTarget, kelvinToRgb } from "./colorEngine.js";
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

const toastContainer = document.getElementById("toast-container");

function showToast(text) {
  const toast = document.createElement("div");
  toast.className = "toast";
  toast.textContent = text;
  toastContainer.appendChild(toast);
  setTimeout(() => toast.remove(), 2600);
}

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

const modeBadge = document.getElementById("mode-badge");

subscribe((s) => {
  renderer.setTarget(s.colorTempK, s.brightness);
  hudTemp.textContent = `${s.colorTempK}K`;
  hudBrightness.textContent = `${Math.round(s.brightness * 100)}%`;
  hudMode.textContent = s.mode;
  modeBadge.dataset.mode = s.mode;

  const rgb = kelvinToRgb(s.colorTempK);
  const b = s.brightness;
  document.documentElement.style.setProperty(
    "--glow-color",
    `${Math.round(rgb.r * b)}, ${Math.round(rgb.g * b)}, ${Math.round(rgb.b * b)}`
  );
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

// --- Scenario presets (real-world framing, free -- just drives the sim) ---

const scenarioCaptionEl = document.getElementById("scenario-caption");

document.querySelectorAll(".scenario-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    simToggle.checked = true;
    simSlider.disabled = false;
    simSlider.value = btn.dataset.hour;
    simLabel.textContent = formatHour(Number(simSlider.value));
    tickAuto();
    scenarioCaptionEl.textContent = btn.dataset.caption;
  });
});

// --- Gesture control -------------------------------------------------

const cameraToggleBtn = document.getElementById("camera-toggle");
const cameraStatusEl = document.getElementById("camera-status");
const cameraStatusLineEl = document.getElementById("camera-status-line");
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

const GESTURE_TOASTS = {
  fist: "✊ Lights off",
  open_palm: "🖐️ Lights on",
};

function handleFrame(frame) {
  poseLabelEl.textContent = POSE_LABELS[frame.pose] ?? frame.pose;
  applyGestureFrame(frame);

  if (frame.poseChanged && GESTURE_TOASTS[frame.pose]) {
    showToast(GESTURE_TOASTS[frame.pose]);
  }
  if (frame.event?.type === "swipe") {
    // gestureController.js: swipe right lowers colorTempK (warmer), swipe left raises it (cooler)
    showToast(frame.event.direction === "left" ? "👈 Cooler" : "👉 Warmer");
  }
  if (frame.event?.type === "hold_open_palm") {
    showToast("🔄 Back to auto");
  }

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
    cameraStatusLineEl.dataset.live = "false";
    return;
  }

  cameraToggleBtn.disabled = true;
  cameraStatusEl.textContent = "Starting…";
  cameraErrorEl.hidden = true;
  cameraStatusLineEl.dataset.live = "false";

  tracker = createHandTracker({
    videoEl,
    onFrame: handleFrame,
    onError: (err) => {
      cameraErrorEl.hidden = false;
      cameraErrorEl.textContent = `Camera/model error: ${err?.message || err}`;
      cameraStatusEl.textContent = "Error";
      cameraStatusLineEl.dataset.live = "error";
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
    cameraStatusLineEl.dataset.live = "true";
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

const THRESHOLDS_STORAGE_KEY = "chronoglow-thresholds";

function saveThresholdsToStorage() {
  try {
    localStorage.setItem(THRESHOLDS_STORAGE_KEY, JSON.stringify(getThresholds()));
  } catch {
    // localStorage unavailable (private mode, etc.) -- silently skip persistence
  }
}

function loadThresholdsFromStorage() {
  try {
    const saved = JSON.parse(localStorage.getItem(THRESHOLDS_STORAGE_KEY) ?? "null");
    if (saved && typeof saved === "object") updateThresholds(saved);
  } catch {
    // ignore malformed/missing storage
  }
}

loadThresholdsFromStorage();

function buildCalibrationForm() {
  const current = getThresholds();
  for (const [key, meta] of Object.entries(THRESHOLD_META)) {
    const [min, max] = bounds[key];
    const row = document.createElement("div");
    row.className = "threshold-row";

    const label = document.createElement("label");
    label.textContent = meta.label;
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
    valueLabel.className = "val";
    valueLabel.textContent = String(current[key]);

    slider.addEventListener("input", () => {
      const value = Number(slider.value);
      valueLabel.textContent = String(value);
      updateThresholds({ [key]: value });
      saveThresholdsToStorage();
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
  saveThresholdsToStorage();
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

const AGENT_ICONS = { coach: "🌙", calibration: "🎛️", health: "🛟", system: "⚙️" };

subscribeAgentLog((log) => {
  agentLogEl.innerHTML = "";
  for (const entry of log.slice(-25).reverse()) {
    const row = document.createElement("div");
    row.className = "agent-log-row";
    row.dataset.agent = entry.agentType;

    const time = new Date(entry.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const actionsText = entry.actions?.length
      ? entry.actions.map((a) => a.tool).join(", ")
      : entry.error
        ? `error: ${entry.error}`
        : entry.disabled
          ? "disabled"
          : "no action";

    const meta = document.createElement("span");
    meta.className = "meta";
    meta.textContent = time;

    const body = document.createElement("span");
    body.className = "body";
    const strong = document.createElement("strong");
    strong.textContent = `${AGENT_ICONS[entry.agentType] ?? ""} ${entry.agentType}`;
    body.appendChild(strong);
    body.append(`: ${actionsText}`);
    if (entry.reasoning) {
      const reason = document.createElement("span");
      reason.className = "reason";
      reason.textContent = entry.reasoning;
      body.appendChild(reason);
    }

    row.append(meta, body);
    agentLogEl.appendChild(row);
  }

  if (orchestrator.isDisabled()) {
    agentStatusEl.textContent = "Disabled";
    agentStatusEl.dataset.disabled = "true";
    setRunButtonsDisabled(true);
  } else {
    agentStatusEl.textContent = "Enabled";
    agentStatusEl.dataset.disabled = "false";
  }
});

const AUTO_AGENTS_STORAGE_KEY = "chronoglow-auto-agents";
const autoAgentsToggle = document.getElementById("auto-agents-toggle");

function loadAutoAgentsPreference() {
  try {
    return localStorage.getItem(AUTO_AGENTS_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function saveAutoAgentsPreference(enabled) {
  try {
    localStorage.setItem(AUTO_AGENTS_STORAGE_KEY, String(enabled));
  } catch {
    // localStorage unavailable -- preference just won't persist across reloads
  }
}

// Off by default: with this unchecked, nothing calls the API on its own --
// only the "Run ___ now" buttons do, so cost is always an explicit choice.
autoAgentsToggle.checked = loadAutoAgentsPreference();
if (autoAgentsToggle.checked) orchestrator.start();

autoAgentsToggle.addEventListener("change", () => {
  saveAutoAgentsPreference(autoAgentsToggle.checked);
  if (autoAgentsToggle.checked) {
    orchestrator.start();
    showToast("🤖 Auto-run enabled");
  } else {
    orchestrator.stop();
    showToast("⏸️ Auto-run paused");
  }
});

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
    const item = document.createElement("div");
    item.className = "bench-count-item";
    const g1 = document.createElement("span");
    g1.className = "g";
    g1.textContent = g;
    item.appendChild(g1);
    item.append(`: ${n} trials`);
    if (precision !== null && precision !== undefined) {
      const pr1 = document.createElement("span");
      pr1.className = "pr";
      pr1.textContent = `precision ${precision} · recall ${recall}`;
      item.appendChild(pr1);
    }
    benchCountsEl.appendChild(item);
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
