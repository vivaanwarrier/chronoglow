// Smoke test for api/agent.js without a real API key: verifies (1) the
// "no key configured" path, and (2) that a bogus key reaches Anthropic and
// comes back as a clean, handled AuthenticationError rather than a crash.
// Run with: node scripts/test-agent-endpoint.mjs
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

const context = {
  currentState: { hue: 0, brightness: 0.8, colorTempK: 4500, mode: "manual" },
  overrideHistory: [{ ts: Date.now() - 20 * 60 * 1000, type: "override_start", reason: "swipe" }],
};

// --- Test 1: missing ANTHROPIC_API_KEY ---
delete process.env.ANTHROPIC_API_KEY;
{
  const { default: handler } = await import(`../api/agent.js?t=${Date.now()}`);
  const res = makeRes();
  await handler({ method: "POST", body: { agentType: "coach", context } }, res);
  console.log("Test 1 (no key):", res.statusCode, res.body);
  if (res.statusCode !== 500 || !res.body?.error?.includes("ANTHROPIC_API_KEY")) {
    console.error("FAIL: expected 500 with a clear missing-key message");
    process.exit(1);
  }
}

// --- Test 2: bogus key -- real network round trip to Anthropic ---
process.env.ANTHROPIC_API_KEY = "sk-ant-invalid-test-key-0000000000000000000000000000";
{
  const { default: handler } = await import(`../api/agent.js?t=${Date.now()}`);
  const res = makeRes();
  await handler({ method: "POST", body: { agentType: "coach", context } }, res);
  console.log("Test 2 (bogus key):", res.statusCode, res.body);
  if (res.statusCode !== 500 || !res.body?.error?.toLowerCase().includes("authentication")) {
    console.error("FAIL: expected a handled authentication error, got:", res.statusCode, res.body);
    process.exit(1);
  }
}

// --- Test 3: invalid agentType is rejected before any network call ---
{
  const { default: handler } = await import(`../api/agent.js?t=${Date.now()}`);
  const res = makeRes();
  await handler({ method: "POST", body: { agentType: "bogus", context } }, res);
  console.log("Test 3 (bad agentType):", res.statusCode, res.body);
  if (res.statusCode !== 400) {
    console.error("FAIL: expected 400 for invalid agentType");
    process.exit(1);
  }
}

console.log("\nAll api/agent.js smoke tests passed.");
