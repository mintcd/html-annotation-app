import { normalizeUrl } from "../utils/url.ts";
import { originForUrl, selectLatestPageNote } from "./records.ts";

export type SiteMetadataEntry = {
  readonly title?: string;
  readonly logoUrl?: string;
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

export type PageDeletePlan = {
  readonly pageId: string;
  readonly annotationIds: readonly string[];
  readonly pageNoteIds: readonly string[];
};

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
        uploadedAt: page.updated_at,
      };
    })
    .sort((left, right) => String(right.uploadedAt).localeCompare(String(left.uploadedAt)));
}

export function filterLibraryPages(
  pages: readonly LibraryPageSummary[],
  searchQuery: string,
): LibraryPageSummary[] {
  const trimmed = searchQuery.trim();
  if (!trimmed) return [...pages];

  const query = trimmed.toLowerCase();
  return pages.filter((page) => {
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
