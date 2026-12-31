"use client";

import type { DatabaseOf, SchemaDef } from "@mintcd/sync-engine/database";
import type { WriteResult } from "@mintcd/sync-engine/database";
import type { AppSchema } from "../../sync.config.ts";
import { normalizeUrl } from "../core/utils/url.ts";
import {
  FALLBACK_HIGHLIGHT_COLOR_ID,
  INITIAL_HIGHLIGHT_COLORS,
  annotationFromRow,
  buildAnnotationPatch,
  buildAnnotationValues,
  buildHighlightColorDeletePlan,
  buildPageNoteValues,
  buildPageValues,
  buildWebsiteValues,
  highlightColorFromRow,
  originForUrl,
  pageFromRow,
  pageNoteFromRow,
  siteIdForOrigin,
  validateHighlightColorInput,
  websiteFromRow,
  type AnnotationPatchInput,
  type HighlightColorInput,
} from "../core/domain/records.ts";
import type { PageDeletePlan } from "../core/domain/library.ts";

export type AppDatabase = DatabaseOf<SchemaDef<AppSchema>>;

const REMOTE_WEBSITE_TIMEOUT_MS = 5_000;
const REMOTE_WEBSITE_POLL_MS = 150;

export function syncTimestamp(): string {
  return new Date().toISOString();
}

function assertWriteOk(result: WriteResult, action: string): void {
  if (!result.ok) {
    throw new Error(`Failed to ${action}: ${result.reason.kind}`);
  }
}

export async function getOrCreateWebsite(
  db: AppDatabase,
  rawOrigin: string,
  now = syncTimestamp(),
): Promise<Website> {
  const origin = new URL(rawOrigin).origin;
  const existing = (await db.from("Website").select().where("origin", "=", origin).limit(1).exec()).rows[0];
  if (existing) return websiteFromRow(existing);

  const id = siteIdForOrigin(origin, crypto.randomUUID());
  const byId = (await db.from("Website").select().whereId(id).exec()).rows[0];
  if (byId) return websiteFromRow(byId);

  const values = buildWebsiteValues({ origin, title: "", now });
  const result = await db.from("Website").insert(id, values).exec();
  assertWriteOk(result, "insert website");
  return websiteFromRow({ id, values });
}

export async function findWebsiteByOrigin(
  db: AppDatabase,
  rawOrigin: string,
): Promise<Website | undefined> {
  const origin = originForUrl(rawOrigin);
  if (!origin) return undefined;
  const row = (await db.from("Website").select().where("origin", "=", origin).limit(1).exec()).rows[0];
  return row ? websiteFromRow(row) : undefined;
}

export async function updateWebsiteTitle(
  db: AppDatabase,
  websiteId: string,
  title: string,
  now = syncTimestamp(),
): Promise<void> {
  const result = await db
    .from("Website")
    .update({ title: title.trim(), updatedAt: now })
    .whereId(websiteId)
    .exec();
  assertWriteOk(result, "update website");
}

export async function ensurePage(
  db: AppDatabase,
  rawUrl: string,
  title = "",
  now = syncTimestamp(),
): Promise<Page> {
  const url = normalizeUrl(rawUrl);
  const existing = (await db.from("Page").select().where("url", "=", url).limit(1).exec()).rows[0];
  if (existing) return pageFromRow(existing);

  const origin = originForUrl(url);
  if (!origin) throw new Error(`Invalid page URL: ${rawUrl}`);

  const existingSite = (await db.from("Website").select().where("origin", "=", origin).limit(1).exec()).rows[0];
  const siteId = existingSite?.id ?? siteIdForOrigin(origin, crypto.randomUUID());
  const pageId = crypto.randomUUID();
  const pageValues = buildPageValues({ websiteId: siteId, url, title, now });

  if (existingSite) {
    const result = await db.from("Page").insert(pageId, pageValues).exec();
    assertWriteOk(result, "insert page");
  } else {
    const siteValues = buildWebsiteValues({ origin, title: "", now });
    const result = await db.transaction((tx) => {
      tx.from("Website").insert(siteId, siteValues);
      tx.from("Page").insert(pageId, pageValues);
    });
    assertWriteOk(result, "insert website and page");
  }

  return pageFromRow({ id: pageId, values: pageValues });
}

export async function updatePageTitle(
  db: AppDatabase,
  pageId: string,
  title: string,
  now = syncTimestamp(),
): Promise<void> {
  const result = await db
    .from("Page")
    .update({ title, updatedAt: now })
    .whereId(pageId)
    .exec();
  assertWriteOk(result, "update page title");
}

/**
 * Atomically delete a page together with all referencing annotations and
 * page notes inside one guarded transaction (enforced by D1 deferred FKs).
 */
export async function deletePageAtomically(
  db: AppDatabase,
  plan: PageDeletePlan,
): Promise<void> {
  const result = await db.transaction((tx) => {
    for (const annotationId of plan.annotationIds) {
      tx.from("Annotation").delete().whereId(annotationId);
    }
    for (const noteId of plan.pageNoteIds) {
      tx.from("PageNote").delete().whereId(noteId);
    }
    tx.from("Page").delete().whereId(plan.pageId);
  });
  assertWriteOk(result, "delete page");
}

export async function createAnnotation(
  db: AppDatabase,
  input: {
    readonly id?: string;
    readonly pageId: string;
    readonly text: string;
    readonly html?: string | null;
    readonly color: string;
    readonly comment?: string | null;
    readonly createdAt?: string;
    readonly updatedAt?: string;
    readonly position: TextAnchor;
  },
): Promise<Annotation> {
  const now = syncTimestamp();
  const id = input.id ?? crypto.randomUUID();
  let colorId = input.color;
  let presetToSeed: HighlightColor | undefined;

  const paletteQuery = await db.from("HighlightColor").select().exec();
  if (paletteQuery.complete) {
    const existingColor = paletteQuery.rows.find((row) => row.id === colorId);
    if (!existingColor) {
      if (paletteQuery.rows.length > 0) {
        const fallbackRow =
          paletteQuery.rows.find((row) => row.id === FALLBACK_HIGHLIGHT_COLOR_ID)
          ?? paletteQuery.rows[0];
        colorId = fallbackRow.id;
      } else {
        presetToSeed =
          INITIAL_HIGHLIGHT_COLORS.find((item) => item.id === colorId)
          ?? INITIAL_HIGHLIGHT_COLORS[0];
        colorId = presetToSeed.id;
      }
    }
  }

  const values = buildAnnotationValues({
    pageId: input.pageId,
    text: input.text,
    html: input.html,
    color: colorId,
    comment: input.comment,
    createdAt: input.createdAt ?? now,
    updatedAt: input.updatedAt ?? now,
    position: input.position,
  });

  if (presetToSeed) {
    const seededColor = presetToSeed;
    const result = await db.transaction((tx) => {
      tx.from("HighlightColor").insert(seededColor.id, {
        hex_code: seededColor.color,
        semantics: seededColor.semantics,
      });
      tx.from("Annotation").insert(id, values);
    });
    assertWriteOk(result, "create annotation");
  } else {
    const result = await db.from("Annotation").insert(id, values).exec();
    assertWriteOk(result, "create annotation");
  }

  return annotationFromRow({ id, values });
}

export async function updateAnnotation(
  db: AppDatabase,
  id: string,
  changes: AnnotationPatchInput,
): Promise<Annotation | undefined> {
  const existing = (await db.from("Annotation").select().whereId(id).exec()).rows[0];
  if (!existing) return undefined;

  const patch = buildAnnotationPatch(existing.values, changes);
  if (!patch) return annotationFromRow(existing);

  const result = await db.from("Annotation").update(patch).whereId(id).exec();
  assertWriteOk(result, "update annotation");
  return annotationFromRow({ id, values: { ...existing.values, ...patch } });
}

export async function deleteAnnotation(
  db: AppDatabase,
  id: string,
): Promise<void> {
  const result = await db.from("Annotation").delete().whereId(id).exec();
  assertWriteOk(result, "delete annotation");
}

export async function upsertPageNote(
  db: AppDatabase,
  input: {
    readonly id?: string;
    readonly pageId: string;
    readonly content: string;
    readonly format?: string;
    readonly now?: string;
  },
): Promise<PageNote> {
  const now = input.now ?? syncTimestamp();
  const existing = input.id
    ? (await db.from("PageNote").select().whereId(input.id).exec()).rows[0]
    : undefined;

  if (existing) {
    const patch = {
      content: input.content,
      format: input.format?.trim() || existing.values.format,
      updatedAt: now,
    };
    const result = await db.from("PageNote").update(patch).whereId(existing.id).exec();
    assertWriteOk(result, "update page note");
    return pageNoteFromRow({ id: existing.id, values: { ...existing.values, ...patch } });
  }

  const id = input.id ?? crypto.randomUUID();
  const values = buildPageNoteValues({
    pageId: input.pageId,
    content: input.content,
    format: input.format,
    createdAt: now,
    updatedAt: now,
  });
  const result = await db.from("PageNote").insert(id, values).exec();
  assertWriteOk(result, "insert page note");
  return pageNoteFromRow({ id, values });
}

export async function deletePageNote(
  db: AppDatabase,
  id: string,
): Promise<void> {
  const result = await db.from("PageNote").delete().whereId(id).exec();
  assertWriteOk(result, "delete page note");
}

export async function upsertHighlightColor(
  db: AppDatabase,
  input: HighlightColorInput,
): Promise<HighlightColor> {
  const validated = validateHighlightColorInput(input);
  if (!validated.ok) throw new Error(validated.error);

  const values = {
    hex_code: validated.hex_code,
    semantics: validated.semantics,
  };

  if (input.id) {
    const existing = (await db.from("HighlightColor").select().whereId(input.id).exec()).rows[0];
    if (existing) {
      const duplicate = (
        await db.from("HighlightColor").select().where("hex_code", "=", values.hex_code).limit(1).exec()
      ).rows[0];
      if (duplicate && duplicate.id !== existing.id) {
        throw new Error("That color already exists.");
      }

      const patch: Partial<typeof values> = {};
      if (existing.values.hex_code !== values.hex_code) patch.hex_code = values.hex_code;
      if (existing.values.semantics !== values.semantics) patch.semantics = values.semantics;
      if (Object.keys(patch).length > 0) {
        const result = await db
          .from("HighlightColor")
          .update(patch)
          .whereId(existing.id)
          .exec();
        assertWriteOk(result, "update highlight color");
      }
      return highlightColorFromRow({ id: existing.id, values });
    }
  }

  const existingByHex = (
    await db.from("HighlightColor").select().where("hex_code", "=", values.hex_code).limit(1).exec()
  ).rows[0];
  if (existingByHex) {
    throw new Error("That color already exists.");
  }

  const id = input.id ?? crypto.randomUUID();
  const result = await db
    .from("HighlightColor")
    .insert(id, values)
    .exec();
  assertWriteOk(result, "insert highlight color");
  return highlightColorFromRow({ id, values });
}

export async function deleteHighlightColor(
  db: AppDatabase,
  id: string,
  replacementColorId?: string,
): Promise<void> {
  const colorsQuery = await db.from("HighlightColor").select().exec();
  const annotationsQuery = await db.from("Annotation").select().where("color", "=", id).exec();
  if (!colorsQuery.complete || !annotationsQuery.complete) {
    throw new Error("Annotations are still syncing. Try deleting this color again in a moment.");
  }

  const plan = buildHighlightColorDeletePlan(
    id,
    colorsQuery.rows.map((row) => ({ id: row.id })),
    annotationsQuery.rows.map((row) => ({ id: row.id, color: row.values.color })),
    replacementColorId,
  );
  if (!plan) {
    throw new Error("Keep at least one highlight color.");
  }

  const result = await db.transaction((tx) => {
    for (const annotationId of plan.annotationIds) {
      tx.from("Annotation").update({ color: plan.replacementColorId }).whereId(annotationId);
    }
    tx.from("HighlightColor").delete().whereId(plan.colorId);
  });
  assertWriteOk(result, "delete highlight color");
}

export async function seedDefaultHighlightColors(db: AppDatabase): Promise<void> {
  const result = await db.transaction((tx) => {
    for (const item of INITIAL_HIGHLIGHT_COLORS) {
      tx.from("HighlightColor").insert(item.id, {
        hex_code: item.color,
        semantics: item.semantics,
      });
    }
  });
  // Ignore conflict if another device already seeded defaults concurrently.
  if (!result.ok && result.reason.kind !== "preconditionFailed") {
    assertWriteOk(result, "seed default highlight colors");
  }
}

export async function ensureWebsiteAvailableForRoute(
  website: Pick<Website, "id" | "origin">,
  triggerSync?: () => Promise<unknown>,
  timeoutMs = REMOTE_WEBSITE_TIMEOUT_MS,
): Promise<void> {
  if (triggerSync) {
    void triggerSync().catch(() => undefined);
  }
  const deadline = Date.now() + timeoutMs;
  let lastError: string | undefined;

  while (Date.now() <= deadline) {
    try {
      if (await remoteWebsiteExists(website)) return;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }

    await new Promise((resolve) => window.setTimeout(resolve, REMOTE_WEBSITE_POLL_MS));
  }

  throw new Error(
    lastError
      ? `The site was saved locally, but is not available to the server yet: ${lastError}`
      : "The site was saved locally, but is not available to the server yet.",
  );
}

async function remoteWebsiteExists(
  website: Pick<Website, "id" | "origin">,
): Promise<boolean> {
  const params = new URLSearchParams({ id: String(website.id) });
  const response = await fetch(`/api/websites?${params.toString()}`, {
    cache: "no-store",
    headers: { Accept: "application/json" },
  });

  if (!response.ok) {
    throw new Error(`Website lookup returned ${response.status}`);
  }

  const rows = (await response.json().catch(() => null)) as unknown;
  return (
    Array.isArray(rows)
    && rows.some(
      (row) =>
        row
        && typeof row === "object"
        && String((row as Website).id) === String(website.id)
        && String((row as Website).origin) === String(website.origin),
    )
  );
}
