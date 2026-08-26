// Exercises all 3 agents against a real ANTHROPIC_API_KEY (read from
// .env.local, never printed) with realistic scenarios drawn from
// DESIGN.md's own examples. This is the "agent decision quality" data
// point that scripts/test-agent-endpoint.mjs (bogus key) can't produce.
// Run with: node scripts/test-agent-real.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.join(here, "..", ".env.local");

function loadEnvLocal() {
  const text = fs.readFileSync(envPath, "utf8");
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    if (value) process.env[key] = value;
  }
}

loadEnvLocal();

if (!process.env.ANTHROPIC_API_KEY) {
  console.error("No ANTHROPIC_API_KEY found in .env.local -- add it there first.");
  process.exit(1);
}

function makeRes() {
  const res = { statusCode: null, body: null };
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (payload) => {
    res.body = payload;
    return res;
  };
  return res;
}

const { default: handler } = await import("../api/agent.js");

const now = Date.now();

const scenarios = [
  {
    label: "Coach -- long cool override late in the evening (should propose a warm-down)",
    agentType: "coach",
    context: {
      currentState: { hue: 0, brightness: 1, colorTempK: 6200, mode: "manual" },
      overrideHistory: [
        { ts: now - 25 * 60 * 1000, type: "override_start", reason: "swipe", from: { colorTempK: 3200, brightness: 0.55, mode: "auto" } },
      ],
      now: new Date(new Date().setHours(21, 30, 0, 0)).toISOString(),
    },
  },
  {
    label: "Calibration -- repeated fist/open_palm confusion in low light (should widen a threshold)",
    agentType: "calibration",
    context: {
      classificationLog: Array.from({ length: 12 }, (_, i) => ({
        ts: now - (12 - i) * 1000,
        pose: i % 3 === 0 ? "fist" : "open_palm",
        event: null,
        confidence: 0.42,
        latencyMs: 38,
      })),
      thresholds: {
        fistMaxDistance: 0.55,
        openPalmMinDistance: 1.05,
        pinchMaxDistance: 0.35,
        swipeVelocityThreshold: 0.9,
        holdOpenPalmMs: 2000,
      },
    },
  },
  {
    label: "Health -- hand lost for 40s in manual mode (should revert + notify)",
    agentType: "health",
    context: {
      systemTelemetry: {
        fps: 0,
        avgLatencyMs: 0,
        handDetected: false,
        lastHandDetectedAt: now - 40_000,
        cameraError: null,
        avgConfidence: 0,
      },
      currentState: { hue: 0, brightness: 0.9, colorTempK: 5800, mode: "manual" },
    },
  },
];

for (const scenario of scenarios) {
  console.log(`\n=== ${scenario.label} ===`);
  const res = makeRes();
  const start = Date.now();
  await handler({ method: "POST", body: { agentType: scenario.agentType, context: scenario.context } }, res);
  const elapsed = Date.now() - start;
  console.log(`status=${res.statusCode} elapsed=${elapsed}ms`);
  console.log(JSON.stringify(res.body, null, 2));
}
