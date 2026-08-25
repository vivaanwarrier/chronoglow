// Circadian color-temperature engine.
// Anchors approximate standard human-centric-lighting CCT-over-day curves
// (cool/bright midday, warm/dim evening/night), smoothed between points
// so the output is continuous, not a step function.
const ANCHORS = [
  { hour: 0, cct: 2000, brightness: 0.15 },
  { hour: 5, cct: 2000, brightness: 0.15 },
  { hour: 6, cct: 2200, brightness: 0.25 },
  { hour: 8, cct: 4000, brightness: 0.65 },
  { hour: 10, cct: 5500, brightness: 0.9 },
  { hour: 12, cct: 6500, brightness: 1.0 },
  { hour: 15, cct: 6000, brightness: 0.95 },
  { hour: 17, cct: 4500, brightness: 0.8 },
  { hour: 19, cct: 3200, brightness: 0.55 },
  { hour: 21, cct: 2500, brightness: 0.35 },
  { hour: 23, cct: 2000, brightness: 0.2 },
  { hour: 24, cct: 2000, brightness: 0.15 },
];

function smoothstep(t) {
  return t * t * (3 - 2 * t);
}

function decimalHour(date) {
  return date.getHours() + date.getMinutes() / 60 + date.getSeconds() / 3600;
}

/**
 * Returns the target { colorTempK, brightness } for a given time.
 * @param {Date} date defaults to now
 */
export function getCircadianTarget(date = new Date()) {
  const hour = decimalHour(date);

  for (let i = 0; i < ANCHORS.length - 1; i++) {
    const a = ANCHORS[i];
    const b = ANCHORS[i + 1];
    if (hour >= a.hour && hour <= b.hour) {
      const t = smoothstep((hour - a.hour) / (b.hour - a.hour));
      return {
        colorTempK: Math.round(a.cct + (b.cct - a.cct) * t),
        brightness: Number((a.brightness + (b.brightness - a.brightness) * t).toFixed(3)),
      };
    }
  }

  const last = ANCHORS[ANCHORS.length - 1];
  return { colorTempK: last.cct, brightness: last.brightness };
}

function clamp8(value) {
  return Math.round(Math.min(255, Math.max(0, value)));
}

/**
 * Kelvin -> sRGB approximation (Tanner Helland's algorithm).
 * Valid over roughly 1000K-40000K.
 */
export function kelvinToRgb(kelvin) {
  const temp = Math.min(Math.max(kelvin, 1000), 40000) / 100;
  let r;
  let g;
  let b;

  if (temp <= 66) {
    r = 255;
  } else {
    r = 329.698727446 * Math.pow(temp - 60, -0.1332047592);
  }

  if (temp <= 66) {
    g = 99.4708025861 * Math.log(temp) - 161.1195681661;
  } else {
    g = 288.1221695283 * Math.pow(temp - 60, -0.0755148492);
  }

  if (temp >= 66) {
    b = 255;
  } else if (temp <= 19) {
    b = 0;
  } else {
    b = 138.5177312231 * Math.log(temp - 10) - 305.0447927307;
  }

  return { r: clamp8(r), g: clamp8(g), b: clamp8(b) };
}
