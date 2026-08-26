// Frontend agent orchestrator: gathers context, calls /api/agent on each
// agent's own schedule, and dispatches the resulting action(s) locally.
// This is the only module allowed to apply agent decisions to shared state.
import { getState, setState } from "./../state.js";
import {
  getRecentClassifications,
  getOverrideHistory,
  getSystemTelemetry,
  logOverride,
  exportTelemetry,
} from "./../telemetry.js";
import { getThresholds, updateThresholds } from "./../thresholds.js";

const COACH_INTERVAL_MS = 90_000;
const CALIBRATION_LOG_STEP = 20;
const CALIBRATION_COOLDOWN_MS = 60_000;
const HEALTH_CHECK_INTERVAL_MS = 5_000;
const HEALTH_COOLDOWN_MS = 60_000;
const HAND_LOST_THRESHOLD_MS = 30_000;

// A "classified gesture" for calibration purposes is a recognized pose or
// event -- not every raw camera frame (most frames are "no hand"/"neutral"
// background noise at ~30fps, and counting those would fire this agent
// every few seconds just from the camera being on).
function isGestureEntry(entry) {
  return entry.event || entry.pose === "fist" || entry.pose === "open_palm" || entry.pose === "pinch";
}

const decisionLog = [];
const listeners = new Set();

function notify() {
  const snapshot = [...decisionLog];
  for (const listener of listeners) listener(snapshot);
}

function record(entry) {
  decisionLog.push({ ts: Date.now(), ...entry });
  if (decisionLog.length > 100) decisionLog.shift();
  notify();
}

export function subscribeAgentLog(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getAgentLog() {
  return [...decisionLog];
}

async function callAgent(agentType, context) {
  const res = await fetch("/api/agent", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ agentType, context }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(body?.error || `Agent request failed (${res.status})`);
  }
  return body; // { agentType, actions, reasoning }
}

/**
 * @param {{onCoachProposal?: (proposal: object) => void, onNotify?: (message: string) => void}} handlers
 */
export function createAgentOrchestrator(handlers = {}) {
  let disabled = false;
  let lastHealthCallAt = 0;
  let lastCalibrationCallAt = 0;
  let lastCalibrationLogLength = 0;
  let pendingProposal = null;

  function disableWithReason(reason) {
    disabled = true;
    record({ agentType: "system", disabled: true, reasoning: reason });
  }

  async function runCoach() {
    if (disabled) return;
    try {
      const context = {
        currentState: getState(),
        overrideHistory: getOverrideHistory(120),
      };
      const { actions, reasoning } = await callAgent("coach", context);
      record({ agentType: "coach", actions, reasoning });

      const proposal = actions.find((a) => a.tool === "propose_lighting_change");
      if (proposal) {
        pendingProposal = proposal.input;
        handlers.onCoachProposal?.(proposal.input);
      }
    } catch (err) {
      handleAgentError("coach", err);
    }
  }

  async function runCalibration() {
    if (disabled) return;
    try {
      const context = {
        classificationLog: getRecentClassifications(50),
        thresholds: getThresholds(),
      };
      const { actions, reasoning } = await callAgent("calibration", context);
      record({ agentType: "calibration", actions, reasoning });

      const update = actions.find((a) => a.tool === "update_thresholds");
      if (update) {
        const { reason, ...patch } = update.input;
        updateThresholds(patch);
      }
    } catch (err) {
      handleAgentError("calibration", err);
    }
  }

  async function runHealth() {
    if (disabled) return;
    try {
      const context = { systemTelemetry: getSystemTelemetry(), currentState: getState() };
      const { actions, reasoning } = await callAgent("health", context);
      record({ agentType: "health", actions, reasoning });

      const revert = actions.find((a) => a.tool === "revert_to_auto_curve");
      if (revert) {
        // Arbitration rule: Health's fallback overrides any pending Coach suggestion.
        pendingProposal = null;
        const prev = getState();
        if (prev.mode === "manual") {
          logOverride({ type: "override_end", reason: "system_health_fallback", from: prev });
        }
        setState({ mode: "auto" });
      }
      const message = actions.find((a) => a.tool === "notify_user");
      if (message) handlers.onNotify?.(message.input.message);
    } catch (err) {
      handleAgentError("health", err);
    }
  }

  function handleAgentError(agentType, err) {
    const message = String(err?.message || err);
    record({ agentType, error: message });
    if (message.includes("ANTHROPIC_API_KEY is not configured")) {
      disableWithReason("ANTHROPIC_API_KEY is not configured on the server -- pausing agents.");
    }
  }

  function maybeRunHealthCheck() {
    if (disabled) return;
    const telemetry = getSystemTelemetry();
    const state = getState();
    const now = Date.now();
    if (now - lastHealthCallAt < HEALTH_COOLDOWN_MS) return;

    const handLostTooLong =
      state.mode === "manual" &&
      telemetry.lastHandDetectedAt &&
      now - telemetry.lastHandDetectedAt > HAND_LOST_THRESHOLD_MS;
    const cameraBroken = state.mode === "manual" && !!telemetry.cameraError;

    if (handLostTooLong || cameraBroken) {
      lastHealthCallAt = now;
      runHealth();
    }
  }

  function maybeRunCalibration() {
    if (disabled) return;
    const now = Date.now();
    if (now - lastCalibrationCallAt < CALIBRATION_COOLDOWN_MS) return;

    const gestureCount = getRecentClassifications(1000).filter(isGestureEntry).length;
    if (gestureCount - lastCalibrationLogLength >= CALIBRATION_LOG_STEP) {
      lastCalibrationLogLength = gestureCount;
      lastCalibrationCallAt = now;
      runCalibration();
    }
  }

  function acceptProposal() {
    if (!pendingProposal) return;
    const { colorTempK, brightness } = pendingProposal;
    setState({ mode: "auto", colorTempK, brightness });
    pendingProposal = null;
  }

  function dismissProposal() {
    pendingProposal = null;
  }

  let coachTimer = null;
  let healthTimer = null;

  function start() {
    if (coachTimer || healthTimer) return;
    coachTimer = setInterval(() => {
      // Coach only has something to evaluate while an override is active --
      // skip the API call entirely otherwise (this is the only thing
      // standing between an idle open tab and a real charge every 90s).
      if (getState().mode === "manual") runCoach();
    }, COACH_INTERVAL_MS);
    healthTimer = setInterval(() => {
      maybeRunHealthCheck();
      maybeRunCalibration();
    }, HEALTH_CHECK_INTERVAL_MS);
  }

  function stop() {
    clearInterval(coachTimer);
    clearInterval(healthTimer);
    coachTimer = null;
    healthTimer = null;
  }

  return {
    start,
    stop,
    runCoach,
    runCalibration,
    runHealth,
    acceptProposal,
    dismissProposal,
    isDisabled: () => disabled,
  };
}

export function exportAgentLog() {
  return { ...exportTelemetry(), agentLog: getAgentLog() };
}
