// Color-science correctness benchmark (spec section 7).
//
// Compares colorEngine.js's kelvinToRgb() (the Tanner Helland RGB-space
// approximation) against an INDEPENDENT ground truth computed from first
// principles: the Kim et al. (2002) CCT -> CIE xy Planckian-locus
// approximation, converted through CIE XYZ -> linear sRGB -> gamma-encoded
// sRGB. This is a different derivation from Tanner Helland's polynomial
// fit, so it's a genuine correctness check rather than the engine checked
// against itself.
//
// Run with: node scripts/benchmark-color-science.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { kelvinToRgb } from "../src/colorEngine.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(here, "..", "docs", "benchmarks");

// --- Independent reference: Kim et al. 2002 CCT -> CIE xy -------------

function cctToXy(kelvin) {
  const T = kelvin;
  let x;
  if (T >= 1667 && T <= 4000) {
    x =
      -0.2661239e9 / T ** 3 -
      0.2343589e6 / T ** 2 +
      0.8776956e3 / T +
      0.17991;
  } else {
    x =
      -3.0258469e9 / T ** 3 +
      2.1070379e6 / T ** 2 +
      0.2226347e3 / T +
      0.24039;
  }

  let y;
  if (T >= 1667 && T < 2222) {
    y = -1.1063814 * x ** 3 - 1.3481102 * x ** 2 + 2.18555832 * x - 0.20219683;
  } else if (T >= 2222 && T < 4000) {
    y = -0.9549476 * x ** 3 - 1.37418593 * x ** 2 + 2.09137015 * x - 0.16748867;
  } else {
    y = 3.081758 * x ** 3 - 5.8733867 * x ** 2 + 3.75112997 * x - 0.37001483;
  }

  return { x, y };
}

function xyToLinearSrgb({ x, y }) {
  const Y = 1;
  const X = (x / y) * Y;
  const Z = ((1 - x - y) / y) * Y;

  const r = 3.2406 * X - 1.5372 * Y - 0.4986 * Z;
  const g = -0.9689 * X + 1.8758 * Y + 0.0415 * Z;
  const b = 0.0557 * X - 0.204 * Y + 1.057 * Z;
  return { r, g, b };
}

function linearToSrgbChannel(c) {
  const clamped = Math.max(0, c);
  const encoded = clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return Math.round(Math.min(1, Math.max(0, encoded)) * 255);
}

/** Independent reference RGB for a Kelvin temperature, normalized so max channel = 255. */
function referenceRgb(kelvin) {
  const xy = cctToXy(kelvin);
  const linear = xyToLinearSrgb(xy);
  const maxLinear = Math.max(linear.r, linear.g, linear.b, 1e-6);
  const normalized = {
    r: linear.r / maxLinear,
    g: linear.g / maxLinear,
    b: linear.b / maxLinear,
  };
  return {
    r: linearToSrgbChannel(normalized.r),
    g: linearToSrgbChannel(normalized.g),
    b: linearToSrgbChannel(normalized.b),
  };
}

// --- Comparison ----------------------------------------------------------

const TEST_TEMPS_K = [2000, 2200, 2500, 2700, 3000, 3200, 4000, 4500, 5000, 5500, 6000, 6500];

const rows = TEST_TEMPS_K.map((kelvin) => {
  const engine = kelvinToRgb(kelvin);
  const reference = referenceRgb(kelvin);
  const deltaR = Math.abs(engine.r - reference.r);
  const deltaG = Math.abs(engine.g - reference.g);
  const deltaB = Math.abs(engine.b - reference.b);
  const meanAbsError = (deltaR + deltaG + deltaB) / 3;
  return { kelvin, engine, reference, deltaR, deltaG, deltaB, meanAbsError };
});

const overallMeanError = rows.reduce((sum, r) => sum + r.meanAbsError, 0) / rows.length;
const worstRow = rows.reduce((worst, r) => (r.meanAbsError > worst.meanAbsError ? r : worst));

console.log("Kelvin | Engine RGB       | Reference RGB    | ΔR  ΔG  ΔB | Mean |Δ|");
console.log("-------|------------------|------------------|------------|--------");
for (const r of rows) {
  const e = `${r.engine.r},${r.engine.g},${r.engine.b}`.padEnd(16);
  const ref = `${r.reference.r},${r.reference.g},${r.reference.b}`.padEnd(16);
  console.log(
    `${String(r.kelvin).padStart(6)} | ${e} | ${ref} | ${String(r.deltaR).padStart(2)}  ${String(r.deltaG).padStart(2)}  ${String(r.deltaB).padStart(2)} | ${r.meanAbsError.toFixed(1)}`
  );
}
console.log(`\nOverall mean |Δ| across ${rows.length} temperatures: ${overallMeanError.toFixed(2)} / 255`);
console.log(`Worst case: ${worstRow.kelvin}K, mean |Δ| = ${worstRow.meanAbsError.toFixed(2)} / 255`);

fs.mkdirSync(outDir, { recursive: true });

const jsonPath = path.join(outDir, "color-science.json");
fs.writeFileSync(
  jsonPath,
  JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      method:
        "colorEngine.js kelvinToRgb() (Tanner Helland RGB-space fit) vs. an independent reference: Kim et al. 2002 CCT->CIE-xy Planckian-locus approximation, converted through CIE XYZ -> linear sRGB -> gamma-encoded sRGB, normalized so max channel = 255.",
      overallMeanAbsErrorPer255: Number(overallMeanError.toFixed(3)),
      worstCase: { kelvin: worstRow.kelvin, meanAbsErrorPer255: Number(worstRow.meanAbsError.toFixed(3)) },
      rows,
    },
    null,
    2
  )
);

const csvPath = path.join(outDir, "color-science.csv");
const csvLines = [
  "kelvin,engine_r,engine_g,engine_b,reference_r,reference_g,reference_b,delta_r,delta_g,delta_b,mean_abs_error",
  ...rows.map(
    (r) =>
      `${r.kelvin},${r.engine.r},${r.engine.g},${r.engine.b},${r.reference.r},${r.reference.g},${r.reference.b},${r.deltaR},${r.deltaG},${r.deltaB},${r.meanAbsError.toFixed(2)}`
  ),
];
fs.writeFileSync(csvPath, csvLines.join("\n") + "\n");

console.log(`\nWrote ${jsonPath}\nWrote ${csvPath}`);
