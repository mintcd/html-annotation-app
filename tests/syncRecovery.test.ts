import assert from "node:assert/strict";
import test from "node:test";
import { SyncHttpError } from "@mintcd/sync-engine/client";
import {
  formatSyncError,
  isLocalSyncStorageError,
} from "../src/core/auth/syncRecovery.ts";

test("classifies IndexedDB DOMExceptions as local sync storage errors", () => {
  for (const name of ["VersionError", "NotFoundError", "InvalidStateError", "UnknownError", "DataError"]) {
    const error = new DOMException("Storage schema damaged", name);
    assert.equal(isLocalSyncStorageError(error), true, name);
  }
  assert.equal(isLocalSyncStorageError("IndexedDB object store not found"), true);
});

test("never classifies HTTP, auth, network, or conflict errors as local corruption", () => {
  assert.equal(isLocalSyncStorageError(new SyncHttpError(401, "Unauthorized")), false);
  assert.equal(isLocalSyncStorageError(new SyncHttpError(403, "Forbidden")), false);
  assert.equal(isLocalSyncStorageError(new SyncHttpError(500, "D1 failed")), false);
  assert.equal(isLocalSyncStorageError(new TypeError("Failed to fetch")), false);
  assert.equal(isLocalSyncStorageError({ name: "HttpError", httpStatus: 503, message: "Unavailable" }), false);
  assert.equal(isLocalSyncStorageError("SyncHttpError HTTP 500: Internal Error"), false);
  assert.equal(isLocalSyncStorageError(undefined), false);
});

test("formats sanitized diagnostics including name, code, and HTTP status", () => {
  const httpErr = new SyncHttpError(403, "Sync request denied");
  assert.match(formatSyncError(httpErr), /SyncHttpError \/ HTTP 403:.*Sync request denied/);
  assert.equal(formatSyncError("plain message"), "plain message");
});
