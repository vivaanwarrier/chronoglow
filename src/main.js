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
