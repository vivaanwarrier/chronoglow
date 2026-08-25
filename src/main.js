import { getCircadianTarget } from "./colorEngine.js";
import { getState, setState, subscribe } from "./state.js";
import { createRenderer } from "./renderer.js";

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
