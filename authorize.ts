import type { AuthorizeFn } from "@mintcd/sync-engine/server";
import { evaluateSyncAuthorization } from "./src/core/auth/syncServerAuth.ts";

/**
 * Fail-closed authorization hook for `POST /api/sync`.
 * Only an explicit `true` permits the operation to reach Cloudflare D1.
 */
export const authorize: AuthorizeFn = (request, operation) => {
  const decision = evaluateSyncAuthorization({
    requestUrl: request.url,
    cookieHeader: request.headers.get("cookie"),
    originHeader: request.headers.get("origin"),
    secFetchSiteHeader: request.headers.get("sec-fetch-site"),
    operation,
  });
  return decision.ok;
};
