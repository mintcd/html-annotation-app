import { syncSessionFromHeaderValues, type SyncSession } from "./syncIdentity.ts";

export type SyncAuthorizationOperation =
  | { readonly kind: "query" | "pull" | "snapshot"; readonly scope: string }
  | {
      readonly kind: "push";
      readonly scope: string;
      readonly transactions: readonly { readonly meta: { readonly scope: string } }[];
    };

export type SyncAuthorizationInput = {
  readonly requestUrl: string;
  readonly cookieHeader: string | null;
  readonly originHeader: string | null;
  readonly secFetchSiteHeader: string | null;
  readonly operation: SyncAuthorizationOperation;
};

export type SyncAuthorizationDecision =
  | { readonly ok: true; readonly session: SyncSession }
  | {
      readonly ok: false;
      readonly status: 401 | 403;
      readonly code: "unauthenticated" | "origin-denied" | "stream-denied";
      readonly message: string;
    };

/**
 * Pure, fail-closed authorization check for every incoming sync operation.
 * Ignores public identity headers, requires an authenticated session cookie,
 * exact same-origin `Origin`, no cross-site Fetch Metadata, and matching scope
 * across the top-level operation and every pushed transaction.
 */
export function evaluateSyncAuthorization(
  input: SyncAuthorizationInput,
): SyncAuthorizationDecision {
  let session: SyncSession;
  try {
    session = syncSessionFromHeaderValues(null, input.cookieHeader);
  } catch {
    return {
      ok: false,
      status: 401,
      code: "unauthenticated",
      message: "Sign in to synchronize.",
    };
  }

  if (!session.authenticated) {
    return {
      ok: false,
      status: 401,
      code: "unauthenticated",
      message: "Sign in to synchronize.",
    };
  }

  let expectedOrigin: string;
  try {
    expectedOrigin = new URL(input.requestUrl).origin;
  } catch {
    return {
      ok: false,
      status: 403,
      code: "origin-denied",
      message: "Sync request origin denied.",
    };
  }

  if (
    input.originHeader !== expectedOrigin
    || input.secFetchSiteHeader === "cross-site"
  ) {
    return {
      ok: false,
      status: 403,
      code: "origin-denied",
      message: "Sync request origin denied.",
    };
  }

  if (input.operation.scope !== session.streamId) {
    return {
      ok: false,
      status: 403,
      code: "stream-denied",
      message: "Sync stream denied.",
    };
  }

  if (
    input.operation.kind === "push"
    && !input.operation.transactions.every(
      (tx) => tx.meta.scope === input.operation.scope,
    )
  ) {
    return {
      ok: false,
      status: 403,
      code: "stream-denied",
      message: "Sync stream denied.",
    };
  }

  return { ok: true, session };
}
