export const MATCH_RETRY_DEBOUNCE_MS = 150;
export const MATCH_IDLE_FINALIZE_MS = 1_500;
export const MATCH_HARD_TIMEOUT_MS = 10_000;

export type MatchBatchState = {
  readonly generation: number;
  readonly status: "idle" | "watching" | "finalized";
  readonly pendingIds: readonly string[];
  readonly matchedIds: readonly string[];
  readonly startedAt: number;
  readonly lastAttemptAt: number;
};

export type MatchBatchCommand =
  | { readonly type: "scheduleRetry"; readonly delayMs: number }
  | { readonly type: "scheduleIdleFinalize"; readonly delayMs: number }
  | { readonly type: "scheduleMaxFinalize"; readonly delayMs: number }
  | { readonly type: "finalize"; readonly unmatchedIds: readonly string[] };

export type MatchBatchTransition = {
  readonly state: MatchBatchState;
  readonly commands: readonly MatchBatchCommand[];
};

export function createInitialMatchBatchState(generation = 0): MatchBatchState {
  return {
    generation,
    status: "idle",
    pendingIds: [],
    matchedIds: [],
    startedAt: 0,
    lastAttemptAt: 0,
  };
}

/**
 * Start a bounded dynamic-page matching cycle for `annotationIds`.
 * Records the first attempt result immediately; if all matched, finalizes cleanly,
 * otherwise schedules bounded idle and hard-cap finalization timers.
 */
export function startMatchBatch(
  previous: MatchBatchState,
  input: {
    readonly annotationIds: readonly string[];
    readonly matchedIds: readonly string[];
    readonly now: number;
  },
): MatchBatchTransition {
  const generation = previous.generation + 1;
  const matchedSet = new Set(input.matchedIds);
  const pendingIds = input.annotationIds.filter((id) => !matchedSet.has(id));

  if (pendingIds.length === 0) {
    return {
      state: {
        generation,
        status: "finalized",
        pendingIds: [],
        matchedIds: [...input.matchedIds],
        startedAt: input.now,
        lastAttemptAt: input.now,
      },
      commands: [{ type: "finalize", unmatchedIds: [] }],
    };
  }

  return {
    state: {
      generation,
      status: "watching",
      pendingIds,
      matchedIds: [...input.matchedIds],
      startedAt: input.now,
      lastAttemptAt: input.now,
    },
    commands: [
      { type: "scheduleIdleFinalize", delayMs: MATCH_IDLE_FINALIZE_MS },
      { type: "scheduleMaxFinalize", delayMs: MATCH_HARD_TIMEOUT_MS },
    ],
  };
}

/**
 * Handle a relevant DOM mutation observed while waiting for unmatched annotations.
 */
export function handleRelevantMutation(
  state: MatchBatchState,
  now: number,
): MatchBatchTransition {
  if (state.status !== "watching" || state.pendingIds.length === 0) {
    return { state, commands: [] };
  }

  const remainingMs = MATCH_HARD_TIMEOUT_MS - (now - state.startedAt);
  if (remainingMs <= 0) {
    return finalizeMatchBatch(state);
  }

  return {
    state,
    commands: [
      { type: "scheduleRetry", delayMs: Math.min(MATCH_RETRY_DEBOUNCE_MS, remainingMs) },
      { type: "scheduleIdleFinalize", delayMs: Math.min(MATCH_IDLE_FINALIZE_MS, remainingMs) },
    ],
  };
}

/**
 * Record the outcome of a retry attempt against currently unmatched annotations.
 */
export function recordRetryAttempt(
  state: MatchBatchState,
  input: {
    readonly generation: number;
    readonly newlyMatchedIds: readonly string[];
    readonly now: number;
  },
): MatchBatchTransition {
  if (state.status !== "watching" || input.generation !== state.generation) {
    return { state, commands: [] };
  }

  const matchedSet = new Set([...state.matchedIds, ...input.newlyMatchedIds]);
  const pendingIds = state.pendingIds.filter((id) => !matchedSet.has(id));
  const nextState: MatchBatchState = {
    ...state,
    pendingIds,
    matchedIds: [...matchedSet],
    lastAttemptAt: input.now,
  };

  if (pendingIds.length === 0) {
    return {
      state: { ...nextState, status: "finalized" },
      commands: [{ type: "finalize", unmatchedIds: [] }],
    };
  }

  const remainingMs = MATCH_HARD_TIMEOUT_MS - (input.now - state.startedAt);
  if (remainingMs <= 0) {
    return finalizeMatchBatch(nextState);
  }

  return { state: nextState, commands: [] };
}

/**
 * Finalize a watching batch when either the idle timeout or hard cap expires.
 */
export function finalizeMatchBatch(state: MatchBatchState): MatchBatchTransition {
  if (state.status !== "watching") {
    return { state, commands: [] };
  }

  return {
    state: { ...state, status: "finalized" },
    commands: [{ type: "finalize", unmatchedIds: [...state.pendingIds] }],
  };
}

export function isCurrentLoadGeneration(
  activeGeneration: number,
  candidateGeneration: number,
): boolean {
  return activeGeneration === candidateGeneration;
}
