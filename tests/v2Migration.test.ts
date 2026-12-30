import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { Miniflare } from "miniflare";
import { D1RemoteStorage, type D1DatabaseLike } from "@mintcd/sync-engine/storage";
import { schema } from "../sync.config.ts";
import { planV2ToV3Migration } from "../src/core/domain/v2Migration.ts";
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
  assert.equal(scope.highlightColors[0].id, "#aabbcc");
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
  } finally {
    await mf.dispose();
  }
});
