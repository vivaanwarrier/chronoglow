// Unit test for the pure gesture classification logic using synthetic
// landmark sequences (no camera/browser required). Run with:
//   node scripts/test-gesture-classifier.mjs
import { createGestureClassifier, LANDMARKS } from "../src/gestureClassifier.js";

let passed = 0;
let failed = 0;

function assert(condition, message) {
  if (condition) {
    passed += 1;
  } else {
    failed += 1;
    console.error(`FAIL: ${message}`);
  }
}

function pt(x, y, z = 0) {
  return { x, y, z };
}

/** Builds a 21-point hand at `center`, with fingertips at `tipRadius` from center. */
function makeHand(center, tipRadius, { pinch = false } = {}) {
  const landmarks = new Array(21).fill(null).map(() => pt(center.x, center.y));
  landmarks[LANDMARKS.WRIST] = pt(center.x, center.y + 0.05);
  landmarks[LANDMARKS.INDEX_MCP] = pt(center.x - 0.02, center.y);
  landmarks[LANDMARKS.MIDDLE_MCP] = pt(center.x, center.y - 0.01);
  landmarks[LANDMARKS.RING_MCP] = pt(center.x + 0.02, center.y);
  landmarks[LANDMARKS.PINKY_MCP] = pt(center.x + 0.03, center.y + 0.01);

  landmarks[LANDMARKS.THUMB_TIP] = pinch
    ? pt(center.x - 0.01, center.y - tipRadius * 0.2)
    : pt(center.x - tipRadius, center.y);
  landmarks[LANDMARKS.INDEX_TIP] = pinch
    ? pt(center.x, center.y - tipRadius * 0.2)
    : pt(center.x, center.y - tipRadius);
  landmarks[LANDMARKS.MIDDLE_TIP] = pt(center.x, center.y - tipRadius);
  landmarks[LANDMARKS.RING_TIP] = pt(center.x + tipRadius * 0.3, center.y - tipRadius * 0.9);
  landmarks[LANDMARKS.PINKY_TIP] = pt(center.x + tipRadius * 0.6, center.y - tipRadius * 0.7);

  return landmarks;
}

const thresholds = {
  fistMaxDistance: 0.55,
  openPalmMinDistance: 1.05,
  pinchMaxDistance: 0.35,
  swipeVelocityThreshold: 0.9,
  holdOpenPalmMs: 2000,
};

function newClassifier() {
  return createGestureClassifier({ getThresholds: () => thresholds });
}

// --- Test 1: fist (tips close to palm center) is classified as "fist" ---
{
  const c = newClassifier();
  const hand = makeHand({ x: 0.5, y: 0.5 }, 0.02);
  const { pose } = c.processFrame(hand, 0);
  assert(pose === "fist", `expected fist, got ${pose}`);
}

// --- Test 2: open palm (tips far from palm center) is classified as "open_palm" ---
{
  const c = newClassifier();
  const hand = makeHand({ x: 0.5, y: 0.5 }, 0.12);
  const { pose } = c.processFrame(hand, 0);
  assert(pose === "open_palm", `expected open_palm, got ${pose}`);
}

// --- Test 3: pinch (thumb+index close, other fingers extended) is classified as "pinch" ---
{
  const c = newClassifier();
  const hand = makeHand({ x: 0.5, y: 0.5 }, 0.12, { pinch: true });
  const { pose } = c.processFrame(hand, 0);
  assert(pose === "pinch", `expected pinch, got ${pose}`);
}

// --- Test 4: fast rightward palm motion fires a swipe-right event ---
{
  const c = newClassifier();
  let event = null;
  const xs = [0.3, 0.35, 0.42, 0.5, 0.58, 0.66];
  xs.forEach((x, i) => {
    const t = i * 40; // 40ms per frame ~ 25fps
    const hand = makeHand({ x, y: 0.5 }, 0.09);
    const res = c.processFrame(hand, t);
    if (res.event?.type === "swipe") event = res.event;
  });
  assert(event?.type === "swipe" && event.direction === "right", `expected swipe right, got ${JSON.stringify(event)}`);
}

// --- Test 5: fast leftward palm motion fires a swipe-left event ---
{
  const c = newClassifier();
  let event = null;
  const xs = [0.7, 0.65, 0.58, 0.5, 0.42, 0.34];
  xs.forEach((x, i) => {
    const t = i * 40;
    const hand = makeHand({ x, y: 0.5 }, 0.09);
    const res = c.processFrame(hand, t);
    if (res.event?.type === "swipe") event = res.event;
  });
  assert(event?.type === "swipe" && event.direction === "left", `expected swipe left, got ${JSON.stringify(event)}`);
}

// --- Test 6: sustained open palm for >=2000ms fires hold_open_palm exactly once ---
{
  const c = newClassifier();
  const events = [];
  for (let t = 0; t <= 2600; t += 100) {
    const hand = makeHand({ x: 0.5, y: 0.5 }, 0.12);
    const res = c.processFrame(hand, t);
    if (res.event?.type === "hold_open_palm") events.push(t);
  }
  assert(events.length === 1, `expected exactly 1 hold_open_palm event, got ${events.length}`);
  assert(events[0] >= 2000, `hold_open_palm fired too early at t=${events[0]}`);
}

// --- Test 7: releasing the hand (no landmarks) resets pose to "none" ---
{
  const c = newClassifier();
  c.processFrame(makeHand({ x: 0.5, y: 0.5 }, 0.12), 0);
  const { pose, poseChanged } = c.processFrame(null, 40);
  assert(pose === "none" && poseChanged === true, `expected pose reset to none, got ${pose}`);
}

// --- Test 8: no swipe is fired while pinching (pinch takes priority) ---
{
  const c = newClassifier();
  let sawSwipe = false;
  const xs = [0.3, 0.35, 0.42, 0.5, 0.58, 0.66];
  xs.forEach((x, i) => {
    const t = i * 40;
    const hand = makeHand({ x, y: 0.5 }, 0.12, { pinch: true });
    const res = c.processFrame(hand, t);
    if (res.event?.type === "swipe") sawSwipe = true;
  });
  assert(!sawSwipe, "swipe should not fire while pinching");
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
