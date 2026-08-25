// Canvas renderer for the simulated LED strip. Eases the displayed color
// toward the target every frame instead of snapping, so overrides and the
// circadian curve both read as smooth lighting changes.
import { kelvinToRgb } from "./colorEngine.js";

const LED_COUNT = 60;
const TRANSITION_RATE = 0.08;

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext("2d");
  let current = { r: 255, g: 180, b: 100, brightness: 0.5 };
  let target = { ...current };
  let raf = null;

  function setTarget(colorTempK, brightness) {
    const rgb = kelvinToRgb(colorTempK);
    target = { ...rgb, brightness };
  }

  function draw() {
    const { width, height } = canvas;
    if (width <= 0 || height <= 0) return;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = "#0b0b10";
    ctx.fillRect(0, 0, width, height);

    const b = current.brightness;
    const r = Math.round(current.r * b);
    const g = Math.round(current.g * b);
    const bl = Math.round(current.b * b);
    const color = `rgb(${r}, ${g}, ${bl})`;

    const segW = width / LED_COUNT;
    const gap = Math.max(1, segW * 0.12);
    const y = height * 0.3;
    const h = height * 0.4;

    for (let i = 0; i < LED_COUNT; i++) {
      const x = i * segW + gap / 2;
      const w = Math.max(0, segW - gap);
      const radius = Math.max(0, Math.min(4, w / 2));

      ctx.save();
      ctx.shadowColor = color;
      ctx.shadowBlur = 12 * b + 2;
      ctx.fillStyle = color;
      roundRect(ctx, x, y, w, h, radius);
      ctx.fill();
      ctx.restore();
    }
  }

  function tick() {
    current.r = lerp(current.r, target.r, TRANSITION_RATE);
    current.g = lerp(current.g, target.g, TRANSITION_RATE);
    current.b = lerp(current.b, target.b, TRANSITION_RATE);
    current.brightness = lerp(current.brightness, target.brightness, TRANSITION_RATE);
    draw();
    raf = requestAnimationFrame(tick);
  }

  function start() {
    if (!raf) tick();
  }

  function stop() {
    if (raf) cancelAnimationFrame(raf);
    raf = null;
  }

  return { setTarget, start, stop };
}
