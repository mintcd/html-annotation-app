import assert from "node:assert/strict";
import test from "node:test";
import { attachSyncWorker, syncScopeTag } from "@mintcd/sync-engine/worker";
import type { SyncTransport } from "@mintcd/sync-engine/client";
import type { LocalStorageAdapter } from "@mintcd/sync-engine/storage";
import { projectOrderedKV } from "@mintcd/sync-engine/projection";
import syncConfig from "../sync.config.ts";

function createFakeLocal(): LocalStorageAdapter {
  const plan = projectOrderedKV(syncConfig.schema, { role: "local", replica: "partial" });
  const seqByScope = new Map<string, number>();
  return {
    plan,
    async initialize() {},
    async setAuth() {},
    driver() {
      return {
        async query() {
          return { complete: true, rows: [] };
        },
        async write() {
          throw new Error("unused");
        },
      };
    },
    async getScopeState(scope) {
      return {
        scope,
        replica: "sw-replica",
        lastOriginSeq: 0,
        confirmedSeq: seqByScope.get(scope) ?? 0,
        acknowledgedOriginSeq: 0,
      };
    },
    async getStreams() {
      return [];
    },
    async getPending() {
      return [];
    },
    async query() {
      return { complete: true, rows: [] };
    },
    async commitOptimistic() {
      throw new Error("unused");
    },
    async rebase(scope, input) {
      const next = Math.max(seqByScope.get(scope) ?? 0, input.throughSeq);
      seqByScope.set(scope, next);
      return {
        confirmedSeq: next,
        conflicts: [],
        pendingCount: 0,
      };
    },
    async stageSnapshotPage() {},
    async activateStagedStream() {
      return { confirmedSeq: 0, conflicts: [], pendingCount: 0 };
    },
    async installSnapshot() {
      return { confirmedSeq: 0, conflicts: [], pendingCount: 0 };
    },
    async unsubscribeStream() {},
  };
}

test("attachSyncWorker handles message and Background Sync events for our schema without touching fetch", async () => {
  const listeners = new Map<string, (event: unknown) => void>();
  const broadcasts: unknown[] = [];
  const lockNames: string[] = [];

  const remote: SyncTransport = {
    async query() {
      return { complete: true, rows: [] };
    },
    async push() {
      return [];
    },
    async pull() {
      return { resyncRequired: false, throughSeq: 0, streamDeltas: [] };
    },
    async snapshot() {
      return { snapshotSeq: 0, rows: [] };
    },
  };

  const handle = attachSyncWorker(
    {
      addEventListener(type, listener) {
        listeners.set(type, listener);
      },
      removeEventListener(type) {
        listeners.delete(type);
      },
    },
    {
      schema: syncConfig.schema,
      dbName: syncConfig.dbName,
      endpoint: syncConfig.endpoint,
      replica: syncConfig.replica,
      local: createFakeLocal(),
      remote,
      locks: {
        async request(name, fn) {
          lockNames.push(name);
          return fn();
        },
      },
      createChannel() {
        return {
          postMessage(msg) {
            broadcasts.push(msg);
          },
          onmessage: null,
          close() {},
        };
      },
    },
  );

  // Never registers a fetch listener so Workbox and frame caches compose cleanly.
  assert.equal(listeners.has("fetch"), false);
  assert.equal(listeners.has("message"), true);
  assert.equal(listeners.has("sync"), true);

  let waitPromise: Promise<unknown> | undefined;
  listeners.get("message")!({
    data: { type: "sync-engine:sync", scope: "user:alice" },
    waitUntil(p: Promise<unknown>) {
      waitPromise = p;
    },
  });
  await waitPromise;

  let syncWait: Promise<unknown> | undefined;
  listeners.get("sync")!({
    tag: syncScopeTag("user:alice"),
    waitUntil(p: Promise<unknown>) {
      syncWait = p;
    },
  });
  await syncWait;

  assert.deepEqual(lockNames, ["sync-engine:user:alice", "sync-engine:user:alice"]);
  assert.equal(broadcasts.length >= 2, true);
  handle.detach();
});
