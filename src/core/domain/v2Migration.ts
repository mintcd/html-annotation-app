import { normalizeUrl } from "../utils/url.ts";
import {
  FALLBACK_HIGHLIGHT_COLOR,
  INITIAL_HIGHLIGHT_COLORS,
  PAGE_NOTE_FORMAT,
  highlightColorIdForHex,
  normalizeHexColor,
  originForUrl,
  siteIdForOrigin,
  type AnnotationValues,
  type HighlightColorValues,
  type PageNoteValues,
  type PageValues,
  type SiteCookieValues,
  type WebsiteValues,
} from "./records.ts";

export type V2WebsiteRow = {
  readonly stream_id: string;
  readonly id: string;
  readonly origin: string;
  readonly title?: string | null;
  readonly created_at: string;
  readonly updated_at: string;
};

export type V2PageRow = {
  readonly stream_id: string;
  readonly id: string;
  readonly url: string;
  readonly title?: string | null;
  readonly created_at: string;
  readonly updated_at: string;
};

export type V2AnnotationRow = {
  readonly stream_id: string;
  readonly id: string;
  readonly page_id: string;
  readonly exact: string;
  readonly prefix?: string | null;
  readonly suffix?: string | null;
  readonly html?: string | null;
  readonly color?: string | null;
  readonly comment?: string | null;
  readonly created_at: string;
  readonly updated_at: string;
};

export type V2PageNoteRow = {
  readonly stream_id: string;
  readonly id: string;
  readonly page_id: string;
  readonly content: string;
  readonly format?: string | null;
  readonly created_at: string;
  readonly updated_at: string;
};

export type V2HighlightColorRow = {
  readonly stream_id: string;
  readonly color: string;
  readonly semantics: string;
};

export type V2SiteCookieRow = {
  readonly stream_id: string;
  readonly site_id: string;
  readonly cookie: string;
  readonly updated_at: string;
};

export type V2Snapshot = {
  readonly websites: readonly V2WebsiteRow[];
  readonly pages: readonly V2PageRow[];
  readonly annotations: readonly V2AnnotationRow[];
  readonly pageNotes: readonly V2PageNoteRow[];
  readonly highlightColors: readonly V2HighlightColorRow[];
  readonly siteCookies: readonly V2SiteCookieRow[];
};

export type V3ScopePlan = {
  readonly scope: string;
  readonly websites: readonly { readonly id: string; readonly values: WebsiteValues }[];
  readonly pages: readonly { readonly id: string; readonly values: PageValues }[];
  readonly annotations: readonly { readonly id: string; readonly values: AnnotationValues }[];
  readonly pageNotes: readonly { readonly id: string; readonly values: PageNoteValues }[];
  readonly highlightColors: readonly { readonly id: string; readonly values: HighlightColorValues }[];
  readonly siteCookies: readonly { readonly id: string; readonly values: SiteCookieValues }[];
};

export type MigrationWarning = {
  readonly scope: string;
  readonly entity: "Page" | "Annotation" | "PageNote" | "HighlightColor" | "SiteCookie";
  readonly id: string;
  readonly reason: string;
};

export type V2ToV3MigrationPlan = {
  readonly scopes: readonly V3ScopePlan[];
  readonly warnings: readonly MigrationWarning[];
};

/**
 * Pure planner converting v2 `se_html_annotation_*` materialized rows into
 * referentially total v3 records grouped by `scope` (`stream_id`).
 *
 * - Normalizes nullable strings (`title`, `html`, `comment`) to `""`.
 * - Links every `Page` to a `Website` in the same scope, synthesizing a
 *   deterministic `Website` row when an origin has no explicit row yet.
 * - Resolves legacy URL-keyed `annotations` and `page_notes` (`page_id` = URL)
 *   to the matching normalized `Page.id` in the same scope.
 * - Reports orphaned or invalid rows in `warnings` instead of emitting dangling FKs.
 */
export function planV2ToV3Migration(
  snapshot: V2Snapshot,
  fallbackNow = "1970-01-01T00:00:00.000Z",
): V2ToV3MigrationPlan {
  const scopeSet = new Set<string>();
  for (const row of snapshot.websites) scopeSet.add(row.stream_id);
  for (const row of snapshot.pages) scopeSet.add(row.stream_id);
  for (const row of snapshot.annotations) scopeSet.add(row.stream_id);
  for (const row of snapshot.pageNotes) scopeSet.add(row.stream_id);
  for (const row of snapshot.highlightColors) scopeSet.add(row.stream_id);
  for (const row of snapshot.siteCookies) scopeSet.add(row.stream_id);

  const scopes: V3ScopePlan[] = [];
  const warnings: MigrationWarning[] = [];

  for (const scope of [...scopeSet].sort()) {
    const websitesById = new Map<string, WebsiteValues>();
    const websiteIdByOrigin = new Map<string, string>();

    for (const row of snapshot.websites) {
      if (row.stream_id !== scope) continue;
      const origin = originForUrl(row.origin);
      const normalizedOrigin = origin ?? row.origin;
      websitesById.set(row.id, {
        origin: normalizedOrigin,
        title: (row.title ?? "").trim(),
        createdAt: row.created_at || fallbackNow,
        updatedAt: row.updated_at || row.created_at || fallbackNow,
      });
      if (origin && !websiteIdByOrigin.has(origin)) {
        websiteIdByOrigin.set(origin, row.id);
      }
    }

    const pages: { id: string; values: PageValues }[] = [];
    const pageIds = new Set<string>();
    const pageIdByUrl = new Map<string, string>();
    const pageIdByNormalizedUrl = new Map<string, string>();

    for (const row of snapshot.pages) {
      if (row.stream_id !== scope) continue;
      const origin = originForUrl(row.url);
      if (!origin) {
        warnings.push({
          scope,
          entity: "Page",
          id: row.id,
          reason: `Invalid page URL "${row.url}" cannot resolve a Website origin.`,
        });
        continue;
      }

      let websiteId = websiteIdByOrigin.get(origin);
      if (!websiteId) {
        websiteId = siteIdForOrigin(origin, `site-${row.id}`);
        if (!websitesById.has(websiteId)) {
          const ts = row.created_at || fallbackNow;
          websitesById.set(websiteId, {
            origin,
            title: "",
            createdAt: ts,
            updatedAt: row.updated_at || ts,
          });
        }
        websiteIdByOrigin.set(origin, websiteId);
      }

      const normalized = normalizeUrl(row.url);
      pages.push({
        id: row.id,
        values: {
          website: websiteId,
          url: normalized,
          title: row.title ?? "",
          createdAt: row.created_at || fallbackNow,
          updatedAt: row.updated_at || row.created_at || fallbackNow,
        },
      });
      pageIds.add(row.id);
      if (!pageIdByUrl.has(row.url)) pageIdByUrl.set(row.url, row.id);
      if (!pageIdByNormalizedUrl.has(normalized)) pageIdByNormalizedUrl.set(normalized, row.id);
    }

    const resolvePageId = (candidate: string): string | undefined => {
      if (pageIds.has(candidate)) return candidate;
      const byExact = pageIdByUrl.get(candidate);
      if (byExact) return byExact;
      if (/^https?:\/\//i.test(candidate)) {
        return pageIdByNormalizedUrl.get(normalizeUrl(candidate));
      }
      return undefined;
    };

    const highlightColorsMap = new Map<string, HighlightColorValues>();
    for (const row of snapshot.highlightColors) {
      if (row.stream_id !== scope) continue;
      const color = normalizeHexColor(row.color);
      if (!color) {
        warnings.push({
          scope,
          entity: "HighlightColor",
          id: row.color,
          reason: `Invalid hex color "${row.color}".`,
        });
        continue;
      }
      highlightColorsMap.set(color, {
        hex_code: color,
        semantics: row.semantics.trim() || color,
      });
    }

    const ensureHighlightColorId = (rawColor: string | null | undefined): string => {
      const normalizedColor = normalizeHexColor(rawColor ?? "") ?? FALLBACK_HIGHLIGHT_COLOR;
      if (!highlightColorsMap.has(normalizedColor)) {
        const preset = INITIAL_HIGHLIGHT_COLORS.find((item) => item.color === normalizedColor);
        highlightColorsMap.set(normalizedColor, {
          hex_code: normalizedColor,
          semantics: preset?.semantics ?? normalizedColor,
        });
      }
      return highlightColorIdForHex(normalizedColor);
    };

    const annotations: { id: string; values: AnnotationValues }[] = [];
    for (const row of snapshot.annotations) {
      if (row.stream_id !== scope) continue;
      const resolvedPageId = resolvePageId(row.page_id);
      if (!resolvedPageId) {
        warnings.push({
          scope,
          entity: "Annotation",
          id: row.id,
          reason: `No matching Page found for page_id "${row.page_id}".`,
        });
        continue;
      }
      annotations.push({
        id: row.id,
        values: {
          page: resolvedPageId,
          exact: row.exact ?? "",
          prefix: row.prefix ?? "",
          suffix: row.suffix ?? "",
          html: row.html ?? "",
          color: ensureHighlightColorId(row.color),
          comment: row.comment ?? "",
          createdAt: row.created_at || fallbackNow,
          updatedAt: row.updated_at || row.created_at || fallbackNow,
        },
      });
    }

    const pageNotes: { id: string; values: PageNoteValues }[] = [];
    for (const row of snapshot.pageNotes) {
      if (row.stream_id !== scope) continue;
      const resolvedPageId = resolvePageId(row.page_id);
      if (!resolvedPageId) {
        warnings.push({
          scope,
          entity: "PageNote",
          id: row.id,
          reason: `No matching Page found for page_id "${row.page_id}".`,
        });
        continue;
      }
      pageNotes.push({
        id: row.id,
        values: {
          page: resolvedPageId,
          content: row.content ?? "",
          format: row.format?.trim() || PAGE_NOTE_FORMAT,
          createdAt: row.created_at || fallbackNow,
          updatedAt: row.updated_at || row.created_at || fallbackNow,
        },
      });
    }

    const siteCookies: { id: string; values: SiteCookieValues }[] = [];
    for (const row of snapshot.siteCookies) {
      if (row.stream_id !== scope) continue;
      if (!websitesById.has(row.site_id)) {
        warnings.push({
          scope,
          entity: "SiteCookie",
          id: row.site_id,
          reason: `No matching Website found for site_id "${row.site_id}".`,
        });
        continue;
      }
      siteCookies.push({
        id: row.site_id,
        values: {
          website: row.site_id,
          cookie: row.cookie ?? "",
          updatedAt: row.updated_at || fallbackNow,
        },
      });
    }

    scopes.push({
      scope,
      websites: [...websitesById.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([id, values]) => ({ id, values })),
      pages: pages.sort((a, b) => a.id.localeCompare(b.id)),
      annotations: annotations.sort((a, b) => a.id.localeCompare(b.id)),
      pageNotes: pageNotes.sort((a, b) => a.id.localeCompare(b.id)),
      highlightColors: [...highlightColorsMap.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([color, values]) => ({ id: highlightColorIdForHex(color), values })),
      siteCookies: siteCookies.sort((a, b) => a.id.localeCompare(b.id)),
    });
  }

  return { scopes, warnings };
}
