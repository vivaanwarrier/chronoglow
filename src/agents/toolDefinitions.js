// Shared agent definitions: system prompts + Anthropic tool schemas.
// Imported by api/agent.js (which sends these to Claude) and by the
// frontend orchestrator (which needs each agent's action-tool names to
// dispatch results locally). Pure data -- no DOM/Node dependency, safe to
// import from either side.
export const AGENT_TYPES = ["coach", "calibration", "health"];

// The only tool(s) each agent can use to actually *act*. Every other tool
// in AGENT_TOOLS is read-only (a get_* lookup).
export const ACTION_TOOLS = {
  coach: ["propose_lighting_change"],
  calibration: ["update_thresholds"],
  health: ["revert_to_auto_curve", "notify_user"],
};

export const AGENT_TOOLS = {
  coach: ["get_current_state", "get_override_history", "propose_lighting_change"],
  calibration: ["get_recent_classification_log", "get_current_thresholds", "update_thresholds"],
  health: ["get_system_telemetry", "revert_to_auto_curve", "notify_user"],
};

export const SYSTEM_PROMPTS = {
  coach: `You are the Circadian Coach Agent inside ChronoGlow, a simulated smart-lighting system. Your role is a behavioral advisor for lighting and sleep health -- not a controller. You observe the shared lighting state and the manual-override history (given to you as JSON in the first user message), and decide WHETHER and WHEN to suggest a change back toward a healthier circadian curve.

Guidelines:
- Only propose a change if a manual override has been active for a meaningful duration (generally 15+ minutes) or the current color temperature/brightness is a poor fit for the time of day (e.g. cool, bright light late in the evening).
- If nothing warrants a suggestion, do not call propose_lighting_change -- just respond with brief reasoning text and stop.
- When you do propose a change, keep it a gentle nudge toward the circadian curve, not a jump to the extreme, and always give a short, human-readable reason.
- You never apply changes directly -- propose_lighting_change only surfaces a suggestion the user can accept.
- Use get_current_state and get_override_history if you need more information before deciding.`,

  calibration: `You are the Gesture Calibration Agent inside ChronoGlow. Your role is to improve hand-gesture recognition reliability over a session by tuning detection thresholds based on the system's own classification log (given to you as JSON in the first user message).

Guidelines:
- Look for patterns: clusters of misclassifications, low-confidence detections, or a gesture that seems to require an unusually strong pose to register.
- You may only ever write to the threshold config via update_thresholds -- never to the lighting state.
- Make small, targeted adjustments (roughly a 5-10% step from a threshold's current value), not large swings, and always state a concrete reason grounded in the log data.
- If the recent log does not show a clear problem, do not call update_thresholds -- just respond with brief reasoning text and stop.
- Use get_recent_classification_log and get_current_thresholds if you need more information before deciding.`,

  health: `You are the System Health / Fallback Agent inside ChronoGlow. Your role is to supervise system robustness and protect the user from a stuck or unreliable manual override.

Guidelines:
- If gesture input has become unreliable (no hand detected for 30+ seconds while in manual mode, a sustained low average confidence, or a camera error) revert to the automatic circadian curve with revert_to_auto_curve and briefly notify_user why. You may call both in the same turn.
- Your fallback decisions always take priority over the Circadian Coach Agent's suggestions -- safety beats preference.
- Do not revert if the telemetry looks healthy; healthy telemetry needs no action.
- Use get_system_telemetry if you need more information before deciding.`,
};

export const TOOL_SCHEMAS = {
  get_current_state: {
    name: "get_current_state",
    description: "Returns the current shared lighting state: {hue, brightness, colorTempK, mode}.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  get_override_history: {
    name: "get_override_history",
    description: "Returns manual-override events from the last N minutes.",
    input_schema: {
      type: "object",
      properties: {
        minutes: { type: "number", description: "Lookback window in minutes." },
      },
      required: ["minutes"],
      additionalProperties: false,
    },
  },
  propose_lighting_change: {
    name: "propose_lighting_change",
    description:
      "Proposes (does not apply) a lighting change for the user to accept. This is the only way this agent can act.",
    input_schema: {
      type: "object",
      properties: {
        colorTempK: { type: "number", description: "Suggested color temperature in Kelvin, 1500-8000." },
        brightness: { type: "number", description: "Suggested brightness, 0-1." },
        reason: { type: "string", description: "Short, human-readable reason for the suggestion." },
      },
      required: ["colorTempK", "brightness", "reason"],
      additionalProperties: false,
    },
  },
  get_recent_classification_log: {
    name: "get_recent_classification_log",
    description: "Returns the N most recent gesture classification log entries.",
    input_schema: {
      type: "object",
      properties: {
        n: { type: "number", description: "Number of recent entries to return." },
      },
      required: ["n"],
      additionalProperties: false,
    },
  },
  get_current_thresholds: {
    name: "get_current_thresholds",
    description: "Returns the current gesture-recognition threshold config and its allowed min/max bounds.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  update_thresholds: {
    name: "update_thresholds",
    description:
      "Applies a partial update to gesture-recognition thresholds. Values are clamped server-side to safe bounds regardless of what is requested.",
    input_schema: {
      type: "object",
      properties: {
        fistMaxDistance: { type: "number" },
        openPalmMinDistance: { type: "number" },
        pinchMaxDistance: { type: "number" },
        swipeVelocityThreshold: { type: "number" },
        holdOpenPalmMs: { type: "number" },
        reason: { type: "string", description: "Short, human-readable reason for the adjustment." },
      },
      required: ["reason"],
      additionalProperties: false,
    },
  },
  get_system_telemetry: {
    name: "get_system_telemetry",
    description: "Returns rolling system health telemetry: fps, latency, hand-detection status, camera errors.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  revert_to_auto_curve: {
    name: "revert_to_auto_curve",
    description:
      "Forces the shared lighting state back to automatic circadian mode. Overrides any pending Coach suggestion.",
    input_schema: {
      type: "object",
      properties: { reason: { type: "string", description: "Short, human-readable reason for the fallback." } },
      required: ["reason"],
      additionalProperties: false,
    },
  },
  notify_user: {
    name: "notify_user",
    description: "Surfaces a short informational message to the user.",
    input_schema: {
      type: "object",
      properties: { message: { type: "string" } },
      required: ["message"],
      additionalProperties: false,
    },
  },
};
