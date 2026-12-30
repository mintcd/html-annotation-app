import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { Miniflare } from "miniflare";
import { createDatabase } from "@mintcd/sync-engine/database";
import { D1RemoteStorage, type D1DatabaseLike } from "@mintcd/sync-engine/storage";
import { schema } from "../sync.config.ts";
import { highlightColorIdForHex } from "../src/core/domain/records.ts";
import { planV2ToV3Migration } from "../src/core/domain/v2Migration.ts";
import { deleteHighlightColor, upsertHighlightColor } from "../src/sync/syncWrites.ts";
import { renderV3SeedSql } from "../scripts/migrate-v2-to-v3.mjs";

test("plans v2->v3 migration resolving URL-keyed annotations/notes, missing websites, and orphans", () => {
  const plan = planV2ToV3Migration({
    websites: [
      {
        stream_id: "user:alice",
        id: "example-com",
        origin: "https://example.com",
        title: null,
        created_at: "2026-01-01T00:00:00.000Z",
        updated_at: "2026-01-01T00:00:00.000Z",
      },
    ],
    pages: [
      {
        stream_id: "user:alice",
        id: "page-1",
        url: "https://example.com/article?utm_source=feed",
        title: "Article",
        created_at: "2026-01-01T00:00:00.000Z",
        updated_at: "2026-01-02T00:00:00.000Z",
      },
      {
        stream_id: "user:alice",
        id: "page-2",
        url: "https://docs.other.dev/guide",
        title: null,
        created_at: "2026-01-03T00:00:00.000Z",
        updated_at: "2026-01-03T00:00:00.000Z",
      },
    ],
    annotations: [
      {
        stream_id: "user:alice",
        id: "ann-legacy-url",
        page_id: "https://example.com/article",
        exact: "hello",
        prefix: null,
        suffix: null,
        html: null,
        color: "#87ceeb",
        comment: null,
        created_at: "2026-01-02T00:00:00.000Z",
        updated_at: "2026-01-02T00:00:00.000Z",
      },
      {
        stream_id: "user:alice",
        id: "ann-orphan",
        page_id: "missing-page-id",
        exact: "orphan",
        created_at: "2026-01-02T00:00:00.000Z",
        updated_at: "2026-01-02T00:00:00.000Z",
      },
    ],
    pageNotes: [
      {
        stream_id: "user:alice",
        id: "note-legacy-url",
        page_id: "https://example.com/article?utm_source=feed",
        content: "Migrated note",
        format: null,
        created_at: "2026-01-02T00:00:00.000Z",
        updated_at: "2026-01-02T00:00:00.000Z",
      },
    ],
    highlightColors: [
      { stream_id: "user:alice", color: "#ABC", semantics: "Reference" },
    ],
    siteCookies: [
      { stream_id: "user:alice", site_id: "example-com", cookie: "sid=1", updated_at: "2026-01-01T00:00:00.000Z" },
    ],
  });

  assert.equal(plan.scopes.length, 1);
  const scope = plan.scopes[0];
  assert.equal(scope.scope, "user:alice");
  assert.equal(scope.websites.length, 2);
  assert.equal(scope.websites.some((w) => w.id === "docs-other-dev"), true);
  assert.equal(scope.annotations.length, 1);
  assert.equal(scope.annotations[0].values.page, "page-1");
  assert.equal(scope.annotations[0].values.comment, "");
  assert.equal(scope.pageNotes[0].values.page, "page-1");
  assert.equal(scope.highlightColors[0].id, highlightColorIdForHex("#aabbcc"));
  assert.equal(scope.highlightColors[0].values.hex_code, "#aabbcc");
  assert.equal(scope.highlightColors[0].values.semantics, "Reference");
  assert.equal(plan.warnings.length, 1);
  assert.equal(plan.warnings[0].id, "ann-orphan");
});

test("generated v3 seed SQL satisfies D1 foreign keys and bootstraps via D1RemoteStorage.snapshotPage", async () => {
  const plan = planV2ToV3Migration({
    websites: [
      {
        stream_id: "user:alice",
        id: "example-com",
        origin: "https://example.com",
        title: "Example",
        created_at: "2026-01-01T00:00:00.000Z",
        updated_at: "2026-01-01T00:00:00.000Z",
      },
    ],
    pages: [
      {
        stream_id: "user:alice",
        id: "page-1",
        url: "https://example.com/demo",
        title: "Demo",
        created_at: "2026-01-01T00:00:00.000Z",
        updated_at: "2026-01-01T00:00:00.000Z",
      },
    ],
    annotations: [
      {
        stream_id: "user:alice",
        id: "ann-1",
        page_id: "https://example.com/demo",
        exact: "quote",
        prefix: "pre ",
        suffix: " suf",
        html: "<span>quote</span>",
        color: "#90ee90",
        comment: "ok",
        created_at: "2026-01-01T00:00:00.000Z",
        updated_at: "2026-01-01T00:00:00.000Z",
      },
    ],
    pageNotes: [],
    highlightColors: [{ stream_id: "user:alice", color: "#90ee90", semantics: "Confirmed" }],
    siteCookies: [],
  });

  const mf = new Miniflare({
    cf: false,
    telemetry: { enabled: false },
    workers: [
      {
        config: {
          name: "v2-to-v3-migration-test",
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
    const db = await mf.getD1Database("DB");
    const initSql = fs.readFileSync(
      path.resolve("migrations/0011_sync_v3_initial.sql"),
      "utf8",
    );
    const seedSql = renderV3SeedSql(plan);
    await db.exec("PRAGMA foreign_keys = ON;");
    for (const stmt of `${initSql}\n${seedSql}`
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean)) {
      await db.prepare(stmt).run();
    }

    const storage = new D1RemoteStorage(db as unknown as D1DatabaseLike, schema);
    const pageSnap = await storage.snapshotPage("user:alice", {
      id: "s-pages",
      coverageMode: "fullEntity",
      entity: "Page",
    });
    assert.equal(pageSnap.snapshotSeq, 1);
    assert.equal(pageSnap.rows.length, 1);
    assert.equal(pageSnap.rows[0].values.website, "example-com");

    const annSnap = await storage.snapshotPage("user:alice", {
      id: "s-anns",
      coverageMode: "fullEntity",
      entity: "Annotation",
    });
    assert.equal(annSnap.rows.length, 1);
    assert.equal(annSnap.rows[0].values.page, "page-1");

    const colorSnap = await storage.snapshotPage("user:alice", {
      id: "s-colors",
      coverageMode: "fullEntity",
      entity: "HighlightColor",
    });
    assert.equal(colorSnap.rows.length, 1);
    assert.equal(colorSnap.rows[0].id, highlightColorIdForHex("#90ee90"));
    assert.equal(colorSnap.rows[0].values.hex_code, "#90ee90");
    assert.equal(colorSnap.rows[0].values.semantics, "Confirmed");
  } finally {
    await mf.dispose();
  }
});

test("0012_highlight_color_hex_code migrates hex ids to UUIDs, forces resync, and supports UUID CRUD", async () => {
  const mf = new Miniflare({
    cf: false,
    telemetry: { enabled: false },
    workers: [
      {
        config: {
          name: "highlight-color-hex-code-migration-test",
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
    const db = await mf.getD1Database("DB");
    const initSql = fs.readFileSync(
      path.resolve("migrations/0011_sync_v3_initial.sql"),
      "utf8",
    );
    const oldInitSql = initSql.replace(
      '  "hex_code" TEXT NOT NULL,\n',
      "",
    );
    await db.exec("PRAGMA foreign_keys = ON;");
    for (const stmt of oldInitSql
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean)) {
      await db.prepare(stmt).run();
    }

    // Seed pre-migration hex-keyed rows across two scopes plus sync metadata.
    await db.prepare(`INSERT INTO "sync_state" ("scope", "lastSeq", "minRetainedSeq") VALUES ('user:alice', 2, 1)`).run();
    await db.prepare(`INSERT INTO "sync_state" ("scope", "lastSeq", "minRetainedSeq") VALUES ('user:bob', 1, 1)`).run();
    await db.prepare(`INSERT INTO "app_HighlightColor" ("scope", "id", "_rev", "semantics") VALUES ('user:alice', '#87ceeb', 1, 'Reference')`).run();
    await db.prepare(`INSERT INTO "app_HighlightColor" ("scope", "id", "_rev", "semantics") VALUES ('user:alice', '#fff475', 2, 'Custom yellow')`).run();
    await db.prepare(`INSERT INTO "app_HighlightColor" ("scope", "id", "_rev", "semantics") VALUES ('user:bob', '#87ceeb', 1, 'Bob blue')`).run();
    await db.prepare(`INSERT INTO "sync_log" ("scope", "seq", "origin", "originSeq", "txId", "digest") VALUES ('user:alice', 1, 'tab-1', 1, 'tx-1', X'01')`).run();
    await db.prepare(`INSERT INTO "sync_change" ("scope", "seq", "position", "entity", "id", "kind", "beforePayload", "afterPayload") VALUES ('user:alice', 1, 0, 'HighlightColor', '#87ceeb', 'insert', NULL, X'01')`).run();

    const migrationSql = fs.readFileSync(
      path.resolve("migrations/0012_highlight_color_hex_code.sql"),
      "utf8",
    );
    for (const stmt of migrationSql
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean)) {
      await db.prepare(stmt).run();
    }

    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    const storage = new D1RemoteStorage(db as unknown as D1DatabaseLike, schema);

    const aliceSnap = await storage.snapshotPage("user:alice", {
      id: "s-hc",
      coverageMode: "fullEntity",
      entity: "HighlightColor",
    });
    assert.equal(aliceSnap.snapshotSeq, 3);
    assert.equal(aliceSnap.rows.length, 2);

    const defaultRow = aliceSnap.rows.find((row) => row.values.hex_code === "#87ceeb");
    const customRow = aliceSnap.rows.find((row) => row.values.hex_code === "#fff475");
    assert.ok(defaultRow);
    assert.equal(defaultRow.id, highlightColorIdForHex("#87ceeb"));
    assert.equal(defaultRow.values.semantics, "Reference");
    assert.ok(customRow);
    assert.match(customRow.id, uuidPattern);
    assert.equal(customRow.values.semantics, "Custom yellow");

    const bobSnap = await storage.snapshotPage("user:bob", {
      id: "s-hc-bob",
      coverageMode: "fullEntity",
      entity: "HighlightColor",
    });
    assert.equal(bobSnap.snapshotSeq, 2);
    assert.equal(bobSnap.rows.length, 1);
    assert.equal(bobSnap.rows[0].id, highlightColorIdForHex("#87ceeb"));
    assert.equal(bobSnap.rows[0].values.hex_code, "#87ceeb");
    assert.equal(bobSnap.rows[0].values.semantics, "Bob blue");

    // Pre-migration clients synced at seq 2 must be forced to snapshot-resync.
    const pull = await storage.pullDeltas(
      "user:alice",
      [{ id: "s-hc", coverageMode: "fullEntity", entity: "HighlightColor" }],
      2,
    );
    assert.equal(pull.resyncRequired, true);

    // Full UUID CRUD via syncWrites: create, in-place hex/semantics update, duplicate check, delete.
    const aliceDb = createDatabase(schema, storage.driver("user:alice"));
    const created = await upsertHighlightColor(aliceDb, {
      color: "#ABC",
      semantics: "New idea",
    });
    assert.match(created.id, uuidPattern);
    assert.equal(created.color, "#aabbcc");
    assert.equal(created.semantics, "New idea");

    const updated = await upsertHighlightColor(aliceDb, {
      id: created.id,
      color: "#123456",
      semantics: "Updated idea",
    });
    assert.equal(updated.id, created.id);
    assert.equal(updated.color, "#123456");
    assert.equal(updated.semantics, "Updated idea");

    await assert.rejects(
      () => upsertHighlightColor(aliceDb, { color: "#123456", semantics: "Duplicate" }),
      /That color already exists\./,
    );

    await deleteHighlightColor(aliceDb, created.id);
    const remaining = await aliceDb.from("HighlightColor").select().exec();
    assert.equal(remaining.rows.length, 2);
    assert.equal(remaining.rows.some((row) => row.id === created.id), false);
  } finally {
    await mf.dispose();
  }
});
