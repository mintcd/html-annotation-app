-- Migrate app_Annotation.color from hex strings to app_HighlightColor.id foreign keys.
-- Advance sync_state and prune sync_change so existing browser replicas automatically
-- resync Annotation and HighlightColor snapshots with the new UUID references.

INSERT OR IGNORE INTO "app_HighlightColor" ("scope", "id", "_rev", "hex_code", "semantics")
SELECT DISTINCT
  a."scope",
  '00000000-0000-4000-8000-00000087ceeb',
  1,
  '#87ceeb',
  'Reference'
FROM "app_Annotation" a
WHERE NOT EXISTS (
  SELECT 1
  FROM "app_HighlightColor" c
  WHERE c."scope" = a."scope"
);

CREATE TABLE "app_Annotation_new" (
  "scope" TEXT NOT NULL,
  "id" TEXT NOT NULL,
  "_rev" INTEGER NOT NULL CHECK ("_rev" >= 1 AND "_rev" <= 9007199254740991),
  "page" TEXT NOT NULL,
  "exact" TEXT NOT NULL,
  "prefix" TEXT NOT NULL,
  "suffix" TEXT NOT NULL,
  "html" TEXT NOT NULL,
  "color" TEXT NOT NULL,
  "comment" TEXT NOT NULL,
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL,
  PRIMARY KEY ("scope", "id"),
  FOREIGN KEY ("scope", "page") REFERENCES "app_Page" ("scope", "id") DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY ("scope", "color") REFERENCES "app_HighlightColor" ("scope", "id") DEFERRABLE INITIALLY DEFERRED
);

INSERT INTO "app_Annotation_new" (
  "scope",
  "id",
  "_rev",
  "page",
  "exact",
  "prefix",
  "suffix",
  "html",
  "color",
  "comment",
  "createdAt",
  "updatedAt"
)
SELECT
  a."scope",
  a."id",
  a."_rev",
  a."page",
  a."exact",
  a."prefix",
  a."suffix",
  a."html",
  COALESCE(
    (
      SELECT c."id"
      FROM "app_HighlightColor" c
      WHERE c."scope" = a."scope"
        AND c."id" = a."color"
      LIMIT 1
    ),
    (
      SELECT c."id"
      FROM "app_HighlightColor" c
      WHERE c."scope" = a."scope"
        AND lower(trim(c."hex_code")) = lower(trim(a."color"))
      ORDER BY c."id" ASC
      LIMIT 1
    ),
    (
      SELECT c."id"
      FROM "app_HighlightColor" c
      WHERE c."scope" = a."scope"
        AND c."id" = '00000000-0000-4000-8000-00000087ceeb'
      LIMIT 1
    ),
    (
      SELECT c."id"
      FROM "app_HighlightColor" c
      WHERE c."scope" = a."scope"
      ORDER BY c."id" ASC
      LIMIT 1
    )
  ),
  a."comment",
  a."createdAt",
  a."updatedAt"
FROM "app_Annotation" a;

DROP TABLE "app_Annotation";
ALTER TABLE "app_Annotation_new" RENAME TO "app_Annotation";

INSERT OR IGNORE INTO "sync_state" ("scope", "lastSeq", "minRetainedSeq")
SELECT DISTINCT "scope", 0, 0 FROM "app_Annotation";

INSERT OR IGNORE INTO "sync_state" ("scope", "lastSeq", "minRetainedSeq")
SELECT DISTINCT "scope", 0, 0 FROM "app_HighlightColor";

UPDATE "sync_state"
SET
  "lastSeq" = "lastSeq" + 1,
  "minRetainedSeq" = "lastSeq" + 1;

UPDATE "app_Annotation"
SET "_rev" = COALESCE(
  (SELECT "lastSeq" FROM "sync_state" WHERE "sync_state"."scope" = "app_Annotation"."scope"),
  "_rev"
);

UPDATE "app_HighlightColor"
SET "_rev" = COALESCE(
  (SELECT "lastSeq" FROM "sync_state" WHERE "sync_state"."scope" = "app_HighlightColor"."scope"),
  "_rev"
);

DELETE FROM "sync_change";
