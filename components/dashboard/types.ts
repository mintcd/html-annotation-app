import type {
  LibraryGroupBy,
  LibraryPageGroup,
  LibraryPageSummary,
  LibrarySortBy,
  LibraryViewMode,
} from "../../src/core/domain/library";

export type AnnotationPage = LibraryPageSummary;
export type PageGroup = LibraryPageGroup;
export type { LibraryGroupBy, LibrarySortBy, LibraryViewMode };

export type EditingCommentState = {
  pageUrl: string;
  annotationId: string;
  comment: string;
};

export type DashboardPreferences = {
  readonly sortBy: LibrarySortBy;
  readonly groupBy: LibraryGroupBy;
  readonly viewMode: LibraryViewMode;
  readonly collapsedGroupKeys: readonly string[];
};
