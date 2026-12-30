import assert from "node:assert/strict";
import test from "node:test";
import { resetLocalSyncStorage } from "../shell/sync/resetSyncReplica.ts";

test("resetLocalSyncStorage acquires per-scope Web Lock, clears registry, and deletes only sync dbName", async () => {
  const events: string[] = [];

  await resetLocalSyncStorage({
    scope: "user:alice",
    dbName: "html-annotation",
    locks: {
      async request(name, fn) {
        events.push(`lock:${name}`);
        return fn();
      },
    },
    clearRegistry() {
      events.push("clearRegistry");
    },
    async deleteDatabase(name) {
      events.push(`delete:${name}`);
    },
  });

  assert.deepEqual(events, [
    "lock:sync-engine:user:alice",
    "clearRegistry",
    "delete:html-annotation",
  ]);
});

test("resetLocalSyncStorage propagates deletion errors cleanly", async () => {
  await assert.rejects(
    () =>
      resetLocalSyncStorage({
        scope: "user:alice",
        dbName: "html-annotation",
        clearRegistry() {},
        async deleteDatabase() {
          throw new Error("Close other tabs using this app, then retry the reset.");
        },
      }),
    /Close other tabs/,
  );
});
