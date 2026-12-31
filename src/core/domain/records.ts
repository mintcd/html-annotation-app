import { normalizeUrl } from "../utils/url.ts";

export const PAGE_NOTE_FORMAT = "plain_text";
export const FALLBACK_HIGHLIGHT_COLOR = "#87ceeb";
export const FALLBACK_HIGHLIGHT_COLOR_ID = "00000000-0000-4000-8000-00000087ceeb";
export const INITIAL_HIGHLIGHT_COLORS: readonly HighlightColor[] = [
  { id: FALLBACK_HIGHLIGHT_COLOR_ID, color: "#87ceeb", semantics: "Reference" },
  { id: "00000000-0000-4000-8000-00000090ee90", color: "#90ee90", semantics: "Confirmed" },
  { id: "00000000-0000-4000-8000-000000ff6b6b", color: "#ff6b6b", semantics: "Concern" },
  { id: "00000000-0000-4000-8000-000000d3d3d3", color: "#d3d3d3", semantics: "Follow-up" },
];

export type WebsiteValues = {
  readonly origin: string;
  readonly title: string;
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type PageValues = {
  readonly website: string;
  readonly url: string;
  readonly title: string;
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type AnnotationValues = {
  readonly page: string;
  readonly exact: string;
  readonly prefix: string;
  readonly suffix: string;
  readonly html: string;
  readonly color: string;
  readonly comment: string;
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type PageNoteValues = {
  readonly page: string;
  readonly content: string;
  readonly format: string;
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type HighlightColorValues = {
  readonly hex_code: string;
  readonly semantics: string;
};

export type HighlightColorInput = {
  readonly id?: string;
  readonly color: string;
  readonly semantics: string;
};

export type SiteCookieValues = {
  readonly website: string;
  readonly cookie: string;
  readonly updatedAt: string;
};

export type EntityRowLike<V> = {
  readonly id: string;
  readonly values: V;
};

export type AnnotationCreateInput = {
  readonly pageId: string;
  readonly text: string;
  readonly html?: string | null;
  readonly color: string;
  readonly comment?: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly position: TextAnchor;
};

export type AnnotationPatchInput = {
  readonly text?: string;
  readonly html?: string | null;
  readonly color?: string;
  readonly comment?: string | null;
  readonly updatedAt?: string;
  readonly position?: TextAnchor | null;
};

export function normalizeHexColor(value: string): string | null {
  const raw = value.trim();
  if (!raw) return null;

  const withoutHash = raw.startsWith("#") ? raw.slice(1) : raw;
  if (/^[0-9a-fA-F]{3}$/.test(withoutHash)) {
    return `#${withoutHash
      .split("")
      .map((character) => `${character}${character}`)
      .join("")}`.toLowerCase();
  }

  if (/^[0-9a-fA-F]{6}$/.test(withoutHash)) {
    return `#${withoutHash}`.toLowerCase();
  }

  return null;
}

export function highlightColorIdForHex(hexCode: string): string {
  const normalized = normalizeHexColor(hexCode);
  if (!normalized) throw new Error(`Invalid hex color: ${hexCode}`);
  return `00000000-0000-4000-8000-000000${normalized.slice(1)}`;
}

export function resolveHighlightColor(
  colorRef: string | null | undefined,
  highlightColors: readonly HighlightColor[],
): HighlightColor | undefined {
  const raw = colorRef?.trim();
  if (!raw) return undefined;

  const byId = highlightColors.find((entry) => entry.id === raw);
  if (byId) return byId;

  const normalizedHex = normalizeHexColor(raw);
  if (normalizedHex) {
    return highlightColors.find((entry) => entry.color === normalizedHex);
  }

  return undefined;
}

export function resolveHighlightColorHex(
  colorRef: string | null | undefined,
  highlightColors: readonly HighlightColor[],
  fallback = FALLBACK_HIGHLIGHT_COLOR,
): string {
  const matched = resolveHighlightColor(colorRef, highlightColors);
  if (matched) return matched.color;

  const normalizedHex = colorRef ? normalizeHexColor(colorRef) : null;
  if (normalizedHex) return normalizedHex;

  const defaultEntry =
    highlightColors.find((entry) => entry.id === FALLBACK_HIGHLIGHT_COLOR_ID)
    ?? highlightColors[0];
  return defaultEntry?.color ?? fallback;
}

export type HighlightColorDeletePlan = {
  readonly colorId: string;
  readonly replacementColorId: string;
  readonly annotationIds: readonly string[];
};

/**
 * Pure plan describing how to delete a HighlightColor safely under D1 deferred
 * foreign keys by reassigning referencing annotations to a surviving color in
 * the same transaction. Returns null when deleting the last remaining color.
 */
export function buildHighlightColorDeletePlan(
  colorId: string,
  highlightColors: readonly Pick<HighlightColor, "id">[],
  annotations: readonly Pick<Annotation, "id" | "color">[],
  preferredReplacementId?: string,
): HighlightColorDeletePlan | null {
  const remaining = highlightColors.filter((entry) => entry.id !== colorId);
  if (remaining.length === 0) return null;

  const replacement =
    (preferredReplacementId
      ? remaining.find((entry) => entry.id === preferredReplacementId)
      : undefined)
    ?? remaining.find((entry) => entry.id === FALLBACK_HIGHLIGHT_COLOR_ID)
    ?? remaining[0];
  if (!replacement) return null;

  return {
    colorId,
    replacementColorId: replacement.id,
    annotationIds: annotations
      .filter((annotation) => annotation.color === colorId)
      .map((annotation) => annotation.id),
  };
}

export function validateHighlightColorInput(
  input: HighlightColorInput,
):
  | { readonly ok: true; readonly hex_code: string; readonly semantics: string }
  | { readonly ok: false; readonly error: string } {
  const hex_code = normalizeHexColor(input.color);
  if (!hex_code) return { ok: false, error: "Enter a valid hex color." };
  const semantics = input.semantics.trim();
  if (!semantics) return { ok: false, error: "Enter color semantics." };
  return { ok: true, hex_code, semantics };
}

export function siteIdForOrigin(origin: string, fallbackId?: string): string {
  const url = new URL(origin);
  const slug = `${url.hostname}${url.port ? `-${url.port}` : ""}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (slug) return slug;
  if (fallbackId) return fallbackId;
  throw new Error(`Unable to derive site slug from origin: ${origin}`);
}

export function originForUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function websiteFromRow(row: EntityRowLike<WebsiteValues>): Website {
  return {
    id: row.id,
    origin: row.values.origin,
    title: row.values.title || null,
    created_at: row.values.createdAt,
    updated_at: row.values.updatedAt,
  };
}

export function pageFromRow(row: EntityRowLike<PageValues>): Page {
  return {
    id: row.id,
    website_id: row.values.website,
    url: row.values.url,
    title: row.values.title,
    created_at: row.values.createdAt,
    updated_at: row.values.updatedAt,
  };
}

export function annotationFromRow(row: EntityRowLike<AnnotationValues>): Annotation {
  const exact = row.values.exact;
  const prefix = row.values.prefix;
  const suffix = row.values.suffix;
  const position: TextAnchor = {
    version: 1,
    start: 0,
    end: exact.length,
    exact,
    prefix,
    suffix,
    transientOffsets: true,
  };

  return {
    id: row.id,
    page_id: row.values.page,
    text: exact,
    html: row.values.html || null,
    color: row.values.color || FALLBACK_HIGHLIGHT_COLOR_ID,
    comment: row.values.comment || null,
    created_at: row.values.createdAt,
    updated_at: row.values.updatedAt,
    position,
  };
}

export function pageNoteFromRow(row: EntityRowLike<PageNoteValues>): PageNote {
  return {
    id: row.id,
    page_id: row.values.page,
    content: row.values.content,
    format: row.values.format.trim() || PAGE_NOTE_FORMAT,
    created_at: row.values.createdAt,
    updated_at: row.values.updatedAt,
  };
}

export function highlightColorFromRow(
  row: EntityRowLike<HighlightColorValues>,
): HighlightColor {
  const rawHex = typeof row.values.hex_code === "string" && row.values.hex_code
    ? row.values.hex_code
    : row.id;
  const color = normalizeHexColor(rawHex) ?? FALLBACK_HIGHLIGHT_COLOR;
  const semantics = row.values.semantics.trim();
  return { id: row.id, color, semantics: semantics || color };
}

export function buildHighlightColorValues(input: {
  readonly color: string;
  readonly semantics: string;
}): HighlightColorValues {
  const hex_code = normalizeHexColor(input.color) ?? FALLBACK_HIGHLIGHT_COLOR;
  const semantics = input.semantics.trim();
  return { hex_code, semantics: semantics || hex_code };
}

export function buildWebsiteValues(input: {
  readonly origin: string;
  readonly title?: string | null;
  readonly now: string;
}): WebsiteValues {
  return {
    origin: new URL(input.origin).origin,
    title: (input.title ?? "").trim(),
    createdAt: input.now,
    updatedAt: input.now,
  };
}

export function buildPageValues(input: {
  readonly websiteId: string;
  readonly url: string;
  readonly title?: string;
  readonly now: string;
}): PageValues {
  return {
    website: input.websiteId,
    url: normalizeUrl(input.url),
    title: input.title ?? "",
    createdAt: input.now,
    updatedAt: input.now,
  };
}

export function buildAnnotationValues(input: AnnotationCreateInput): AnnotationValues {
  return {
    page: input.pageId,
    exact: input.position.exact,
    prefix: input.position.prefix,
    suffix: input.position.suffix,
    html: input.html ?? "",
    color: input.color,
    comment: input.comment ?? "",
    createdAt: input.createdAt,
    updatedAt: input.updatedAt,
  };
}

export function buildAnnotationPatch(
  existing: AnnotationValues,
  changes: AnnotationPatchInput,
): Partial<AnnotationValues> | null {
  const next: { -readonly [K in keyof AnnotationValues]?: AnnotationValues[K] } = {};

  if (changes.position) {
    if (changes.position.exact !== existing.exact) next.exact = changes.position.exact;
    if (changes.position.prefix !== existing.prefix) next.prefix = changes.position.prefix;
    if (changes.position.suffix !== existing.suffix) next.suffix = changes.position.suffix;
  } else if (changes.text !== undefined && changes.text !== existing.exact) {
    next.exact = changes.text;
  }

  if (changes.html !== undefined) {
    const html = changes.html ?? "";
    if (html !== existing.html) next.html = html;
  }
  if (changes.color !== undefined && changes.color !== existing.color) {
    next.color = changes.color;
  }
  if (changes.comment !== undefined) {
    const comment = changes.comment ?? "";
    if (comment !== existing.comment) next.comment = comment;
  }
  if (changes.updatedAt !== undefined && changes.updatedAt !== existing.updatedAt) {
    next.updatedAt = changes.updatedAt;
  }

  return Object.keys(next).length > 0 ? next : null;
}

export function buildPageNoteValues(input: {
  readonly pageId: string;
  readonly content: string;
  readonly format?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}): PageNoteValues {
  return {
    page: input.pageId,
    content: input.content,
    format: input.format?.trim() || PAGE_NOTE_FORMAT,
    createdAt: input.createdAt,
    updatedAt: input.updatedAt,
  };
}

export function selectLatestPageNote(
  notes: readonly PageNote[],
  pageId: string,
): PageNote | null {
  const matching = notes.filter((note) => note.page_id === pageId);
  if (matching.length === 0) return null;
  return [...matching].sort((left, right) => noteTimestamp(right) - noteTimestamp(left))[0] ?? null;
}

function noteTimestamp(note: Pick<PageNote, "updated_at" | "created_at">): number {
  const parsed = Date.parse(note.updated_at || note.created_at || "");
  return Number.isNaN(parsed) ? 0 : parsed;
}
