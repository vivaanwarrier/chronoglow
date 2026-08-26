// Unit test for the confusion-matrix / precision-recall math in
// src/benchmark.js, using a hand-constructed trial set with known answers.
// Run with: node scripts/test-benchmark.mjs
import {
  armTrial,
  recordIfArmed,
  getTrials,
  computeConfusionMatrix,
  computePrecisionRecall,
  clearTrials,
} from "../src/benchmark.js";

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

function trial(intended, predicted) {
  armTrial(intended);
  recordIfArmed(predicted, 0.9, 40);
}

clearTrials();

// fist: 3 correct, 1 misclassified as open_palm
trial("fist", "fist");
trial("fist", "fist");
trial("fist", "fist");
trial("fist", "open_palm");

// open_palm: 4 correct, 1 misclassified as fist (so fist also gets a false positive)
trial("open_palm", "open_palm");
trial("open_palm", "open_palm");
trial("open_palm", "open_palm");
trial("open_palm", "open_palm");
trial("open_palm", "fist");

assert(getTrials().length === 9, `expected 9 trials, got ${getTrials().length}`);

const matrix = computeConfusionMatrix();
assert(matrix.fist.fist === 3, `expected matrix.fist.fist === 3, got ${matrix.fist.fist}`);
assert(matrix.fist.open_palm === 1, `expected matrix.fist.open_palm === 1, got ${matrix.fist.open_palm}`);
assert(matrix.open_palm.open_palm === 4, `expected matrix.open_palm.open_palm === 4, got ${matrix.open_palm.open_palm}`);
assert(matrix.open_palm.fist === 1, `expected matrix.open_palm.fist === 1, got ${matrix.open_palm.fist}`);

const pr = computePrecisionRecall();
// fist: TP=3 (matrix.fist.fist), FP=1 (matrix.open_palm.fist), FN=1 (matrix.fist.open_palm)
assert(pr.fist.tp === 3, `expected fist.tp === 3, got ${pr.fist.tp}`);
assert(pr.fist.fp === 1, `expected fist.fp === 1, got ${pr.fist.fp}`);
assert(pr.fist.fn === 1, `expected fist.fn === 1, got ${pr.fist.fn}`);
assert(pr.fist.precision === 0.75, `expected fist.precision === 0.75, got ${pr.fist.precision}`);
assert(pr.fist.recall === 0.75, `expected fist.recall === 0.75, got ${pr.fist.recall}`);

// open_palm: TP=4, FP=1 (matrix.fist.open_palm), FN=1 (matrix.open_palm.fist)
assert(pr.open_palm.tp === 4, `expected open_palm.tp === 4, got ${pr.open_palm.tp}`);
assert(pr.open_palm.precision === 0.8, `expected open_palm.precision === 0.8, got ${pr.open_palm.precision}`);
assert(pr.open_palm.recall === 0.8, `expected open_palm.recall === 0.8, got ${pr.open_palm.recall}`);

// pinch/swipe_left/swipe_right/none: no trials -- precision/recall should be null (undefined denominator)
assert(pr.pinch.precision === null, `expected pinch.precision === null (no trials), got ${pr.pinch.precision}`);
assert(pr.pinch.recall === null, `expected pinch.recall === null (no trials), got ${pr.pinch.recall}`);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
