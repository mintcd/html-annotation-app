-- Migrate app_HighlightColor to use UUID ids and store normalized hex colors in hex_code.
-- Advance sync_state and prune sync_change so existing browser replicas automatically
-- resync HighlightColor snapshots with the new UUID keys and hex_code column.

CREATE TABLE "app_HighlightColor_new" (
  "scope" TEXT NOT NULL,
  "id" TEXT NOT NULL,
  "_rev" INTEGER NOT NULL CHECK ("_rev" >= 1 AND "_rev" <= 9007199254740991),
  "hex_code" TEXT NOT NULL,
  "semantics" TEXT NOT NULL,
  PRIMARY KEY ("scope", "id")
);

INSERT INTO "app_HighlightColor_new" ("scope", "id", "_rev", "hex_code", "semantics")
SELECT
  "scope",
  CASE lower(trim("id"))
    WHEN '#87ceeb' THEN '00000000-0000-4000-8000-00000087ceeb'
    WHEN '#90ee90' THEN '00000000-0000-4000-8000-00000090ee90'
    WHEN '#ff6b6b' THEN '00000000-0000-4000-8000-000000ff6b6b'
    WHEN '#d3d3d3' THEN '00000000-0000-4000-8000-000000d3d3d3'
    ELSE lower(
      hex(randomblob(4)) || '-' ||
      hex(randomblob(2)) || '-' ||
      '4' || substr(hex(randomblob(2)), 2) || '-' ||
      substr('89ab', instr('0123456789ABCDEF', substr(hex(randomblob(1)), 1, 1)) % 4 + 1, 1) || substr(hex(randomblob(2)), 2) || '-' ||
      hex(randomblob(6))
    )
  END,
  "_rev",
  lower(trim("id")),
  "semantics"
FROM "app_HighlightColor";

DROP TABLE "app_HighlightColor";
ALTER TABLE "app_HighlightColor_new" RENAME TO "app_HighlightColor";

INSERT OR IGNORE INTO "sync_state" ("scope", "lastSeq", "minRetainedSeq")
SELECT DISTINCT "scope", 0, 0 FROM "app_HighlightColor";

UPDATE "sync_state"
SET
  "lastSeq" = "lastSeq" + 1,
  "minRetainedSeq" = "lastSeq" + 1;

UPDATE "app_HighlightColor"
SET "_rev" = COALESCE(
  (SELECT "lastSeq" FROM "sync_state" WHERE "sync_state"."scope" = "app_HighlightColor"."scope"),
  "_rev"
);

DELETE FROM "sync_change";
