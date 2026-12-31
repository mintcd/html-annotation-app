import { normalizeUrl } from "../utils/url.ts";
import { originForUrl, selectLatestPageNote } from "./records.ts";

export type SiteMetadataEntry = {
  readonly title?: string;
  readonly logoUrl?: string;
};

export type LibrarySortBy =
  | "latestUpdate"
  | "recentlyAdded"
  | "mostHighlights"
  | "title";

export type LibraryGroupBy =
  | "website"
  | "date"
  | "none";

export type LibraryViewMode = "list" | "grid";

export type LibraryFilters = {
  readonly searchQuery?: string;
  readonly offlineOnly?: boolean;
  readonly hasNoteOnly?: boolean;
  readonly colorIds?: readonly string[];
  readonly offlinePageUrls?: ReadonlySet<string>;
};

export type LibraryPageSummary = {
  readonly id: string;
  readonly websiteId: string;
  readonly url: string;
  readonly filename: string;
  readonly timestamp: string;
  readonly title?: string;
  readonly siteTitle?: string;
  readonly siteLogoSrc?: string;
  readonly count: number;
  readonly annotations: Annotation[];
  readonly pageNote: PageNote | null;
  readonly blobUrl: string;
  readonly uploadedAt: string;
};

export type LibraryPageGroup = {
  readonly key: string;
  readonly label: string;
  readonly kind: "website" | "date" | "all";
  readonly logoSrc?: string;
  readonly annotationCount: number;
  readonly pages: readonly LibraryPageSummary[];
};

export type PageDeletePlan = {
  readonly pageId: string;
  readonly annotationIds: readonly string[];
  readonly pageNoteIds: readonly string[];
};

const MS_PER_DAY = 86_400_000;

function parseTimestampMs(value: string | null | undefined): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function latestTimestamp(candidates: readonly (string | null | undefined)[]): string {
  let best = "";
  let bestMs = -Infinity;

  for (const candidate of candidates) {
    if (!candidate) continue;
    const ms = parseTimestampMs(candidate);
    if (!best) {
      best = candidate;
      bestMs = ms;
      continue;
    }
    if (ms > bestMs || (ms === bestMs && candidate.localeCompare(best) > 0)) {
      best = candidate;
      bestMs = ms;
    }
  }

  return best;
}

function displayTitleForPage(page: Pick<LibraryPageSummary, "title" | "siteTitle" | "url">): string {
  const explicit = page.title?.trim() || page.siteTitle?.trim();
  if (explicit) return explicit;
  try {
    return new URL(page.url).hostname.replace(/^www\./, "");
  } catch {
    return page.url;
  }
}

export function pageDistinctColorIds(
  annotations: readonly Pick<Annotation, "color">[],
): string[] {
  const counts = new Map<string, number>();
  for (const annotation of annotations) {
    if (!annotation.color) continue;
    counts.set(annotation.color, (counts.get(annotation.color) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((left, right) => right[1] - left[1])
    .map(([colorId]) => colorId);
}

export function composeLibraryPages(input: {
  readonly pages: readonly Page[];
  readonly annotations: readonly Annotation[];
  readonly pageNotes: readonly PageNote[];
  readonly websites: readonly Website[];
  readonly siteMetadataByOrigin: Readonly<Record<string, SiteMetadataEntry>>;
  readonly logoProxyUrl?: (logoUrl: string) => string;
}): LibraryPageSummary[] {
  const websiteById = new Map<string, Website>();
  const websiteByOrigin = new Map<string, Website>();
  for (const website of input.websites) {
    websiteById.set(website.id, website);
    const origin = originForUrl(website.origin);
    if (origin) websiteByOrigin.set(origin, website);
  }

  return input.pages
    .map((page) => {
      const pageAnnotations = input.annotations.filter(
        (annotation) => annotation.page_id === page.id,
      );
      const pageNote = selectLatestPageNote(input.pageNotes, page.id);
      const origin = originForUrl(page.url);
      const website =
        (page.website_id ? websiteById.get(page.website_id) : undefined)
        ?? (origin ? websiteByOrigin.get(origin) : undefined);
      const siteMetadata = origin ? input.siteMetadataByOrigin[origin] : undefined;
      const siteTitle = website?.title?.trim() || siteMetadata?.title;
      const siteLogoSrc = siteMetadata?.logoUrl && input.logoProxyUrl
        ? input.logoProxyUrl(siteMetadata.logoUrl)
        : undefined;
      const latestActivityAt = latestTimestamp([
        page.updated_at,
        page.created_at,
        pageNote?.updated_at,
        pageNote?.created_at,
        ...pageAnnotations.map((annotation) => annotation.updated_at || annotation.created_at),
      ]);

      return {
        id: page.id,
        websiteId: website?.id ?? page.website_id ?? "",
        url: page.url,
        filename: `${page.id}.json`,
        timestamp: page.created_at,
        title: page.title || undefined,
        siteTitle,
        siteLogoSrc,
        count: pageAnnotations.length,
        annotations: pageAnnotations,
        pageNote,
        blobUrl: "",
        uploadedAt: latestActivityAt || page.updated_at,
      };
    })
    .sort((left, right) => compareLibraryPages(left, right, "latestUpdate"));
}

export function compareLibraryPages(
  left: LibraryPageSummary,
  right: LibraryPageSummary,
  sortBy: LibrarySortBy,
): number {
  const byLatest =
    parseTimestampMs(right.uploadedAt) - parseTimestampMs(left.uploadedAt)
    || String(right.uploadedAt).localeCompare(String(left.uploadedAt));
  const byUrl = normalizeUrl(left.url).localeCompare(normalizeUrl(right.url));

  switch (sortBy) {
    case "latestUpdate":
      return byLatest || byUrl;
    case "recentlyAdded": {
      const byCreated =
        parseTimestampMs(right.timestamp) - parseTimestampMs(left.timestamp)
        || String(right.timestamp).localeCompare(String(left.timestamp));
      return byCreated || byLatest || byUrl;
    }
    case "mostHighlights":
      return (right.annotations.length - left.annotations.length) || byLatest || byUrl;
    case "title": {
      const byTitle = displayTitleForPage(left).localeCompare(
        displayTitleForPage(right),
        undefined,
        { sensitivity: "base" },
      );
      return byTitle || byLatest || byUrl;
    }
  }
}

export function sortLibraryPages(
  pages: readonly LibraryPageSummary[],
  sortBy: LibrarySortBy,
): LibraryPageSummary[] {
  return [...pages].sort((left, right) => compareLibraryPages(left, right, sortBy));
}

export function filterLibraryPages(
  pages: readonly LibraryPageSummary[],
  searchQuery: string,
): LibraryPageSummary[] {
  return filterLibraryPagesWithOptions(pages, { searchQuery });
}

export function filterLibraryPagesWithOptions(
  pages: readonly LibraryPageSummary[],
  filters: LibraryFilters,
): LibraryPageSummary[] {
  const trimmed = filters.searchQuery?.trim() ?? "";
  const query = trimmed.toLowerCase();
  const colorFilterSet = filters.colorIds && filters.colorIds.length > 0
    ? new Set(filters.colorIds)
    : null;

  return pages.filter((page) => {
    if (filters.offlineOnly) {
      if (!filters.offlinePageUrls?.has(normalizeUrl(page.url))) return false;
    }

    if (filters.hasNoteOnly) {
      if (!page.pageNote?.content.trim()) return false;
    }

    if (colorFilterSet) {
      const matchesColor = page.annotations.some((annotation) => colorFilterSet.has(annotation.color));
      if (!matchesColor) return false;
    }

    if (!query) return true;

    if (page.title?.toLowerCase().includes(query)) return true;
    if (page.siteTitle?.toLowerCase().includes(query)) return true;
    if (page.url.toLowerCase().includes(query)) return true;

    return (
      page.annotations.some(
        (annotation) =>
          annotation.text?.toLowerCase().includes(query)
          || annotation.comment?.toLowerCase().includes(query),
      )
      || Boolean(page.pageNote?.content.toLowerCase().includes(query))
    );
  });
}

type DateBucketKey = "today" | "yesterday" | "last7Days" | "last30Days" | "older";

const DATE_BUCKET_ORDER: readonly { readonly key: DateBucketKey; readonly label: string }[] = [
  { key: "today", label: "Today" },
  { key: "yesterday", label: "Yesterday" },
  { key: "last7Days", label: "Last 7 days" },
  { key: "last30Days", label: "Last 30 days" },
  { key: "older", label: "Older" },
];

function classifyDateBucket(timestampMs: number, nowMs: number): DateBucketKey {
  if (!timestampMs) return "older";
  const nowDate = new Date(nowMs);
  const startOfToday = new Date(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    nowDate.getDate(),
  ).getTime();

  if (timestampMs >= startOfToday) return "today";
  if (timestampMs >= startOfToday - MS_PER_DAY) return "yesterday";
  if (timestampMs >= startOfToday - 6 * MS_PER_DAY) return "last7Days";
  if (timestampMs >= startOfToday - 29 * MS_PER_DAY) return "last30Days";
  return "older";
}

export function groupLibraryPages(
  pages: readonly LibraryPageSummary[],
  groupBy: LibraryGroupBy,
  sortBy: LibrarySortBy,
  nowMs: number,
): LibraryPageGroup[] {
  if (pages.length === 0) return [];

  if (groupBy === "none") {
    const sorted = sortLibraryPages(pages, sortBy);
    return [
      {
        key: "all",
        label: "All pages",
        kind: "all",
        annotationCount: sorted.reduce((sum, page) => sum + page.annotations.length, 0),
        pages: sorted,
      },
    ];
  }

  if (groupBy === "date") {
    const buckets = new Map<DateBucketKey, LibraryPageSummary[]>();
    for (const page of pages) {
      const targetTs = sortBy === "recentlyAdded" ? page.timestamp : page.uploadedAt;
      const bucket = classifyDateBucket(parseTimestampMs(targetTs), nowMs);
      const list = buckets.get(bucket);
      if (list) list.push(page);
      else buckets.set(bucket, [page]);
    }

    const groups: LibraryPageGroup[] = [];
    for (const def of DATE_BUCKET_ORDER) {
      const bucketPages = buckets.get(def.key);
      if (!bucketPages || bucketPages.length === 0) continue;
      const sorted = sortLibraryPages(bucketPages, sortBy);
      groups.push({
        key: `date:${def.key}`,
        label: def.label,
        kind: "date",
        annotationCount: sorted.reduce((sum, page) => sum + page.annotations.length, 0),
        pages: sorted,
      });
    }
    return groups;
  }

  // Website grouping
  const bySite = new Map<
    string,
    {
      key: string;
      label: string;
      logoSrc?: string;
      pages: LibraryPageSummary[];
    }
  >();

  for (const page of pages) {
    let key = "other";
    let label = "Other";

    try {
      const parsed = new URL(page.url);
      key = parsed.origin;
      label = page.siteTitle || parsed.hostname.replace(/^www\./, "");
    } catch {
      // Keep invalid legacy rows visible rather than dropping them.
    }

    const existing = bySite.get(key);
    if (existing) {
      existing.pages.push(page);
      if (!existing.logoSrc && page.siteLogoSrc) existing.logoSrc = page.siteLogoSrc;
    } else {
      bySite.set(key, { key, label, logoSrc: page.siteLogoSrc, pages: [page] });
    }
  }

  const groups: LibraryPageGroup[] = Array.from(bySite.values()).map((entry) => {
    const sorted = sortLibraryPages(entry.pages, sortBy);
    return {
      key: entry.key,
      label: entry.label,
      kind: "website",
      logoSrc: entry.logoSrc,
      annotationCount: sorted.reduce((sum, page) => sum + page.annotations.length, 0),
      pages: sorted,
    };
  });

  const maxTimestamp = (group: LibraryPageGroup, field: "uploadedAt" | "timestamp"): number =>
    group.pages.reduce((max, page) => Math.max(max, parseTimestampMs(page[field])), 0);

  return groups.sort((left, right) => {
    const byLabel = left.label.localeCompare(right.label, undefined, { sensitivity: "base" });
    switch (sortBy) {
      case "latestUpdate":
        return (maxTimestamp(right, "uploadedAt") - maxTimestamp(left, "uploadedAt")) || byLabel;
      case "recentlyAdded":
        return (maxTimestamp(right, "timestamp") - maxTimestamp(left, "timestamp")) || byLabel;
      case "mostHighlights":
        return (
          (right.annotationCount - left.annotationCount)
          || (maxTimestamp(right, "uploadedAt") - maxTimestamp(left, "uploadedAt"))
          || byLabel
        );
      case "title":
        return byLabel;
    }
  });
}

export function indexPagesByNormalizedUrl(
  pages: readonly LibraryPageSummary[],
): Record<string, LibraryPageSummary> {
  const map: Record<string, LibraryPageSummary> = {};
  for (const page of pages) {
    map[normalizeUrl(page.url)] = page;
  }
  return map;
}

/**
 * Pure plan describing the exact records to delete inside one atomic
 * `database.transaction(...)` when deleting a page (children before parent).
 */
export function buildPageDeletePlan(
  pageId: string,
  annotations: readonly Pick<Annotation, "id" | "page_id">[],
  pageNotes: readonly Pick<PageNote, "id" | "page_id">[],
): PageDeletePlan {
  return {
    pageId,
    annotationIds: annotations
      .filter((annotation) => annotation.page_id === pageId)
      .map((annotation) => annotation.id),
    pageNoteIds: pageNotes
      .filter((note) => note.page_id === pageId)
      .map((note) => note.id),
  };
}
