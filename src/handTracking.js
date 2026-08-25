// Webcam + MediaPipe HandLandmarker wiring. Runs the pure gesture
// classifier (gestureClassifier.js) against each video frame and reports
// results + telemetry. Kept separate from gestureController.js so the
// classification math stays testable without a camera.
import { getThresholds } from "./thresholds.js";
import { createGestureClassifier } from "./gestureClassifier.js";
import { logClassification, setSystemTelemetry } from "./telemetry.js";

const TASKS_VISION_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.0.1/vision_bundle.mjs";
const WASM_BASE_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.0.1/wasm";
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

/**
 * @param {{videoEl: HTMLVideoElement, onFrame: (result: object) => void, onError?: (err: Error) => void}} opts
 */
export function createHandTracker({ videoEl, onFrame, onError }) {
  const classifier = createGestureClassifier({ getThresholds });

  let handLandmarker = null;
  let stream = null;
  let running = false;
  let rafId = null;
  let lastVideoTime = -1;
  let frameCount = 0;
  let fpsWindowStart = 0;

  async function loadModel() {
    const { HandLandmarker, FilesetResolver } = await import(TASKS_VISION_URL);
    const vision = await FilesetResolver.forVisionTasks(WASM_BASE_URL);
    handLandmarker = await HandLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: MODEL_URL, delegate: "GPU" },
      runningMode: "VIDEO",
      numHands: 1,
    });
  }

  async function start() {
    try {
      await loadModel();
      stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 640, height: 480 },
        audio: false,
      });
      videoEl.srcObject = stream;
      await videoEl.play();
      setSystemTelemetry({ cameraError: null });
      running = true;
      fpsWindowStart = performance.now();
      loop();
      return true;
    } catch (err) {
      setSystemTelemetry({ cameraError: String(err?.message || err) });
      onError?.(err);
      return false;
    }
  }

  function loop() {
    if (!running) return;
    const now = performance.now();

    if (videoEl.readyState >= 2 && videoEl.currentTime !== lastVideoTime) {
      lastVideoTime = videoEl.currentTime;
      const captureStart = now;

      const result = handLandmarker.detectForVideo(videoEl, now);
      const landmarks = result.landmarks?.[0] ?? null;
      const confidence = result.handedness?.[0]?.[0]?.score ?? result.handednesses?.[0]?.[0]?.score ?? null;

      const { pose, poseChanged, event, features } = classifier.processFrame(landmarks, now);
      const latencyMs = performance.now() - captureStart;

      logClassification({ pose, event: event?.type ?? null, confidence, latencyMs });

      frameCount += 1;
      if (now - fpsWindowStart >= 1000) {
        setSystemTelemetry({
          fps: Math.round((frameCount * 1000) / (now - fpsWindowStart)),
          avgLatencyMs: Math.round(latencyMs * 10) / 10,
          handDetected: !!landmarks,
          lastHandDetectedAt: landmarks ? Date.now() : undefined,
          avgConfidence: confidence ?? 0,
        });
        frameCount = 0;
        fpsWindowStart = now;
      }

      onFrame({ pose, poseChanged, event, features, confidence, landmarks, latencyMs });
    }

    rafId = requestAnimationFrame(loop);
  }

  function stop() {
    running = false;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = null;
    if (stream) {
      stream.getTracks().forEach((track) => track.stop());
      stream = null;
    }
  }

  return { start, stop };
}
