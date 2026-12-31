import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { Miniflare } from "miniflare";
import { createDatabase } from "@mintcd/sync-engine/database";
import { createPendingTransaction } from "@mintcd/sync-engine/mutation";
import { handleSyncRequest, SYNC_CONTENT_TYPE } from "@mintcd/sync-engine/server";
import {
  D1RemoteStorage,
  decodePayload,
  encodePayload,
  type D1DatabaseLike,
} from "@mintcd/sync-engine/storage";
import { authorize } from "../authorize.ts";
import { schema } from "../sync.config.ts";

const FREE_PLAN_D1_CALL_LIMIT = 50;

function createBudgetedD1(db: D1DatabaseLike, limit = FREE_PLAN_D1_CALL_LIMIT) {
  let calls = 0;
  const rawStmts = new WeakMap<object, ReturnType<D1DatabaseLike["prepare"]>>();
  const check = (delta: number) => {
    calls += delta;
    if (calls > limit) {
      throw new Error(`Exceeded D1 per-invocation query budget: ${calls} > ${limit}`);
    }
  };

  const wrapStmt = (s: ReturnType<D1DatabaseLike["prepare"]>) => {
    const proxy: ReturnType<D1DatabaseLike["prepare"]> = {
      bind(...values: unknown[]) {
        return wrapStmt(s.bind(...values));
      },
      first() {
        check(1);
        return s.first();
      },
      all() {
        check(1);
        return s.all();
      },
      run() {
        check(1);
        return s.run();
      },
    };
    rawStmts.set(proxy, s);
    return proxy;
  };

  const wrapped: D1DatabaseLike = {
    prepare(query: string) {
      return wrapStmt(db.prepare(query));
    },
    batch(statements) {
      check(statements.length);
      return db.batch(statements.map((s) => rawStmts.get(s) ?? s));
    },
  };

  return {
    db: wrapped,
    reset() {
      calls = 0;
    },
    count() {
      return calls;
    },
  };
}

async function sendSyncOp(db: D1DatabaseLike, operation: unknown) {
  const storage = new D1RemoteStorage(db, schema);
  const req = new Request("https://app.example/api/sync", {
    method: "POST",
    headers: {
      "content-type": SYNC_CONTENT_TYPE,
      cookie: "html_annotation_user_id=alice",
      origin: "https://app.example",
      "sec-fetch-site": "same-origin",
    },
    body: encodePayload(operation) as BodyInit,
  });
  const res = await handleSyncRequest(req, storage, authorize, {}, { path: null });
  assert.equal(res.status, 200, await res.clone().text());
  return decodePayload(new Uint8Array(await res.arrayBuffer()));
}

test("v3 D1 pushes, disjoint field patches, atomic page deletion, pull, and snapshot stay within 50 D1 calls", async () => {
  const mf = new Miniflare({
    cf: false,
    telemetry: { enabled: false },
    workers: [
      {
        config: {
          name: "v3-d1-budget-test",
          compatibilityDate: "2026-10-01",
          manifest: {
            mainModule: "index.mjs",
            modules: {
              "index.mjs": {
                type: "esm",
                contents: "export default { fetch() { return new Response('ok'); } };",
              },
            },
          },
          env: { DB: { type: "d1", id: "DB" } },
        },
      },
    ],
  });

  try {
    const rawDb = (await mf.getD1Database("DB")) as unknown as D1DatabaseLike;
    const initSql = fs.readFileSync(
      path.resolve("migrations/0011_sync_v3_initial.sql"),
      "utf8",
    );
    for (const stmt of initSql
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean)) {
      await rawDb.prepare(stmt).run();
    }

    const budgeted = createBudgetedD1(rawDb);
    const scope = "user:alice";
    const now = "2026-12-30T12:00:00.000Z";
    const blueColorId = "00000000-0000-4000-8000-00000087ceeb";
    const greenColorId = "00000000-0000-4000-8000-00000090ee90";

    // 1. Atomic Website + Page + HighlightColor + Annotation + PageNote push
    budgeted.reset();
    const tx1 = createPendingTransaction({
      meta: { scope, origin: "tab-1", originSeq: 1, txId: "tx-seed" },
      guards: [
        { kind: "absent", entity: "Website", id: "example-com" },
        { kind: "absent", entity: "Page", id: "p1" },
      ],
      effects: [
        {
          kind: "insert",
          entity: "HighlightColor",
          id: blueColorId,
          values: { hex_code: "#87ceeb", semantics: "Reference" },
        },
        {
          kind: "insert",
          entity: "HighlightColor",
          id: greenColorId,
          values: { hex_code: "#90ee90", semantics: "Confirmed" },
        },
        {
          kind: "insert",
          entity: "Website",
          id: "example-com",
          values: { origin: "https://example.com", title: "Example", createdAt: now, updatedAt: now },
        },
        {
          kind: "insert",
          entity: "Page",
          id: "p1",
          values: { website: "example-com", url: "https://example.com/a", title: "A", createdAt: now, updatedAt: now },
        },
        {
          kind: "insert",
          entity: "Annotation",
          id: "a1",
          values: {
            page: "p1",
            exact: "hello",
            prefix: "",
            suffix: "",
            html: "",
            color: blueColorId,
            comment: "",
            createdAt: now,
            updatedAt: now,
          },
        },
        {
          kind: "insert",
          entity: "PageNote",
          id: "n1",
          values: { page: "p1", content: "note", format: "plain_text", createdAt: now, updatedAt: now },
        },
      ],
    });
    const push1 = (await sendSyncOp(budgeted.db, {
      kind: "push",
      scope,
      transactions: [tx1],
    })) as { kind: string; outcomes: { status: string }[] };
    assert.equal(push1.outcomes[0].status, "accepted", JSON.stringify(push1.outcomes[0]));
    assert.ok(budgeted.count() <= FREE_PLAN_D1_CALL_LIMIT, `push1 used ${budgeted.count()} calls`);

    // 2. Disjoint field patches from two devices both succeed (comment vs color)
    budgeted.reset();
    const txComment = createPendingTransaction({
      meta: { scope, origin: "tab-1", originSeq: 2, txId: "tx-comment" },
      guards: [{ kind: "fieldEquals", entity: "Annotation", id: "a1", arrow: "comment", value: "" }],
      effects: [{ kind: "patch", entity: "Annotation", id: "a1", values: { comment: "from tab 1" } }],
    });
    const txColor = createPendingTransaction({
      meta: { scope, origin: "tab-2", originSeq: 1, txId: "tx-color" },
      guards: [{ kind: "fieldEquals", entity: "Annotation", id: "a1", arrow: "color", value: blueColorId }],
      effects: [{ kind: "patch", entity: "Annotation", id: "a1", values: { color: greenColorId } }],
    });
    const push2 = (await sendSyncOp(budgeted.db, {
      kind: "push",
      scope,
      transactions: [txComment],
    })) as { outcomes: { status: string }[] };
    assert.equal(push2.outcomes[0].status, "accepted");

    budgeted.reset();
    const push3 = (await sendSyncOp(budgeted.db, {
      kind: "push",
      scope,
      transactions: [txColor],
    })) as { outcomes: { status: string }[] };
    assert.equal(push3.outcomes[0].status, "accepted");

    const serverDb = createDatabase(schema, new D1RemoteStorage(rawDb, schema).driver(scope));
    const merged = (await serverDb.from("Annotation").select().whereId("a1").exec()).rows[0];
    assert.equal(merged.values.comment, "from tab 1");
    assert.equal(merged.values.color, greenColorId);

    // 3. Snapshot + pull under 50-call budget
    budgeted.reset();
    await sendSyncOp(budgeted.db, {
      kind: "snapshot",
      scope,
      stream: { id: "s-pages", coverageMode: "fullEntity", entity: "Page" },
      limit: 50,
    });
    assert.ok(budgeted.count() <= FREE_PLAN_D1_CALL_LIMIT);

    budgeted.reset();
    await sendSyncOp(budgeted.db, {
      kind: "pull",
      scope,
      streams: [{ id: "s-pages", coverageMode: "fullEntity", entity: "Page" }],
      afterSeq: 0,
    });
    assert.ok(budgeted.count() <= FREE_PLAN_D1_CALL_LIMIT);

    // 4. Atomic Page + Annotation + PageNote delete under 50-call budget
    budgeted.reset();
    const txDelete = createPendingTransaction({
      meta: { scope, origin: "tab-1", originSeq: 3, txId: "tx-delete-page" },
      guards: [],
      effects: [
        { kind: "delete", entity: "Annotation", id: "a1" },
        { kind: "delete", entity: "PageNote", id: "n1" },
        { kind: "delete", entity: "Page", id: "p1" },
      ],
    });
    const pushDel = (await sendSyncOp(budgeted.db, {
      kind: "push",
      scope,
      transactions: [txDelete],
    })) as { outcomes: { status: string }[] };
    assert.equal(pushDel.outcomes[0].status, "accepted");
    assert.ok(budgeted.count() <= FREE_PLAN_D1_CALL_LIMIT);

    const remainingPages = await serverDb.from("Page").select().exec();
    const remainingAnns = await serverDb.from("Annotation").select().exec();
    assert.equal(remainingPages.rows.length, 0);
    assert.equal(remainingAnns.rows.length, 0);
  } finally {
    await mf.dispose();
  }
});
