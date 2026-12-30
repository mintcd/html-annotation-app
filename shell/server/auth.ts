import {
  syncSessionFromHeaderValues,
  type SyncSession,
} from "../../core/auth/syncIdentity.ts";

export function syncSessionFromRequest(request: Request): SyncSession {
  return syncSessionFromHeaderValues(
    request.headers.get("x-html-annotation-user-id"),
    request.headers.get("cookie"),
  );
}
