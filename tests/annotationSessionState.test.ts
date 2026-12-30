import assert from "node:assert/strict";
import test from "node:test";
import {
  MATCH_IDLE_FINALIZE_MS,
  MATCH_HARD_TIMEOUT_MS,
  MATCH_RETRY_DEBOUNCE_MS,
  createInitialMatchBatchState,
  finalizeMatchBatch,
  handleRelevantMutation,
  recordRetryAttempt,
  startMatchBatch,
} from "../src/core/annotation/sessionState.ts";

test("finalizes immediately when all annotations match on initial attempt", () => {
  const init = createInitialMatchBatchState();
  const next = startMatchBatch(init, {
    annotationIds: ["a1", "a2"],
    matchedIds: ["a1", "a2"],
    now: 1000,
  });

  assert.equal(next.state.status, "finalized");
  assert.deepEqual(next.state.pendingIds, []);
  assert.deepEqual(next.commands, [{ type: "finalize", unmatchedIds: [] }]);
});

test("schedules idle and max timers, debounces mutations, and finalizes remaining unmatched annotations", () => {
  const step = startMatchBatch(createInitialMatchBatchState(), {
    annotationIds: ["a1", "a2"],
    matchedIds: ["a1"],
    now: 1000,
  });

  assert.equal(step.state.status, "watching");
  assert.deepEqual(step.state.pendingIds, ["a2"]);
  assert.deepEqual(step.commands, [
    { type: "scheduleIdleFinalize", delayMs: MATCH_IDLE_FINALIZE_MS },
    { type: "scheduleMaxFinalize", delayMs: MATCH_HARD_TIMEOUT_MS },
  ]);

  const mutated = handleRelevantMutation(step.state, 1500);
  assert.deepEqual(mutated.commands, [
    { type: "scheduleRetry", delayMs: MATCH_RETRY_DEBOUNCE_MS },
    { type: "scheduleIdleFinalize", delayMs: MATCH_IDLE_FINALIZE_MS },
  ]);

  // Stale generation retry is ignored
  const stale = recordRetryAttempt(step.state, {
    generation: step.state.generation - 1,
    newlyMatchedIds: ["a2"],
    now: 1700,
  });
  assert.deepEqual(stale.state.pendingIds, ["a2"]);

  // Matching final remaining annotation finalizes cleanly
  const resolved = recordRetryAttempt(step.state, {
    generation: step.state.generation,
    newlyMatchedIds: ["a2"],
    now: 1700,
  });
  assert.equal(resolved.state.status, "finalized");
  assert.deepEqual(resolved.commands, [{ type: "finalize", unmatchedIds: [] }]);

  // Exceeding hard 10s cap finalizes with remaining unmatched IDs
  const expired = handleRelevantMutation(step.state, 1000 + MATCH_HARD_TIMEOUT_MS + 1);
  assert.equal(expired.state.status, "finalized");
  assert.deepEqual(expired.commands, [{ type: "finalize", unmatchedIds: ["a2"] }]);

  const explicitFinalize = finalizeMatchBatch(step.state);
  assert.deepEqual(explicitFinalize.commands, [{ type: "finalize", unmatchedIds: ["a2"] }]);
});
