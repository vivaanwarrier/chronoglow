// Serverless endpoint: the only place the Anthropic API key is used.
// Receives { agentType, context } from the frontend orchestrator, runs a
// bounded server-side tool-use loop against that agent's system prompt and
// tools (get_* tools resolve directly against the provided context -- no
// database, no persistence across requests), and returns the terminal
// action tool call(s) for the frontend to apply locally.
import Anthropic from "@anthropic-ai/sdk";
import { AGENT_TYPES, AGENT_TOOLS, ACTION_TOOLS, SYSTEM_PROMPTS, TOOL_SCHEMAS } from "../src/agents/toolDefinitions.js";
import { getThresholdBounds, clampThresholdPatch } from "../src/thresholds.js";

const MODEL_ID = process.env.CHRONOGLOW_MODEL_ID || "claude-opus-5";
const MAX_ITERATIONS = 4;
const MAX_TOKENS = 4096;

function buildToolExecutors(context) {
  return {
    get_current_state: () => context.currentState ?? {},
    get_override_history: (input) => {
      const minutes = typeof input?.minutes === "number" ? input.minutes : 30;
      const cutoff = Date.now() - minutes * 60 * 1000;
      return (context.overrideHistory ?? []).filter((e) => e.ts >= cutoff);
    },
    get_recent_classification_log: (input) => {
      const n = typeof input?.n === "number" ? input.n : 20;
      return (context.classificationLog ?? []).slice(-n);
    },
    get_current_thresholds: () => ({ thresholds: context.thresholds ?? {}, bounds: getThresholdBounds() }),
    get_system_telemetry: () => context.systemTelemetry ?? {},
  };
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed. Use POST." });
    return;
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    res.status(500).json({ error: "ANTHROPIC_API_KEY is not configured on the server." });
    return;
  }

  const { agentType, context } = req.body ?? {};
  if (!AGENT_TYPES.includes(agentType)) {
    res.status(400).json({ error: `Invalid agentType. Must be one of: ${AGENT_TYPES.join(", ")}` });
    return;
  }
  if (typeof context !== "object" || context === null) {
    res.status(400).json({ error: "Missing or invalid context object." });
    return;
  }

  const client = new Anthropic({ apiKey });
  const toolNames = AGENT_TOOLS[agentType];
  const tools = toolNames.map((name) => TOOL_SCHEMAS[name]);
  const actionToolNames = new Set(ACTION_TOOLS[agentType]);
  const toolExecutors = buildToolExecutors(context);

  const messages = [
    {
      role: "user",
      content: `Agent context (JSON):\n${JSON.stringify(context, null, 2)}\n\nDecide whether to act, using your tools as needed.`,
    },
  ];

  try {
    let actions = [];
    let lastText = "";

    for (let i = 0; i < MAX_ITERATIONS; i += 1) {
      const response = await client.messages.create({
        model: MODEL_ID,
        max_tokens: MAX_TOKENS,
        system: SYSTEM_PROMPTS[agentType],
        tools,
        messages,
      });

      const toolUseBlocks = response.content.filter((b) => b.type === "tool_use");
      const textBlocks = response.content.filter((b) => b.type === "text");
      const text = textBlocks.map((b) => b.text).join(" ").trim();
      if (text) lastText = text;

      if (toolUseBlocks.length === 0) break;

      const newActions = toolUseBlocks.filter((b) => actionToolNames.has(b.name));
      if (newActions.length > 0) {
        actions = newActions.map((b) => ({
          tool: b.name,
          input: b.name === "update_thresholds" ? clampThresholdPatch(b.input) : b.input,
        }));
        break;
      }

      messages.push({ role: "assistant", content: response.content });
      const toolResults = toolUseBlocks.map((block) => {
        const executor = toolExecutors[block.name];
        const result = executor ? executor(block.input) : { error: `Unknown tool: ${block.name}` };
        return { type: "tool_result", tool_use_id: block.id, content: JSON.stringify(result) };
      });
      messages.push({ role: "user", content: toolResults });
    }

    res.status(200).json({ agentType, actions, reasoning: lastText });
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) {
      res.status(500).json({ error: "Anthropic authentication failed -- check ANTHROPIC_API_KEY." });
    } else if (err instanceof Anthropic.RateLimitError) {
      res.status(429).json({ error: "Rate limited by Anthropic -- try again shortly." });
    } else if (err instanceof Anthropic.BadRequestError) {
      res.status(500).json({ error: `Anthropic request error: ${err.message}` });
    } else if (err instanceof Anthropic.APIError) {
      res.status(502).json({ error: `Anthropic API error: ${err.message}` });
    } else {
      res.status(500).json({ error: "Unexpected server error." });
    }
  }
}
