// Pure gesture classification logic — no MediaPipe/DOM dependency, so it's
// unit-testable with synthetic landmark arrays (see scripts/test-gesture-classifier.mjs).
//
// Landmark indices follow MediaPipe's 21-point hand model.
export const LANDMARKS = {
  WRIST: 0,
  THUMB_TIP: 4,
  INDEX_MCP: 5,
  INDEX_TIP: 8,
  MIDDLE_MCP: 9,
  MIDDLE_TIP: 12,
  RING_MCP: 13,
  RING_TIP: 16,
  PINKY_MCP: 17,
  PINKY_TIP: 20,
};

const SWIPE_COOLDOWN_MS = 600;
const SWIPE_WINDOW_MS = 250;

function dist(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = (a.z ?? 0) - (b.z ?? 0);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function average(points) {
  const sum = points.reduce(
    (acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y, z: acc.z + (p.z ?? 0) }),
    { x: 0, y: 0, z: 0 }
  );
  return { x: sum.x / points.length, y: sum.y / points.length, z: sum.z / points.length };
}

/**
 * Derives normalized features from raw hand landmarks. Distances are
 * normalized by palm size (wrist-to-middle-MCP) so thresholds hold
 * regardless of how close the hand is to the camera.
 */
export function extractHandFeatures(landmarks) {
  const wrist = landmarks[LANDMARKS.WRIST];
  const middleMcp = landmarks[LANDMARKS.MIDDLE_MCP];
  const palmSize = Math.max(dist(wrist, middleMcp), 1e-4);

  const palmCenter = average([
    wrist,
    landmarks[LANDMARKS.INDEX_MCP],
    landmarks[LANDMARKS.MIDDLE_MCP],
    landmarks[LANDMARKS.RING_MCP],
    landmarks[LANDMARKS.PINKY_MCP],
  ]);

  const tipIds = [
    LANDMARKS.THUMB_TIP,
    LANDMARKS.INDEX_TIP,
    LANDMARKS.MIDDLE_TIP,
    LANDMARKS.RING_TIP,
    LANDMARKS.PINKY_TIP,
  ];
  const tipDistances = tipIds.map((id) => dist(landmarks[id], palmCenter) / palmSize);
  const avgTipDistance = tipDistances.reduce((a, b) => a + b, 0) / tipDistances.length;
  const thumbIndexDistance =
    dist(landmarks[LANDMARKS.THUMB_TIP], landmarks[LANDMARKS.INDEX_TIP]) / palmSize;

  return { palmCenter, palmSize, tipDistances, avgTipDistance, thumbIndexDistance };
}

function classifyStaticPose(features, thresholds) {
  if (features.thumbIndexDistance <= thresholds.pinchMaxDistance) return "pinch";
  if (features.avgTipDistance <= thresholds.fistMaxDistance) return "fist";
  if (features.avgTipDistance >= thresholds.openPalmMinDistance) return "open_palm";
  return "neutral";
}

/**
 * Stateful classifier: turns a stream of per-frame landmark readings into
 * discrete gesture events (swipe, hold-to-reset) plus a continuous static
 * pose (fist / open_palm / pinch / neutral / none).
 *
 * @param {{getThresholds: () => object}} deps
 */
export function createGestureClassifier({ getThresholds }) {
  let xHistory = [];
  let lastPose = "none";
  let openPalmSince = null;
  let holdFired = false;
  let lastSwipeAt = -Infinity;

  function reset() {
    xHistory = [];
    lastPose = "none";
    openPalmSince = null;
    holdFired = false;
  }

  /**
   * @param {Array<{x:number,y:number,z?:number}>|null} landmarks single hand, or null if none detected
   * @param {number} timestampMs monotonic timestamp (e.g. performance.now())
   */
  function processFrame(landmarks, timestampMs) {
    const thresholds = getThresholds();

    if (!landmarks || landmarks.length < 21) {
      const poseChanged = lastPose !== "none";
      reset();
      return { pose: "none", poseChanged, event: null, features: null };
    }

    const features = extractHandFeatures(landmarks);
    const pose = classifyStaticPose(features, thresholds);
    const poseChanged = pose !== lastPose;
    lastPose = pose;

    xHistory.push({ x: features.palmCenter.x, t: timestampMs });
    while (xHistory.length > 1 && timestampMs - xHistory[0].t > SWIPE_WINDOW_MS) xHistory.shift();

    let event = null;

    if (pose !== "pinch" && xHistory.length >= 2) {
      const first = xHistory[0];
      const last = xHistory[xHistory.length - 1];
      const dt = (last.t - first.t) / 1000;
      if (dt > 0.03) {
        const velocity = (last.x - first.x) / dt;
        if (
          Math.abs(velocity) >= thresholds.swipeVelocityThreshold &&
          timestampMs - lastSwipeAt > SWIPE_COOLDOWN_MS
        ) {
          event = { type: "swipe", direction: velocity > 0 ? "right" : "left", velocity };
          lastSwipeAt = timestampMs;
          xHistory = [];
        }
      }
    }

    if (pose === "open_palm") {
      if (openPalmSince === null) openPalmSince = timestampMs;
      if (!holdFired && timestampMs - openPalmSince >= thresholds.holdOpenPalmMs) {
        holdFired = true;
        event = event ?? { type: "hold_open_palm" };
      }
    } else {
      openPalmSince = null;
      holdFired = false;
    }

    return { pose, poseChanged, event, features };
  }

  return { processFrame, reset };
}
